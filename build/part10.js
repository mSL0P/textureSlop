    /* ==================================================================== *
     * 12. Recipe orchestration, defaults, deterministic randomizer
     * ==================================================================== */

    const DITHER_ITEM_IDS = ['hilbert', 'gilbert', 'morton', 'bayer', 'floyd', 'atkinson'];

    /* First item in the stack that is a dither op (id = dither mode), else null. */
    function findDitherItem(items) {
        if (!items || !items.length) return null;
        for (let i = 0; i < items.length; i++) {
            if (items[i] && DITHER_ITEM_IDS.indexOf(items[i].id) >= 0) return items[i];
        }
        return null;
    }

    /* Clone + clamp an IQ cosine channel: 3-element arrays or broadcast
       scalars; values clamped to [lo, hi]. Pure CPU JS. */
    function iqArr3(v, lo, hi) {
        const one = (x) => clamp(Number(x) || 0, lo, hi);
        if (Array.isArray(v) && v.length >= 3) return [one(v[0]), one(v[1]), one(v[2])];
        const s = one(v);
        return [s, s, s];
    }

    /* Normalize legacy or partial recipes into the current schema:
       { width, height, math: {seed, tiles, generator},
         color: {palette}, effects: {stackMode, seed, items} }.
       Legacy { emboss..posterize } effect flags are preserved inside
       effects so applyEffects keeps working unchanged. Pure CPU JS. */
    function migrateRecipe(raw) {
        raw = raw || {};
        const newShape = raw.math || raw.color ||
            (raw.effects && Array.isArray(raw.effects.items));
        const mathSrc = raw.math || {};
        const seed = (mathSrc.seed !== undefined ? mathSrc.seed :
            (newShape ? 0 : raw.seed)) >>> 0;
        const tiles = mathSrc.tiles !== undefined ? mathSrc.tiles : raw.tiles;
        const generator = mathSrc.generator !== undefined ? mathSrc.generator : raw.generator;
        /* T2.2a-2: loop engine wiring — mode + normalized loop block */
        const mathMode = mathSrc.mode === 'loop' ? 'loop' : 'static';
        const lpSrc = mathSrc.loop || {};
        const lpSpeed = Number(lpSrc.speed);
        const mathLoop = {
            type: (typeof lpSrc.type === 'string' && LOOP_REGISTRY[lpSrc.type]) ?
                lpSrc.type : 'julia_loop',
            t: wrap(Number(lpSrc.t) || 0, 1),
            speed: clamp(isFinite(lpSpeed) ? lpSpeed : 0.25, 0.01, 2),
            loopRes: clamp(Math.round(lpSrc.loopRes || 256), 64, 1024),
            params: (lpSrc.params && typeof lpSrc.params === 'object') ?
                Object.assign({}, lpSrc.params) : {}
        };
        const palette = (raw.color && raw.color.palette !== undefined) ? raw.color.palette : raw.palette;
        const colorSrc = raw.color || {};
        const colorMode = colorSrc.mode === 'cosine' ? 'cosine' : 'stops';
        const cs = colorSrc.cosine || {};
        const presetName = typeof cs.preset === 'string' ? cs.preset : 'rainbow';
        let preset = null;
        for (let i = 0; i < IQ_COSINE_PRESETS.length; i++) {
            if (IQ_COSINE_PRESETS[i].name === presetName) { preset = IQ_COSINE_PRESETS[i]; break; }
        }
        if (!preset) preset = IQ_COSINE_PRESETS[0];
        const srcA = cs.a !== undefined ? cs.a : preset.a;
        const srcB = cs.b !== undefined ? cs.b : preset.b;
        const srcC = cs.c !== undefined ? cs.c : preset.c;
        const srcD = cs.d !== undefined ? cs.d : preset.d;
        const cosine = {
            preset: presetName,
            a: iqArr3(srcA, 0, 1),
            b: iqArr3(srcB, 0, 1),
            c: iqArr3(srcC, 0, 16),
            d: iqArr3(srcD, 0, 1),
            cycles: Math.max(1, Math.round(Number(cs.cycles) || 1))
        };
        const phase = clamp01(Number(colorSrc.phase) || 0);
        const cycleSpeed = clamp(
            colorSrc.cycleSpeed !== undefined ? Number(colorSrc.cycleSpeed) : 0.25, 0, 1);
        const effSrc = raw.effects || {};
        const dither = raw.dither || {};
        const mode = dither.mode || 'none';
        const items = effSrc.items !== undefined ? effSrc.items :
            (mode === 'none' ? [] : [{
                id: mode,
                mix: dither.mix !== undefined ? dither.mix : 1,
                params: {
                    ratio: dither.ratio,
                    queue: dither.queue,
                    strength: dither.strength
                }
            }]);
        const effects = {
            stackMode: effSrc.stackMode === true,
            seed: effSrc.seed !== undefined ? effSrc.seed : seed,
            items: items
        };
        /* preserve legacy emboss..posterize for applyEffects compatibility */
        for (let i = 0; i < EFFECT_ORDER.length; i++) {
            const name = EFFECT_ORDER[i];
            if (effSrc[name] !== undefined) effects[name] = effSrc[name];
        }
        return {
            width: raw.width !== undefined ? raw.width : 512,
            height: raw.height !== undefined ? raw.height : 512,
            math: {
                seed: seed,
                tiles: tiles,
                generator: generator,
                mode: mathMode,
                loop: mathLoop
            },
            color: {
                palette: palette,
                mode: colorMode,
                cosine: cosine,
                phase: phase,
                cycleSpeed: cycleSpeed
            },
            effects: effects
        };
    }

    /* 3-stage cached pipeline. Stage 1 (math) produces the source height /
       linear RGB and is keyed by dimensions + math config; Stage 2 (color)
       produces the palette-mapped base RGBA, Oklab source and linear buffer
       and is keyed by the Stage 1 key + color config. Stage 3 (dither +
       effects) always runs against a fresh clone, so cached buffers are
       never mutated and consecutive renders can skip work. Pure CPU JS. */
    const _stageCache = { math: null, color: null };

    function _generatorKey(g) {
        if (!g || !g.type) return 'def';
        /* Custom generators contribute no bytes to the key; their imageData
           is compared by identity on the cache entry instead. */
        if (g.type === 'custom' && g.imageData) return 'custom';
        let out = g.type;
        if (typeof g === 'object') {
            try { out += JSON.stringify(g); } catch (e) { out += '|cfg'; }
        }
        return out;
    }

    /* Full pipeline: generator -> Oklab source -> palette dither -> effects.
       Returns { width, height, rgba, heightField, linear, oklab, palette,
       cacheHit: { math, color } }, where width/height are the numeric
       dimensions and heightField is the Float32Array height buffer. */
    function renderRecipe(recipe) {
        const r = migrateRecipe(recipe);
        let width = Math.max(1, Math.round(r.width));
        let height = Math.max(1, Math.round(r.height));
        const g = r.math.generator || {};
        if (g.type === 'custom' && g.imageData) {
            width = Math.max(1, Math.round(g.imageData.width));
            height = Math.max(1, Math.round(g.imageData.height));
        }
        const seed = r.math.seed >>> 0;
        const gImage = (g.type === 'custom' && g.imageData) ? g.imageData : null;
        const mathKey = width + 'x' + height + ':' + seed + ':' +
            (r.math.tiles === undefined ? '' : r.math.tiles) + ':' + _generatorKey(g) +
            (r.math.mode === 'loop'
                ? ':' + r.math.mode + ':' + JSON.stringify(r.math.loop)
                : '');
        const colorKey = JSON.stringify([
            r.color.palette === undefined ? null : r.color.palette,
            r.color.mode,
            r.color.mode === 'cosine' ? r.color.cosine : null,
            r.color.phase
        ]);

        /* Stage 1: math / source generation (height field + linear RGB) */
        let mathHit = false;
        if (_stageCache.math && _stageCache.math.key === mathKey &&
            _stageCache.math.imageData === gImage) mathHit = true;
        if (!mathHit) {
            const src = generateSource({
                width, height, seed, tiles: r.math.tiles, generator: g,
                mode: r.math.mode, loop: r.math.loop
            });
            _stageCache.math = {
                key: mathKey,
                imageData: gImage,
                height: src.height,
                linearRgb: src.linearRgb,
                hasColor: src.hasColor
            };
        }
        const mathStage = _stageCache.math;
        const n = width * height;

        /* Stage 2: color mapping (palette ramp -> base RGBA + Oklab source) */
        let colorHit = false;
        if (_stageCache.color && _stageCache.color.mathKey === mathKey &&
            _stageCache.color.colorKey === colorKey) colorHit = true;
        if (!colorHit) {
            const palette = resolvePalette(r.color);
            const srcOk = new Float32Array(3 * n);
            const baseLinear = new Float32Array(3 * n);
            const baseRGBA = new Uint8ClampedArray(4 * n);
            if (r.color.mode === 'cosine') {
                /* Direct IQ cosine colorization from the height field. */
                const cos = r.color.cosine;
                for (let p = 0; p < n; p++) {
                    const rgb = evalIqCosine(mathStage.height[p], cos, r.color.phase, cos.cycles);
                    const lr = srgbToLinear(rgb[0]);
                    const lg = srgbToLinear(rgb[1]);
                    const lb = srgbToLinear(rgb[2]);
                    const ok = linearRgbToOklab(lr, lg, lb);
                    srcOk[p * 3] = ok[0];
                    srcOk[p * 3 + 1] = ok[1];
                    srcOk[p * 3 + 2] = ok[2];
                    baseLinear[p * 3] = lr;
                    baseLinear[p * 3 + 1] = lg;
                    baseLinear[p * 3 + 2] = lb;
                    baseRGBA[p * 4] = rgb[0] * 255;
                    baseRGBA[p * 4 + 1] = rgb[1] * 255;
                    baseRGBA[p * 4 + 2] = rgb[2] * 255;
                    baseRGBA[p * 4 + 3] = 255;
                }
            } else if (mathStage.hasColor) {
                for (let p = 0; p < n; p++) {
                    const lr = mathStage.linearRgb[p * 3];
                    const lg = mathStage.linearRgb[p * 3 + 1];
                    const lb = mathStage.linearRgb[p * 3 + 2];
                    const ok = linearRgbToOklab(lr, lg, lb);
                    srcOk[p * 3] = ok[0];
                    srcOk[p * 3 + 1] = ok[1];
                    srcOk[p * 3 + 2] = ok[2];
                    baseLinear[p * 3] = lr;
                    baseLinear[p * 3 + 1] = lg;
                    baseLinear[p * 3 + 2] = lb;
                    baseRGBA[p * 4] = linearToSrgb(lr) * 255;
                    baseRGBA[p * 4 + 1] = linearToSrgb(lg) * 255;
                    baseRGBA[p * 4 + 2] = linearToSrgb(lb) * 255;
                    baseRGBA[p * 4 + 3] = 255;
                }
            } else {
                for (let p = 0; p < n; p++) {
                    const ramp = samplePaletteRamp(palette, mathStage.height[p]);
                    const lr = ramp[0], lg = ramp[1], lb = ramp[2];
                    const ok = linearRgbToOklab(lr, lg, lb);
                    srcOk[p * 3] = ok[0];
                    srcOk[p * 3 + 1] = ok[1];
                    srcOk[p * 3 + 2] = ok[2];
                    baseLinear[p * 3] = lr;
                    baseLinear[p * 3 + 1] = lg;
                    baseLinear[p * 3 + 2] = lb;
                    baseRGBA[p * 4] = linearToSrgb(lr) * 255;
                    baseRGBA[p * 4 + 1] = linearToSrgb(lg) * 255;
                    baseRGBA[p * 4 + 2] = linearToSrgb(lb) * 255;
                    baseRGBA[p * 4 + 3] = 255;
                }
            }
            _stageCache.color = {
                mathKey: mathKey,
                colorKey: colorKey,
                baseRGBA: baseRGBA,
                srcOk: srcOk,
                baseLinear: baseLinear,
                palette: palette
            };
        }
        const colorStage = _stageCache.color;

        /* Stage 3: always fresh. Clone the cached base so effects and dither
           can write in place without corrupting the cache. */
        const rgbaOut = new Uint8ClampedArray(colorStage.baseRGBA);
        const ctx = {
            srcOk: colorStage.srcOk,
            palette: colorStage.palette,
            oklabOut: null,
            linearOut: null,
            seed: r.effects.seed >>> 0
        };
        applyActiveEffects(rgbaOut, width, height, r.effects, ctx);
        applyEffects(rgbaOut, width, height, mathStage.height, r.effects);
        return {
            width: width,
            height: height,
            rgba: rgbaOut,
            heightField: mathStage.height,
            linear: ctx.linearOut || colorStage.baseLinear,
            oklab: ctx.oklabOut || colorStage.srcOk,
            palette: colorStage.palette,
            cacheHit: { math: mathHit, color: colorHit }
        };
    }

    /* Deterministic random recipe from an integer seed (no builtin RNG). */
    function randomizeRecipe(seed) {
        const rand = mulberry32(seed >>> 0);
        const genTypes = ['fbm', 'domainwarp', 'voronoi', 'reaction', 'bricks',
            'marble', 'waves', 'caustics', 'paper', 'foil'];
        const type = genTypes[Math.floor(rand() * genTypes.length)];
        const ditherModes = ['none', 'hilbert', 'gilbert', 'morton', 'bayer', 'floyd', 'atkinson'];
        const mode = ditherModes[Math.floor(rand() * ditherModes.length)];
        const names = paletteNames();
        const palName = names[Math.floor(rand() * names.length)];
        const presetNames = Object.keys(RD_PRESETS);
        const preset = presetNames[Math.floor(rand() * presetNames.length)];

        const generator = { type: type };
        if (type === 'fbm' || type === 'domainwarp') {
            generator.octaves = 3 + Math.floor(rand() * 4);
            generator.gain = 0.35 + rand() * 0.3;
            if (type === 'domainwarp') generator.warp = 0.2 + rand() * 1.6;
        } else if (type === 'voronoi') {
            generator.jitter = rand();
        } else if (type === 'reaction') {
            generator.preset = preset;
            generator.steps = 250 + Math.floor(rand() * 550);
            generator.disks = 8 + Math.floor(rand() * 7);
        } else if (type === 'bricks') {
            generator.courses = 2 * (2 + Math.floor(rand() * 6));
            generator.mortar = 0.05 + rand() * 0.2;
            generator.variation = rand();
            generator.grain = rand() * 0.5;
        } else if (type === 'marble') {
            generator.frequency = 2 + Math.floor(rand() * 10);
            generator.angle = Math.floor(rand() * 180);
            generator.warp = rand() * 2;
            generator.octaves = 3 + Math.floor(rand() * 3);
            generator.gain = 0.35 + rand() * 0.3;
            generator.grain = rand() * 0.7;
        } else if (type === 'waves') {
            generator.waves = 4 + Math.floor(rand() * 12);
            generator.angle = Math.floor(rand() * 7) * 15;
            generator.warp = 0.3 + rand() * 1.6;
            generator.sharp = rand();
            generator.octaves = 3 + Math.floor(rand() * 3);
            generator.gain = 0.35 + rand() * 0.3;
        } else if (type === 'caustics') {
            generator.rays = 5 + Math.floor(rand() * 8);
            generator.wobble = 0.3 + rand() * 1.4;
            generator.sharp = 3 + rand() * 10;
        } else if (type === 'paper') {
            generator.grain = rand();
            generator.scratches = rand();
            generator.blotch = rand();
        } else if (type === 'foil') {
            generator.jitter = 0.5 + rand() * 0.5;
            generator.crease = rand();
            generator.wrinkle = rand() * 0.8;
            generator.facet = rand();
        }

        /* effects stack: dither op as item; legacy flags kept for applyEffects */
        const effects = {
            stackMode: false,
            seed: seed >>> 0,
            items: mode === 'none' ? [] : [{
                id: mode,
                mix: 1,
                params: {
                    ratio: 4 + Math.floor(rand() * 29),
                    queue: 8 + Math.floor(rand() * 9),
                    strength: rand()
                }
            }]
        };
        for (let i = 0; i < EFFECT_ORDER.length; i++) {
            const name = EFFECT_ORDER[i];
            const on = rand() < 0.25;
            let value = 1;
            if (name === 'emboss') value = 0.3 + rand() * 0.7;
            else if (name === 'gamma') value = 0.6 + rand() * 1.4;
            else if (name === 'contrast') value = 0.5 + rand() * 1.2;
            else if (name === 'saturation') value = 0.4 + rand() * 1.4;
            else if (name === 'posterize') value = 3 + Math.floor(rand() * 10);
            effects[name] = { on: on, value: value };
        }

        return {
            width: 512,
            height: 512,
            math: {
                seed: seed >>> 0,
                tiles: 1 + Math.floor(rand() * 8),
                generator: generator,
                mode: 'static',
                loop: { type: 'julia_loop', t: 0, speed: 0.25, loopRes: 256, params: {} }
            },
            color: (rand() < 0.5
                ? (function () {
                    const cp = randomIqCosineParams(rand);
                    cp.cycles = 1 + Math.floor(rand() * 4);
                    return {
                        palette: { kind: 'builtin', name: palName },
                        mode: 'cosine',
                        cosine: cp,
                        phase: rand(),
                        cycleSpeed: 0.25
                    };
                })()
                : {
                    palette: { kind: 'builtin', name: palName },
                    mode: 'stops',
                    cosine: { preset: 'rainbow', a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0, 0.33, 0.67], cycles: 1 },
                    phase: 0,
                    cycleSpeed: 0.25
                }),
            effects: effects
        };
    }

    const DEFAULT_RECIPE = {
        width: 512,
        height: 512,
        math: {
            seed: 1337,
            tiles: 3,
            generator: { type: 'domainwarp', warp: 0.9, octaves: 5, gain: 0.5 },
            mode: 'static',
            loop: { type: 'julia_loop', t: 0, speed: 0.25, loopRes: 256, params: {} }
        },
        color: {
            palette: { kind: 'builtin', name: 'noir' },
            mode: 'stops',
            cosine: {
                preset: 'rainbow',
                a: [0.5, 0.5, 0.5],
                b: [0.5, 0.5, 0.5],
                c: [1, 1, 1],
                d: [0, 0.33, 0.67],
                cycles: 1
            },
            phase: 0,
            cycleSpeed: 0.25
        },
        effects: {
            stackMode: false,
            seed: 1337,
            items: [{ id: 'gilbert', mix: 1, params: { ratio: 16, queue: 16, strength: 0.5 } }],
            emboss: { on: false, value: 0.5 },
            gamma: { on: false, value: 1 },
            contrast: { on: false, value: 1 },
            saturation: { on: false, value: 1 },
            posterize: { on: false, value: 8 }
        }
    };

    /* ==================================================================== *
     * 13. Public API
     * ==================================================================== */

    return {
        VERSION: '1.0.0',
        /* utilities */
        clamp01: clamp01,
        clamp: clamp,
        lerp: lerp,
        wrap: wrap,
        /* PRNG / hash */
        mulberry32: mulberry32,
        hash2i: hash2i,
        /* color */
        srgbToLinear: srgbToLinear,
        linearToSrgb: linearToSrgb,
        linearRgbToOklab: linearRgbToOklab,
        oklabToLinearRgb: oklabToLinearRgb,
        oklabDistSq: oklabDistSq,
        hexToRgb01: hexToRgb01,
        rgb01ToHex: rgb01ToHex,
        /* palettes */
        paletteNames: paletteNames,
        getPalette: getPalette,
        parseHexPalette: parseHexPalette,
        extractPaletteOklab: extractPaletteOklab,
        samplePaletteRamp: samplePaletteRamp,
        hslToRgb01: hslToRgb01,
        harmonyPalette: harmonyPalette,
        IQ_COSINE_PRESETS: IQ_COSINE_PRESETS,
        evalIqCosine: evalIqCosine,
        randomIqCosineParams: randomIqCosineParams,
        iqCosinePalette: iqCosinePalette,
        /* noise */
        periodicNoise2D: periodicNoise2D,
        fbm: fbm,
        domainWarpHeight: domainWarpHeight,
        /* curves */
        gilbert2d: gilbert2d,
        hilbert2d: hilbert2d,
        hilbertD2xy: hilbertD2xy,
        morton2d: morton2d,
        /* dither */
        riemerWeights: riemerWeights,
        ditherOklab: ditherOklab,
        /* generators */
        generateFbm: generateFbm,
        generateDomainWarp: generateDomainWarp,
        generateVoronoi: generateVoronoi,
        generateMarble: generateMarble,
        generateBricks: generateBricks,
        generateReaction: generateReaction,
        generateMandelbrot: generateMandelbrot,
        generateJulia: generateJulia,
        generateWaves: generateWaves,
        generateCaustics: generateCaustics,
        generatePaper: generatePaper,
        generateFoil: generateFoil,
        fractalSeedOffsets: fractalSeedOffsets,
        customImageSource: customImageSource,
        generateSource: generateSource,
        LOOP_REGISTRY: LOOP_REGISTRY,
        generateLoop: generateLoop,
        RD_PRESETS: RD_PRESETS,
        RD_DEFAULTS: RD_DEFAULTS,
        resolvePalette: resolvePalette,
        /* effects */
        EFFECT_ORDER: EFFECT_ORDER,
        applyEffects: applyEffects,
        EFFECT_REGISTRY: EFFECT_REGISTRY,
        makeRng: makeRng,
        noise2D: noise2D,
        sampleBilinear: sampleBilinear,
        fastBoxBlurRGBA: fastBoxBlurRGBA,
        applyActiveEffects: applyActiveEffects,
        /* PBR */
        heightToNormal: heightToNormal,
        heightToRoughness: heightToRoughness,
        heightToAO: heightToAO,
        buildPbrSet: buildPbrSet,
        /* orchestration */
        renderRecipe: renderRecipe,
        randomizeRecipe: randomizeRecipe,
        migrateRecipe: migrateRecipe,
        DEFAULT_RECIPE: DEFAULT_RECIPE
    };
})();

if (typeof module !== 'undefined') module.exports = FractDith;