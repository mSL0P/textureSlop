/*
 * FractDith engine test suite — run with: node test_engine.js
 * Every assertion must pass; exits non-zero on any failure.
 */
'use strict';

const F = require('./engine.js');

let passed = 0;
let failed = 0;

function check(name, cond, detail) {
    if (cond) {
        passed++;
    } else {
        failed++;
        console.log('FAIL: ' + name + (detail ? ' — ' + detail : ''));
    }
}

function approx(a, b, eps) {
    return Math.abs(a - b) < eps;
}

/* ---------------------------------------------------------------- *
 * 1. Oklab round-trip: max channel error < 1e-4
 * ---------------------------------------------------------------- */
{
    let maxErr = 0;
    const probe = [
        [0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], [0.2, 0.6, 0.9],
        [0.9, 0.1, 0.3], [0.04045, 0.5, 1.0], [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [0.12, 0.45, 0.78],
        [0.7, 0.2, 0.05], [0.33, 0.33, 0.33], [0.001, 0.999, 0.5]
    ];
    for (let i = 0; i <= 16; i++) {
        for (let j = 0; j <= 16; j++) {
            for (let k = 0; k <= 4; k++) {
                probe.push([i / 16, j / 16, k / 4]);
            }
        }
    }
    for (const c of probe) {
        const ok = F.linearRgbToOklab(c[0], c[1], c[2]);
        const back = F.oklabToLinearRgb(ok[0], ok[1], ok[2]);
        for (let i = 0; i < 3; i++) {
            const e = Math.abs(back[i] - c[i]);
            if (e > maxErr) maxErr = e;
        }
    }
    check('Oklab round-trip max channel error < 1e-4', maxErr < 1e-4, 'maxErr=' + maxErr);
}

/* sRGB <-> linear sanity */
{
    check('srgbToLinear threshold branch', approx(F.srgbToLinear(0.04045), 0.04045 / 12.92, 1e-12));
    check('linearToSrgb identity at 0 and 1',
        F.linearToSrgb(0) === 0 && approx(F.linearToSrgb(1), 1, 1e-12),
        'got ' + F.linearToSrgb(1));
    check('srgbToLinear(1) ~ 1', approx(F.srgbToLinear(1), 1, 1e-12));
    check('wrap negative', F.wrap(-1, 7) === 6);
    check('wrap positive', F.wrap(8, 7) === 1);
}

/* ---------------------------------------------------------------- *
 * 2. Curve orders visit every pixel exactly once
 * ---------------------------------------------------------------- */
function checkCurve(name, order, width, height) {
    if (!order || order.length !== width * height) {
        check(name + ' length', false, 'len=' + (order ? order.length : 'null'));
        return;
    }
    const seen = new Uint8Array(width * height);
    let dup = 0, oob = 0;
    for (let i = 0; i < order.length; i++) {
        const p = order[i];
        if (p < 0 || p >= seen.length) { oob++; continue; }
        if (seen[p]) dup++;
        seen[p] = 1;
    }
    let missing = 0;
    for (let p = 0; p < seen.length; p++) if (!seen[p]) missing++;
    check(name + ' covers every pixel exactly once', dup === 0 && oob === 0 && missing === 0,
        'dup=' + dup + ' oob=' + oob + ' missing=' + missing);
    /* locality: consecutive visits should mostly be adjacent (space-filling).
       Degenerate curves with < 2 pixels have no steps to measure. */
    if (order.length >= 2) {
        let adj = 0;
        for (let i = 1; i < order.length; i++) {
            const a = order[i - 1], b = order[i];
            const ax = a % width, ay = (a / width) | 0;
            const bx = b % width, by = (b / width) | 0;
            const d = Math.abs(ax - bx) + Math.abs(ay - by);
            if (d === 1) adj++;
        }
        const frac = adj / (order.length - 1);
        check(name + ' spatial locality (adjacent steps >= 50%)', frac >= 0.5, 'frac=' + frac.toFixed(3));
    }
}

checkCurve('gilbert2d(64,64)', F.gilbert2d(64, 64), 64, 64);
checkCurve('gilbert2d(50,37)', F.gilbert2d(50, 37), 50, 37);
checkCurve('hilbert2d(64)', F.hilbert2d(64, 64), 64, 64);
checkCurve('hilbert2d(128)', F.hilbert2d(128, 128), 128, 128);
checkCurve('gilbert2d(1,1)', F.gilbert2d(1, 1), 1, 1);
checkCurve('gilbert2d(7,13)', F.gilbert2d(7, 13), 7, 13);
checkCurve('gilbert2d(16,1)', F.gilbert2d(16, 1), 16, 1);
checkCurve('gilbert2d(1,16)', F.gilbert2d(1, 16), 1, 16);
checkCurve('morton2d(64,64)', F.morton2d(64, 64), 64, 64);
checkCurve('morton2d(50,37)', F.morton2d(50, 37), 50, 37);

/* hilbert delegates to gilbert for non-power-of-two */
{
    const a = F.hilbert2d(50, 37);
    const b = F.gilbert2d(50, 37);
    check('hilbert2d delegates to gilbert2d for non-pow2', a.length === b.length && a.every((v, i) => v === b[i]));
}

/* ---------------------------------------------------------------- *
 * 3. Riemersma weights: weight[0] === 1.0, weight[q-1] ~ 1/r
 * ---------------------------------------------------------------- */
{
    for (const r of [2, 4, 8, 16, 32, 64]) {
        for (const q of [8, 12, 16, 24, 32]) {
            const w = F.riemerWeights(r, q);
            check('riemerWeights(' + r + ',' + q + ') weight[0] === 1.0', w[0] === 1.0, 'w0=' + w[0]);
            check('riemerWeights(' + r + ',' + q + ') weight[q-1] ~ 1/r',
                Math.abs(w[q - 1] - 1 / r) < 1e-6, 'w[q-1]=' + w[q - 1]);
            let mono = true;
            for (let i = 1; i < q; i++) if (w[i] >= w[i - 1]) mono = false;
            check('riemerWeights(' + r + ',' + q + ') strictly decreasing', mono);
        }
    }
}
/* ---------------------------------------------------------------- *
 * 4. Generators: finite, in-range, variance > 0.05
 * ---------------------------------------------------------------- */
function heightStats(h) {
    let min = Infinity, max = -Infinity, sum = 0, sumSq = 0, bad = 0;
    for (let i = 0; i < h.length; i++) {
        const v = h[i];
        if (!Number.isFinite(v)) { bad++; continue; }
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
        sumSq += v * v;
    }
    const mean = sum / h.length;
    const variance = sumSq / h.length - mean * mean;
    return { min: min, max: max, mean: mean, variance: variance, bad: bad };
}

const GEN_CASES = [
    ['fbm', { type: 'fbm', tiles: 3, octaves: 5, gain: 0.5 }],
    ['domainwarp', { type: 'domainwarp', tiles: 3, warp: 0.9, octaves: 5, gain: 0.5 }],
    ['voronoi', { type: 'voronoi', tiles: 5, jitter: 0.7 }],
    ['marble', { type: 'marble', tiles: 3, frequency: 5, warp: 1.2, angle: 30, octaves: 4, gain: 0.5 }],
    ['bricks', { type: 'bricks', tiles: 6, courses: 8, mortar: 0.12, variation: 0.6, grain: 0.2 }],
    ['reaction', { type: 'reaction', preset: 'coral', steps: 400, disks: 10 }]
];

for (const size of [[64, 64], [50, 37]]) {
    for (const gc of GEN_CASES) {
        const gname = gc[0], gen = gc[1];
        const label = gname + ' ' + size[0] + 'x' + size[1];
        const out = F.generateSource({
            width: size[0], height: size[1], seed: 12345, tiles: 3, generator: gen
        });
        const h = out.height;
        const st = heightStats(h);
        check(label + ': height length', h.length === size[0] * size[1]);
        check(label + ': no NaN/Infinity', st.bad === 0, 'bad=' + st.bad);
        check(label + ': in [0,1]', st.min >= 0 && st.max <= 1,
            'min=' + st.min + ' max=' + st.max);
        check(label + ': variance > 0.05', st.variance > 0.05,
            'var=' + st.variance.toFixed(4));
    }
}
/* customImageSource */
{
    const w = 8, h = 4;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) {
        rgba[p * 4] = (p * 37) % 256;
        rgba[p * 4 + 1] = (p * 91) % 256;
        rgba[p * 4 + 2] = (p * 13) % 256;
        rgba[p * 4 + 3] = 255;
    }
    const src = F.customImageSource(rgba, w, h);
    check('customImageSource hasColor', src.hasColor === true);
    check('customImageSource linear length', src.linearRgb.length === 3 * w * h);
    check('customImageSource height length', src.height.length === w * h);
    const st = heightStats(src.height);
    check('customImageSource height finite', st.bad === 0);
    check('customImageSource height in [0,1]', st.min >= 0 && st.max <= 1);
}

/* Palette extraction + ramp */
{
    const w = 32, h = 32;
    const lin = new Float32Array(3 * w * h);
    for (let p = 0; p < w * h; p++) {
        lin[p * 3] = (p % 16) / 15;
        lin[p * 3 + 1] = ((p >> 4) % 16) / 15;
        lin[p * 3 + 2] = 1 - lin[p * 3];
    }
    const pal = F.extractPaletteOklab(lin, w, h, 5, 999);
    check('extractPaletteOklab returns k entries', pal.length === 5);
    let okHex = true;
    for (const e of pal) if (!/^#[0-9a-f]{6}$/.test(e.hex)) okHex = false;
    check('extractPaletteOklab hex format', okHex);
    const det1 = F.extractPaletteOklab(lin, w, h, 5, 999);
    const det2 = F.extractPaletteOklab(lin, w, h, 5, 999);
    check('extractPaletteOklab deterministic',
        det1.every((e, i) => e.hex === det2[i].hex));
    const ramp = F.samplePaletteRamp(pal, 0.5);
    check('samplePaletteRamp returns 3 finite channels',
        ramp.length === 3 && ramp.every((c) => Number.isFinite(c) && c >= 0 && c <= 1));
}

/* Noise periodicity (seamlessness): f(u=0) must equal f(u=1-) trend,
   i.e. periodicNoise2D wraps exactly on integer periods. */
{
    let seamOk = true;
    for (let i = 0; i < 50; i++) {
        const y = i * 0.37;
        const a = F.periodicNoise2D(0, y, 8, 42);
        const b = F.periodicNoise2D(8, y, 8, 42);
        if (a !== b) seamOk = false;
    }
    check('periodicNoise2D wraps exactly on period', seamOk);
    let fbmSeam = true;
    for (let i = 0; i < 30; i++) {
        const v = i * 0.11;
        const a = F.fbm(0, v, 7, 4, 5, 0.5);
        const b = F.fbm(4, v, 7, 4, 5, 0.5);
        if (a !== b) fbmSeam = false;
    }
    check('fbm wraps exactly on period', fbmSeam);
}
/* ---------------------------------------------------------------- *
 * 5. All 7 dither modes run on 64x64 and 50x37
 * ---------------------------------------------------------------- */
const DITHER_MODES = ['none', 'hilbert', 'gilbert', 'morton', 'bayer', 'floyd', 'atkinson'];

for (const size of [[64, 64], [50, 37]]) {
    const w = size[0], h = size[1];
    const n = w * h;
    /* deterministic synthetic Oklab source: smooth gradient + ripple */
    const srcOk = new Float32Array(3 * n);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const p = y * w + x;
            const u = x / w, v = y / h;
            const L = 0.15 + 0.7 * (0.5 + 0.5 * Math.sin(6.2831853 * (u + v)));
            srcOk[p * 3] = L;
            srcOk[p * 3 + 1] = 0.12 * Math.sin(6.2831853 * u);
            srcOk[p * 3 + 2] = 0.08 * Math.cos(6.2831853 * v);
        }
    }
    const pal = F.getPalette('risograph');
    for (const mode of DITHER_MODES) {
        const label = 'dither ' + mode + ' ' + w + 'x' + h;
        let out;
        try {
            out = F.ditherOklab(srcOk, w, h, pal, mode,
                { ratio: 16, queue: 16, strength: 0.5 });
        } catch (err) {
            check(label + ': runs without throwing', false, String(err));
            continue;
        }
        check(label + ': runs without throwing', true);
        check(label + ': rgba length', out.rgba.length === 4 * n);
        check(label + ': oklab length', out.oklabOut.length === 3 * n);
        check(label + ': linear length', out.linearOut.length === 3 * n);
        let alphaOk = true, finiteOk = true;
        for (let p = 0; p < n; p++) {
            if (out.rgba[p * 4 + 3] !== 255) alphaOk = false;
            for (let c = 0; c < 3; c++) {
                if (!Number.isFinite(out.oklabOut[p * 3 + c]) ||
                    !Number.isFinite(out.linearOut[p * 3 + c])) finiteOk = false;
            }
        }
        check(label + ': alpha all 255', alphaOk);
        check(label + ': outputs finite', finiteOk);
        /* every quantized pixel must equal a palette entry in Oklab */
        let palOk = true;
        for (let p = 0; p < n && palOk; p++) {
            let found = false;
            for (const e of pal) {
                if (Math.abs(out.oklabOut[p * 3] - e.oklab[0]) < 1e-5 &&
                    Math.abs(out.oklabOut[p * 3 + 1] - e.oklab[1]) < 1e-5 &&
                    Math.abs(out.oklabOut[p * 3 + 2] - e.oklab[2]) < 1e-5) { found = true; break; }
            }
            if (!found) palOk = false;
        }
        check(label + ': output colors are palette entries', palOk);
    }
}
/* ---------------------------------------------------------------- *
 * 6. Post-effects + PBR maps run on 64x64 and 50x37
 * ---------------------------------------------------------------- */
for (const size of [[64, 64], [50, 37]]) {
    const w = size[0], h = size[1];
    const recipe = {
        seed: 777, width: w, height: h, tiles: 3,
        generator: { type: 'fbm', tiles: 3, octaves: 4, gain: 0.5 },
        palette: { kind: 'builtin', name: 'thermal' },
        dither: { mode: 'gilbert', ratio: 16, queue: 16, strength: 0.5 },
        effects: {
            emboss: { on: true, value: 0.5 },
            gamma: { on: true, value: 1.3 },
            contrast: { on: true, value: 1.2 },
            saturation: { on: true, value: 1.4 },
            posterize: { on: true, value: 6 }
        }
    };
    let res;
    try {
        res = F.renderRecipe(recipe);
    } catch (err) {
        check('renderRecipe all-effects ' + w + 'x' + h, false, String(err));
        continue;
    }
    check('renderRecipe all-effects ' + w + 'x' + h + ': rgba length',
        res.rgba.length === 4 * w * h);
    check('renderRecipe all-effects ' + w + 'x' + h + ': numeric dims match recipe',
        typeof res.height === 'number' && res.width === w && res.height === h,
        'got ' + res.width + 'x' + res.height);
    check('renderRecipe all-effects ' + w + 'x' + h + ': heightField length',
        res.heightField.length === w * h);
    let alphaOk = true, bytesOk = true;
    for (let p = 0; p < w * h; p++) {
        if (res.rgba[p * 4 + 3] !== 255) alphaOk = false;
        for (let c = 0; c < 3; c++) {
            const v = res.rgba[p * 4 + c];
            if (v < 0 || v > 255) bytesOk = false;
        }
    }
    check('renderRecipe all-effects: alpha 255', alphaOk);
    check('renderRecipe all-effects: bytes in range', bytesOk);

    let pbr;
    try {
        pbr = F.buildPbrSet(res, {
            normalStrength: 2, roughLo: 0.35, roughHi: 0.95,
            aoRadius: 3, aoStrength: 1
        });
    } catch (err) {
        check('buildPbrSet ' + w + 'x' + h, false, String(err));
        continue;
    }
    const maps = ['albedo', 'heightMap', 'normal', 'roughness', 'ao'];
    for (const m of maps) {
        check('buildPbrSet has ' + m + ' ' + w + 'x' + h,
            pbr[m] && pbr[m].length === 4 * w * h);
    }
    let normalRangeOk = true;
    for (let p = 0; p < w * h; p++) {
        for (let c = 0; c < 3; c++) {
            const v = pbr.normal[p * 4 + c];
            if (v < 0 || v > 255) normalRangeOk = false;
        }
        /* blue channel (z) must be dominant-ish: encoded nz >= 0.5*255 */
        if (pbr.normal[p * 4 + 2] < 127) normalRangeOk = false;
    }
    check('buildPbrSet normal sane ' + w + 'x' + h, normalRangeOk);
}
/* ---------------------------------------------------------------- *
 * 7. Determinism: identical seeds -> bit-for-bit identical output
 * ---------------------------------------------------------------- */
{
    const recipe = {
        seed: 20261218, width: 64, height: 64, tiles: 4,
        generator: { type: 'domainwarp', tiles: 4, warp: 1.1, octaves: 4, gain: 0.5 },
        palette: { kind: 'builtin', name: 'cyber_acid' },
        dither: { mode: 'hilbert', ratio: 12, queue: 12, strength: 0.5 },
        effects: {
            emboss: { on: true, value: 0.4 },
            gamma: { on: false, value: 1 },
            contrast: { on: true, value: 1.1 },
            saturation: { on: false, value: 1 },
            posterize: { on: false, value: 8 }
        }
    };
    const a = F.renderRecipe(recipe);
    const b = F.renderRecipe(JSON.parse(JSON.stringify(recipe)));
    let same = a.rgba.length === b.rgba.length;
    for (let i = 0; same && i < a.rgba.length; i++) {
        if (a.rgba[i] !== b.rgba[i]) same = false;
    }
    check('renderRecipe deterministic (bytes identical)', same);

    /* height determinism too */
    let hSame = a.heightField.length === b.heightField.length;
    for (let i = 0; hSame && i < a.heightField.length; i++) {
        if (a.heightField[i] !== b.heightField[i]) hSame = false;
    }
    check('renderRecipe deterministic (height identical)', hSame);

    /* different seed -> different output (sanity, not required but cheap) */
    const recipe2 = JSON.parse(JSON.stringify(recipe));
    recipe2.seed = 20261219;
    const c = F.renderRecipe(recipe2);
    let diff = false;
    for (let i = 0; i < a.rgba.length; i++) {
        if (a.rgba[i] !== c.rgba[i]) { diff = true; break; }
    }
    check('different seed changes output', diff);
}

/* ---------------------------------------------------------------- *
 * 8. randomizeRecipe: deterministic, valid, renders
 * ---------------------------------------------------------------- */
{
    const r1 = F.randomizeRecipe(4242);
    const r2 = F.randomizeRecipe(4242);
    check('randomizeRecipe deterministic JSON',
        JSON.stringify(r1) === JSON.stringify(r2));
    const genTypes = ['fbm', 'domainwarp', 'voronoi', 'reaction', 'bricks', 'marble',
        'waves', 'caustics', 'paper', 'foil'];
    check('randomizeRecipe valid generator type',
        genTypes.indexOf(r1.math.generator.type) >= 0, r1.math.generator.type);
    const ditherItem = r1.effects.items.length ? r1.effects.items[0] : null;
    check('randomizeRecipe valid dither mode',
        ditherItem === null ? true : DITHER_MODES.indexOf(ditherItem.id) >= 0,
        ditherItem ? ditherItem.id : 'none');
    check('randomizeRecipe seed preserved', r1.math.seed === 4242);
    let res;
    try {
        /* shrink resolution so reaction randomization stays fast in tests */
        const small = JSON.parse(JSON.stringify(r1));
        small.width = 64;
        small.height = 64;
        if (small.math.generator.type === 'reaction') small.math.generator.steps = 300;
        res = F.renderRecipe(small);
    } catch (err) {
        check('randomizeRecipe render', false, String(err));
        res = null;
    }
    if (res) {
        check('randomizeRecipe render rgba length',
            res.rgba.length === 4 * 64 * 64);
    }
}
/* ---------------------------------------------------------------- *
 * 8b. migrateRecipe: legacy recipes convert to the new schema
 * ---------------------------------------------------------------- */
{
    const legacy = {
        seed: 99, width: 32, height: 24, tiles: 2,
        generator: { type: 'fbm', octaves: 3 },
        palette: { kind: 'builtin', name: 'noir' },
        dither: { mode: 'hilbert', ratio: 8, queue: 8, strength: 0.5 },
        effects: { emboss: { on: true, value: 0.5 }, gamma: { on: false, value: 1 } }
    };
    const m = F.migrateRecipe(legacy);
    check('migrateRecipe legacy -> math/color/effects',
        m.width === 32 && m.height === 24 && m.math.seed === 99 &&
        m.math.tiles === 2 && m.math.generator.type === 'fbm' &&
        m.color.palette.name === 'noir' && m.effects.items.length === 1 &&
        m.effects.items[0].id === 'hilbert' && m.effects.items[0].params.ratio === 8 &&
        m.effects.emboss.on === true, JSON.stringify(m));
    const none = F.migrateRecipe({
        seed: 7, width: 16, height: 16,
        dither: { mode: 'none' },
        effects: { posterize: { on: true, value: 4 } }
    });
    check('migrateRecipe dither none -> empty items, legacy effects kept',
        none.effects.items.length === 0 && none.effects.posterize.value === 4 &&
        none.math.seed === 7);
    check('migrateRecipe stackMode boolean coercion',
        F.migrateRecipe({ effects: { stackMode: true } }).effects.stackMode === true &&
        F.migrateRecipe({ effects: { stackMode: 'yes' } }).effects.stackMode === false &&
        F.migrateRecipe({}).effects.stackMode === false);
}
/* ---------------------------------------------------------------- *
 * 8c. EFFECT_REGISTRY dither entries + 3-stage render cache
 * ---------------------------------------------------------------- */
{
    const modes = ['hilbert', 'gilbert', 'morton', 'bayer', 'floyd', 'atkinson'];
    const reg = F.EFFECT_REGISTRY;
    let regOk = !!reg;
    for (let i = 0; regOk && i < modes.length; i++) {
        const e = reg[modes[i]];
        regOk = !!e && e.category === 'Dither' && e.stage === 2 && typeof e.apply === 'function';
    }
    check('EFFECT_REGISTRY: all 6 dither entries (category Dither, stage 2)', regOk);

    const base = {
        width: 32, height: 24,
        math: { seed: 5, tiles: 2, generator: { type: 'fbm', tiles: 2, octaves: 4, gain: 0.5 } },
        color: { palette: { kind: 'builtin', name: 'noir' } },
        effects: { stackMode: false, seed: 5, items: [
            { id: 'bayer', mix: 1, params: { ratio: 8, queue: 8, strength: 0.5 } }
        ] }
    };

    /* First render computes both cached stages */
    const a = F.renderRecipe(base);
    check('renderRecipe first render misses both stages',
        a.cacheHit.math === false && a.cacheHit.color === false);

    /* Identical recipe: both stages hit, identical bytes */
    const b = F.renderRecipe(base);
    let sameBytes = b.cacheHit.math === true && b.cacheHit.color === true &&
        b.rgba.length === a.rgba.length;
    for (let p = 0; sameBytes && p < a.rgba.length; p++) sameBytes = a.rgba[p] === b.rgba[p];
    check('renderRecipe repeat render hits both stages, same output', sameBytes);

    /* Effects-only change: Stages 1+2 skipped, cached output never mutated */
    const snapshot = new Uint8ClampedArray(a.rgba);
    const fxChanged = JSON.parse(JSON.stringify(base));
    fxChanged.effects.items = [
        { id: 'bayer', mix: 1, params: { ratio: 16, queue: 16, strength: 0.9 } }
    ];
    const d = F.renderRecipe(fxChanged);
    let cacheOk = d.cacheHit.math === true && d.cacheHit.color === true &&
        snapshot.length === a.rgba.length;
    for (let p = 0; cacheOk && p < snapshot.length; p++) cacheOk = snapshot[p] === a.rgba[p];
    check('renderRecipe effects change skips both stages, cache unmutated', cacheOk);

    /* Cache cannot corrupt deterministic output: rerun of the base recipe
       after the effects-only render still matches the original snapshot */
    const e2 = F.renderRecipe(base);
    let stable = e2.cacheHit.math === true && e2.cacheHit.color === true &&
        e2.rgba.length === snapshot.length;
    for (let p = 0; stable && p < snapshot.length; p++) stable = snapshot[p] === e2.rgba[p];
    check('renderRecipe cached pipeline output stays deterministic', stable);

    /* Color change: Stage 1 (math) skipped, Stage 2 recomputed */
    const colorChanged = JSON.parse(JSON.stringify(base));
    colorChanged.color.palette = { kind: 'builtin', name: 'gameboy' };
    const c = F.renderRecipe(colorChanged);
    check('renderRecipe color change skips Stage 1 only',
        c.cacheHit.math === true && c.cacheHit.color === false);
}
/* ---------------------------------------------------------------- *
 * FX helpers + Batch 1 effects (T1.2a-2)
 * ---------------------------------------------------------------- */
{
    /* makeRng: deterministic stream in [0,1) */
    const rngA = F.makeRng(12345);
    const rngB = F.makeRng(12345);
    let rngOk = true;
    for (let k = 0; k < 32 && rngOk; k++) {
        const a = rngA(), b = rngB();
        if (a !== b || !(a >= 0 && a < 1)) rngOk = false;
    }
    check('makeRng is deterministic and in [0,1)', rngOk);

    /* noise2D: deterministic, output in [0,1] */
    check('noise2D is deterministic',
        F.noise2D(1.25, 2.75, 99) === F.noise2D(1.25, 2.75, 99));
    let noiseRange = true;
    for (let k = 0; k < 64 && noiseRange; k++) {
        const v = F.noise2D(k * 0.37, (k % 7) * 1.13, 7);
        if (!(v >= 0 && v <= 1)) noiseRange = false;
    }
    check('noise2D stays within [0,1]', noiseRange);

    /* sampleBilinear: exact pixel, midpoint blend, clamped edges */
    const bil = new Uint8ClampedArray([
        10, 0, 0, 255, 20, 0, 0, 255,
        30, 0, 0, 255, 40, 0, 0, 255
    ]);
    const at0 = F.sampleBilinear(bil, 2, 2, 0, 0);
    check('sampleBilinear hits an exact pixel', at0[0] === 10 && at0[3] === 255);
    const mid = F.sampleBilinear(bil, 2, 2, 0.5, 0);
    check('sampleBilinear blends between neighbors', mid[0] === 15);
    const clampd = F.sampleBilinear(bil, 2, 2, -5, -5);
    check('sampleBilinear clamps out-of-range coordinates', clampd[0] === 10);

    /* fastBoxBlurRGBA: uniform image unchanged, radius 0 no-op */
    const uni = new Uint8ClampedArray(4 * 16);
    for (let p = 0; p < 16; p++) {
        uni[p * 4] = 100; uni[p * 4 + 1] = 100;
        uni[p * 4 + 2] = 100; uni[p * 4 + 3] = 255;
    }
    const uniCopy = new Uint8ClampedArray(uni);
    F.fastBoxBlurRGBA(uni, 4, 4, 2);
    let uniOk = true;
    for (let p = 0; p < uni.length; p++) if (uni[p] !== uniCopy[p]) uniOk = false;
    check('fastBoxBlurRGBA leaves a uniform image unchanged', uniOk);

    const spike = new Uint8ClampedArray([0, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 255]);
    F.fastBoxBlurRGBA(spike, 3, 1, 1);
    check('fastBoxBlurRGBA spreads a single bright pixel (r=1)',
        Math.abs(spike[0] - 127.5) <= 1 && Math.abs(spike[4] - 85) <= 1 &&
        Math.abs(spike[8] - 127.5) <= 1 && spike[3] === 255 && spike[7] === 255);

    /* Batch 1 FX registry entries */
    const fxIds = ['refrakt_glass', 'halftoner', 'photocopy'];
    let regOk = true;
    for (let k = 0; k < fxIds.length; k++) {
        const e = F.EFFECT_REGISTRY[fxIds[k]];
        if (!e || typeof e.apply !== 'function') regOk = false;
    }
    check('Batch 1 FX are registered with an apply()', regOk);

    /* Batch 1 FX on 64x64 and 50x37: valid output, alpha kept, changes applied */
    function fxInput(w, h) {
        const a = new Uint8ClampedArray(4 * w * h);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const p = (y * w + x) * 4;
                a[p] = (x * 4) % 256;
                a[p + 1] = (y * 6) % 256;
                a[p + 2] = ((x + y) * 3) % 256;
                a[p + 3] = 255;
            }
        }
        return a;
    }
    const sizes = [[64, 64], [50, 37]];
    let fxOk = true, fxMsg = '';
    for (let s = 0; s < sizes.length && fxOk; s++) {
        const w = sizes[s][0], h = sizes[s][1];
        for (let k = 0; k < fxIds.length; k++) {
            const inp = fxInput(w, h);
            const out = new Uint8ClampedArray(inp);
            const effects = { items: [{ id: fxIds[k], mix: 1, params: {} }], seed: 4242 };
            F.applyActiveEffects(out, w, h, effects, {
                srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 4242
            });
            if (out.length !== 4 * w * h) { fxOk = false; fxMsg = fxIds[k] + ' length'; break; }
            let changed = 0, alphaOk = true;
            for (let p = 0; p < out.length; p += 4) {
                if (out[p] !== inp[p] || out[p + 1] !== inp[p + 1] || out[p + 2] !== inp[p + 2]) changed++;
                if (out[p + 3] !== 255) alphaOk = false;
            }
            if (changed === 0) { fxOk = false; fxMsg = fxIds[k] + ' @' + w + 'x' + h + ' changed nothing'; break; }
            if (!alphaOk) { fxOk = false; fxMsg = fxIds[k] + ' lost alpha'; break; }
        }
    }
    check('Batch 1 FX produce valid output on 64x64 and 50x37', fxOk, fxMsg);

    /* Batch 2 FX registry entries: exist with expected stages */
    const fxIds2 = [
        ['smudged_gloomy', 3],
        ['angelic_grunge', 3],
        ['engrave_hatch', 2]
    ];
    let reg2Ok = true;
    for (let k = 0; k < fxIds2.length; k++) {
        const e = F.EFFECT_REGISTRY[fxIds2[k][0]];
        if (!e || typeof e.apply !== 'function' || e.stage !== fxIds2[k][1]) reg2Ok = false;
    }
    check('Batch 2 FX are registered with expected stages', reg2Ok);

    /* Batch 2 FX on 64x64 and 50x37: valid output, alpha kept, changes applied */
    let fx2Ok = true, fx2Msg = '';
    for (let s = 0; s < sizes.length && fx2Ok; s++) {
        const w = sizes[s][0], h = sizes[s][1];
        for (let k = 0; k < fxIds2.length; k++) {
            const id = fxIds2[k][0];
            const inp = fxInput(w, h);
            const out = new Uint8ClampedArray(inp);
            const effects = { items: [{ id: id, mix: 1, params: {} }], seed: 909 };
            F.applyActiveEffects(out, w, h, effects, {
                srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 909
            });
            if (out.length !== 4 * w * h) { fx2Ok = false; fx2Msg = id + ' length'; break; }
            let changed = 0, alphaOk = true;
            for (let p = 0; p < out.length; p += 4) {
                if (out[p] !== inp[p] || out[p + 1] !== inp[p + 1] || out[p + 2] !== inp[p + 2]) changed++;
                if (out[p + 3] !== 255) alphaOk = false;
            }
            if (changed === 0) { fx2Ok = false; fx2Msg = id + ' @' + w + 'x' + h + ' changed nothing'; break; }
            if (!alphaOk) { fx2Ok = false; fx2Msg = id + ' lost alpha'; break; }
        }
    }
    check('Batch 2 FX produce valid output on 64x64 and 50x37', fx2Ok, fx2Msg);

    /* Batch 3 FX registry entries: exist with expected stages */
    const fxIds3 = [
        ['stencil_offset', 2],
        ['ink_smudge', 3],
        ['off_register', 3],
        ['risograph_grain', 3]
    ];
    let reg3Ok = true;
    for (let k = 0; k < fxIds3.length; k++) {
        const e = F.EFFECT_REGISTRY[fxIds3[k][0]];
        if (!e || typeof e.apply !== 'function' || e.stage !== fxIds3[k][1]) reg3Ok = false;
    }
    check('Batch 3 FX are registered with expected stages', reg3Ok);

    /* Batch 3 FX on 64x64 and 50x37: valid output, alpha kept, changes applied */
    let fx3Ok = true, fx3Msg = '';
    for (let s = 0; s < sizes.length && fx3Ok; s++) {
        const w = sizes[s][0], h = sizes[s][1];
        for (let k = 0; k < fxIds3.length; k++) {
            const id = fxIds3[k][0];
            const inp = fxInput(w, h);
            const out = new Uint8ClampedArray(inp);
            const effects = { items: [{ id: id, mix: 1, params: {} }], seed: 1313 };
            F.applyActiveEffects(out, w, h, effects, {
                srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 1313
            });
            if (out.length !== 4 * w * h) { fx3Ok = false; fx3Msg = id + ' length'; break; }
            let changed = 0, alphaOk = true;
            for (let p = 0; p < out.length; p += 4) {
                if (out[p] !== inp[p] || out[p + 1] !== inp[p + 1] || out[p + 2] !== inp[p + 2]) changed++;
                if (out[p + 3] !== 255) alphaOk = false;
            }
            if (changed === 0) { fx3Ok = false; fx3Msg = id + ' @' + w + 'x' + h + ' changed nothing'; break; }
            if (!alphaOk) { fx3Ok = false; fx3Msg = id + ' lost alpha'; break; }
        }
    }
    check('Batch 3 FX produce valid output on 64x64 and 50x37', fx3Ok, fx3Msg);

    /* Batch 4a FX registry entries: exist at stage 1 */
    const fxIds4 = ['glass_mass', 'iridescent_chrome', 'chromatic_aberration', 'liquid_glitch'];
    let reg4Ok = true;
    for (let k = 0; k < fxIds4.length; k++) {
        const e = F.EFFECT_REGISTRY[fxIds4[k]];
        if (!e || typeof e.apply !== 'function' || e.stage !== 1) reg4Ok = false;
    }
    check('Batch 4a FX are registered at stage 1', reg4Ok);

    /* Batch 4a FX on 64x64 and 50x37: valid output, alpha kept, changes applied */
    let fx4Ok = true, fx4Msg = '';
    for (let s = 0; s < sizes.length && fx4Ok; s++) {
        const w = sizes[s][0], h = sizes[s][1];
        for (let k = 0; k < fxIds4.length; k++) {
            const id = fxIds4[k];
            const inp = fxInput(w, h);
            const out = new Uint8ClampedArray(inp);
            const effects = { items: [{ id: id, mix: 1, params: {} }], seed: 5150 };
            F.applyActiveEffects(out, w, h, effects, {
                srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 5150
            });
            if (out.length !== 4 * w * h) { fx4Ok = false; fx4Msg = id + ' length'; break; }
            let changed = 0, alphaOk = true;
            for (let p = 0; p < out.length; p += 4) {
                if (out[p] !== inp[p] || out[p + 1] !== inp[p + 1] || out[p + 2] !== inp[p + 2]) changed++;
                if (out[p + 3] !== 255) alphaOk = false;
            }
            if (changed === 0) { fx4Ok = false; fx4Msg = id + ' @' + w + 'x' + h + ' changed nothing'; break; }
            if (!alphaOk) { fx4Ok = false; fx4Msg = id + ' lost alpha'; break; }
        }
    }
    check('Batch 4a FX produce valid output on 64x64 and 50x37', fx4Ok, fx4Msg);

    /* Batch 4b FX registry entries: exist at stage 3 */
    const fxIds4b = ['lcd_static', 'glow_fx', 'film_burn'];
    let reg4bOk = true;
    for (let k = 0; k < fxIds4b.length; k++) {
        const e = F.EFFECT_REGISTRY[fxIds4b[k]];
        if (!e || typeof e.apply !== 'function' || e.stage !== 3) reg4bOk = false;
    }
    check('Batch 4b FX are registered at stage 3', reg4bOk);

    /* Batch 4b FX on 64x64 and 50x37: valid output, alpha kept, changes applied */
    let fx4bOk = true, fx4bMsg = '';
    for (let s = 0; s < sizes.length && fx4bOk; s++) {
        const w = sizes[s][0], h = sizes[s][1];
        for (let k = 0; k < fxIds4b.length; k++) {
            const id = fxIds4b[k];
            const inp = fxInput(w, h);
            const out = new Uint8ClampedArray(inp);
            const effects = { items: [{ id: id, mix: 1, params: {} }], seed: 2024 };
            F.applyActiveEffects(out, w, h, effects, {
                srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 2024
            });
            if (out.length !== 4 * w * h) { fx4bOk = false; fx4bMsg = id + ' length'; break; }
            let changed = 0, alphaOk = true;
            for (let p = 0; p < out.length; p += 4) {
                if (out[p] !== inp[p] || out[p + 1] !== inp[p + 1] || out[p + 2] !== inp[p + 2]) changed++;
                if (out[p + 3] !== 255) alphaOk = false;
            }
            if (changed === 0) { fx4bOk = false; fx4bMsg = id + ' @' + w + 'x' + h + ' changed nothing'; break; }
            if (!alphaOk) { fx4bOk = false; fx4bMsg = id + ' lost alpha'; break; }
        }
    }
    check('Batch 4b FX produce valid output on 64x64 and 50x37', fx4bOk, fx4bMsg);

    /* Stage sorting: out-of-order items give the same result as stage order */
    const sw = 64, sh = 64;
    const seedIn = fxInput(sw, sh);
    const sortedOut = new Uint8ClampedArray(seedIn);
    F.applyActiveEffects(sortedOut, sw, sh, {
        items: [
            { id: 'refrakt_glass', mix: 1, params: {} },
            { id: 'halftoner', mix: 1, params: {} },
            { id: 'photocopy', mix: 1, params: {} }
        ],
        seed: 777
    }, { srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 777 });
    const shuffledOut = new Uint8ClampedArray(seedIn);
    F.applyActiveEffects(shuffledOut, sw, sh, {
        items: [
            { id: 'photocopy', mix: 1, params: {} },
            { id: 'halftoner', mix: 1, params: {} },
            { id: 'refrakt_glass', mix: 1, params: {} }
        ],
        seed: 777
    }, { srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 777 });
    let sortOk = sortedOut.length === shuffledOut.length;
    for (let p = 0; sortOk && p < sortedOut.length; p++) sortOk = sortedOut[p] === shuffledOut[p];
    check('applyActiveEffects sorts items by stage (stable result)', sortOk);

    /* mix blending: 0 leaves input untouched, 0.5 lands midway to full effect */
    const mixIn = fxInput(sw, sh);
    const mix0 = new Uint8ClampedArray(mixIn);
    F.applyActiveEffects(mix0, sw, sh, {
        items: [{ id: 'photocopy', mix: 0, params: {} }], seed: 31337
    }, { srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 31337 });
    let mix0Ok = true;
    for (let p = 0; p < mixIn.length; p++) if (mixIn[p] !== mix0[p]) mix0Ok = false;
    check('mix 0 leaves the image unchanged', mix0Ok);

    const mixFull = new Uint8ClampedArray(mixIn);
    F.applyActiveEffects(mixFull, sw, sh, {
        items: [{ id: 'photocopy', mix: 1, params: {} }], seed: 31337
    }, { srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 31337 });
    const mixHalf = new Uint8ClampedArray(mixIn);
    F.applyActiveEffects(mixHalf, sw, sh, {
        items: [{ id: 'photocopy', mix: 0.5, params: {} }], seed: 31337
    }, { srcOk: null, palette: null, oklabOut: null, linearOut: null, seed: 31337 });
    let mixMidOk = true;
    for (let p = 0; p < mixIn.length && mixMidOk; p += 4) {
        for (let c = 0; c < 3; c++) {
            const target = (mixIn[p + c] + mixFull[p + c]) / 2;
            if (Math.abs(mixHalf[p + c] - target) > 1) mixMidOk = false;
        }
    }
    check('mix 0.5 blends halfway between input and full effect', mixMidOk);
}
/* ---------------------------------------------------------------- *
 * 9. Public API surface
 * ---------------------------------------------------------------- */
{
    const required = [
        'VERSION', 'clamp01', 'clamp', 'lerp', 'wrap',
        'mulberry32', 'hash2i',
        'srgbToLinear', 'linearToSrgb', 'linearRgbToOklab', 'oklabToLinearRgb', 'oklabDistSq',
        'hexToRgb01', 'rgb01ToHex',
        'paletteNames', 'getPalette', 'parseHexPalette', 'extractPaletteOklab', 'samplePaletteRamp',
        'hslToRgb01', 'harmonyPalette',
        'periodicNoise2D', 'fbm', 'domainWarpHeight',
        'gilbert2d', 'hilbert2d', 'hilbertD2xy', 'morton2d',
        'riemerWeights', 'ditherOklab',
        'generateFbm', 'generateDomainWarp', 'generateVoronoi', 'generateMarble',
        'generateBricks', 'generateReaction', 'customImageSource', 'generateSource',
        'generateWaves', 'generateCaustics', 'generatePaper', 'generateFoil',
        'generateMandelbrot', 'generateJulia', 'fractalSeedOffsets',
        'RD_PRESETS', 'RD_DEFAULTS', 'resolvePalette',
        'EFFECT_ORDER', 'applyEffects', 'EFFECT_REGISTRY',
        'makeRng', 'noise2D', 'sampleBilinear', 'fastBoxBlurRGBA', 'applyActiveEffects',
        'heightToNormal', 'heightToRoughness', 'heightToAO', 'buildPbrSet',
        'renderRecipe', 'randomizeRecipe', 'migrateRecipe', 'DEFAULT_RECIPE'
    ];
    const missing = required.filter((k) => typeof F[k] === 'undefined');
    check('public API surface complete', missing.length === 0, 'missing: ' + missing.join(','));

    const palNames = F.paletteNames();
    const needPalettes = ['noir', 'gameboy', 'risograph', 'thermal', 'cyber_acid',
        'indigo_paper', 'terracotta', 'phosphor'];
    const palMissing = needPalettes.filter((p) => palNames.indexOf(p) < 0);
    check('all 8 built-in palettes present', palMissing.length === 0,
        'missing: ' + palMissing.join(','));

    check('RD defaults verbatim',
        F.RD_DEFAULTS.D_A === 1.0 && F.RD_DEFAULTS.D_B === 0.5 &&
        F.RD_DEFAULTS.f === 0.055 && F.RD_DEFAULTS.k === 0.062 && F.RD_DEFAULTS.dt === 1.0);
    check('RD presets verbatim',
        F.RD_PRESETS.coral.f === 0.0545 && F.RD_PRESETS.coral.k === 0.062 &&
        F.RD_PRESETS.mitosis.f === 0.0367 && F.RD_PRESETS.mitosis.k === 0.0649 &&
        F.RD_PRESETS.spots.f === 0.03 && F.RD_PRESETS.spots.k === 0.062 &&
        F.RD_PRESETS.maze.f === 0.029 && F.RD_PRESETS.maze.k === 0.057 &&
        F.RD_PRESETS.worms.f === 0.078 && F.RD_PRESETS.worms.k === 0.061);

    /* engine purity: no DOM usage in the source file */
    const fs = require('fs');
    const src = fs.readFileSync(__dirname + '/engine.js', 'utf8');
    const banned = ['document.', 'window.', 'canvas.getContext', 'Math.random'];
    const hits = banned.filter((b) => src.indexOf(b) >= 0);
    check('engine.js free of DOM/Math.random', hits.length === 0, 'hits: ' + hits.join(','));
}
/* (Summary block lives at the end of test_c2.js — chunk order.) */
/* ---------------------------------------------------------------- *
 * 12. Escape-time fractals: Mandelbrot + Julia generators
 *     The seed deterministically pans/zooms the view (fractalSeedOffsets,
 *     mulberry32 only), so tests assert same-seed bit-identity and
 *     different-seed divergence instead of seed irrelevance.
 * ---------------------------------------------------------------- */
(function fractalTests() {
    const W = 64, H = 64;

    function genOver(gen, seed) {
        return F.generateSource({
            width: W, height: H, seed: seed || 1, tiles: 3, generator: gen
        });
    }

    function identical(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    function zeroFraction(h) {
        let z = 0;
        for (let i = 0; i < h.length; i++) {
            if (h[i] === 0) z++;
        }
        return z / h.length;
    }

    check('exports: generateMandelbrot', typeof F.generateMandelbrot === 'function');
    check('exports: generateJulia', typeof F.generateJulia === 'function');
    check('exports: fractalSeedOffsets', typeof F.fractalSeedOffsets === 'function');

    /* --- fractalSeedOffsets: deterministic + salt independence --- */
    const o1 = F.fractalSeedOffsets(7, 0x51ED5EED);
    const o2 = F.fractalSeedOffsets(7, 0x51ED5EED);
    check('fractalSeedOffsets: same seed identical',
        o1.r1 === o2.r1 && o1.r2 === o2.r2 && o1.r3 === o2.r3);
    const o3 = F.fractalSeedOffsets(8, 0x51ED5EED);
    check('fractalSeedOffsets: different seed differs',
        o1.r1 !== o3.r1 || o1.r2 !== o3.r2 || o1.r3 !== o3.r3);
    const o4 = F.fractalSeedOffsets(7, 0x9E3779B9);
    check('fractalSeedOffsets: salt changes the stream',
        o1.r1 !== o4.r1 || o1.r2 !== o4.r2 || o1.r3 !== o4.r3);
    check('fractalSeedOffsets: values in [0,1)',
        o1.r1 >= 0 && o1.r1 < 1 && o1.r2 >= 0 && o1.r2 < 1 && o1.r3 >= 0 && o1.r3 < 1);

    /* --- Mandelbrot geometry --- */
    const mbParams = { type: 'mandelbrot', zoom: 1.75, centerX: -0.75, centerY: 0, iterations: 128 };
    const mb = genOver(mbParams, 1);
    check('mandelbrot: height length', mb.height.length === W * H);
    const stM = heightStats(mb.height);
    check('mandelbrot: no NaN/Infinity', stM.bad === 0, 'bad=' + stM.bad);
    check('mandelbrot: in [0,1]', stM.min >= 0 && stM.max <= 1,
        'min=' + stM.min + ' max=' + stM.max);
    /* normalizeHeight guarantees min === 0, so the meaningful interior proxy
       is the fraction of exactly-zero pixels (empirically ~12% here). */
    const zfM = zeroFraction(mb.height);
    check('mandelbrot: interior fraction > 1% (non-vacuous)',
        zfM > 0.01, 'zero fraction=' + zfM.toFixed(4));
    check('mandelbrot: exterior bands present', stM.max > 0, 'max=' + stM.max);

    /* determinism: identical params + identical seed -> identical buffer */
    const mb2 = genOver(mbParams, 1);
    check('mandelbrot: deterministic (same seed)', identical(mb.height, mb2.height));

    /* seed pans/zooms the view -> a different seed yields a different picture */
    const mbS2 = genOver(mbParams, 2);
    check('mandelbrot: different seed differs', !identical(mb.height, mbS2.height));

    /* zoom changes the window -> different output */
    const mbZoom = genOver({ type: 'mandelbrot', zoom: 0.6, centerX: -0.75, centerY: 0, iterations: 128 }, 1);
    check('mandelbrot: zoom changes output', !identical(mb.height, mbZoom.height));

    /* center pan changes the window -> different output */
    const mbPan = genOver({ type: 'mandelbrot', zoom: 1.75, centerX: 0.3, centerY: 0.4, iterations: 128 }, 1);
    check('mandelbrot: center changes output', !identical(mb.height, mbPan.height));

    /* iteration cap changes the escape detail -> different output */
    const mbIt = genOver({ type: 'mandelbrot', zoom: 1.75, centerX: -0.75, centerY: 0, iterations: 48 }, 1);
    check('mandelbrot: iterations change output', !identical(mb.height, mbIt.height));

    /* --- Julia geometry --- */
    const jz = genOver({ type: 'julia', cRe: 0, cIm: 0, zoom: 1.6, iterations: 128 }, 1);
    check('julia: height length', jz.height.length === W * H);
    const stJ = heightStats(jz.height);
    check('julia: no NaN/Infinity', stJ.bad === 0, 'bad=' + stJ.bad);
    check('julia: in [0,1]', stJ.min >= 0 && stJ.max <= 1,
        'min=' + stJ.min + ' max=' + stJ.max);
    /* c = 0, seed perturbs |dc| <= ~0.21 per component, staying inside the
       main cardioid (connected set): the interior (zero-height) pixels form
       a substantial fraction of the buffer. */
    const zfJ = zeroFraction(jz.height);
    check('julia c=0: interior fraction > 1% (non-vacuous)',
        zfJ > 0.01, 'zero fraction=' + zfJ.toFixed(4));
    check('julia c=0: exterior escapes', stJ.max > 0, 'max=' + stJ.max);

    /* determinism: same seed -> identical buffer */
    const jz2 = genOver({ type: 'julia', cRe: 0, cIm: 0, zoom: 1.6, iterations: 128 }, 1);
    check('julia: deterministic (same seed)', identical(jz.height, jz2.height));

    /* different seed perturbs c -> a different Julia set */
    const jz3 = genOver({ type: 'julia', cRe: 0, cIm: 0, zoom: 1.6, iterations: 128 }, 2);
    check('julia: different seed differs', !identical(jz.height, jz3.height));

    /* classic spiral c produces a different set */
    const jsp = genOver({ type: 'julia', cRe: -0.7, cIm: 0.27, zoom: 1.6, iterations: 128 }, 1);
    check('julia: c parameter changes output', !identical(jz.height, jsp.height));

    /* --- end-to-end through renderRecipe --- */
    const recipe = {
        seed: 42, width: 96, height: 96, tiles: 3,
        generator: { type: 'mandelbrot', zoom: 1.75, centerX: -0.75, centerY: 0, iterations: 128 },
        palette: { kind: 'builtin', name: 'thermal' },
        dither: { mode: 'gilbert', ratio: 16, queue: 16, strength: 0.5 },
        effects: {
            emboss: { on: false, value: 0.5 },
            gamma: { on: false, value: 1 },
            contrast: { on: false, value: 1 },
            saturation: { on: false, value: 1 },
            posterize: { on: false, value: 8 }
        }
    };
    let res = null;
    try {
        res = F.renderRecipe(recipe);
    } catch (err) {
        check('renderRecipe mandelbrot', false, String(err));
    }
    if (res) {
        check('renderRecipe mandelbrot: numeric dims',
            typeof res.width === 'number' && res.width === 96 && res.height === 96,
            'got ' + res.width + 'x' + res.height);
        check('renderRecipe mandelbrot: rgba length',
            res.rgba.length === 96 * 96 * 4);
        /* rows vary (Mandelbrot is symmetric top/bottom, so compare
           row 0 against the middle row which crosses the set) */
        const stride = res.width * 4;
        const mid = Math.floor(96 / 2) * stride;
        const row0 = res.rgba.slice(0, stride).join(',');
        const rowMid = res.rgba.slice(mid, mid + stride).join(',');
        check('renderRecipe mandelbrot: rows vary', row0 !== rowMid);
    }

    const juliaRecipe = JSON.parse(JSON.stringify(recipe));
    juliaRecipe.generator = { type: 'julia', cRe: -0.7, cIm: 0.27, zoom: 1.6, iterations: 128 };
    let resJ = null;
    try {
        resJ = F.renderRecipe(juliaRecipe);
    } catch (err) {
        check('renderRecipe julia', false, String(err));
    }
    if (resJ) {
        check('renderRecipe julia: numeric dims',
            typeof resJ.width === 'number' && resJ.width === 96 && resJ.height === 96,
            'got ' + resJ.width + 'x' + resJ.height);
        check('renderRecipe julia: rgba length',
            resJ.rgba.length === 96 * 96 * 4);
    }
})();
/* ---------------------------------------------------------------- *
 * 13. Organic generators (waves/caustics/paper/foil), marble grain,
 *     formula-level seam periodicity, waves end-to-end render
 * ---------------------------------------------------------------- */
(function organicTests() {
    function genOver(gen, seed, w, h) {
        return F.generateSource({
            width: w, height: h, seed: seed || 1, tiles: 3, generator: gen
        });
    }

    function arraysEqual(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    /* --- Sanity: finite, in-range, real variance (mirrors section 4) --- */
    const ORGANIC_CASES = [
        ['waves', { type: 'waves', waves: 9, angle: 0, warp: 1.1, sharp: 0.6 }],
        ['caustics', { type: 'caustics', rays: 9, wobble: 0.9, sharp: 6 }],
        ['paper', { type: 'paper', grain: 0.5, scratches: 0.55, blotch: 0.6 }],
        ['foil', { type: 'foil', jitter: 0.85, crease: 0.7, wrinkle: 0.5, facet: 0.6 }]
    ];

    for (const size of [[64, 64], [50, 37]]) {
        for (const gc of ORGANIC_CASES) {
            const label = gc[0] + ' ' + size[0] + 'x' + size[1];
            const out = genOver(gc[1], 12345, size[0], size[1]);
            check(label + ': height length', out.height.length === size[0] * size[1]);
            const st = heightStats(out.height);
            check(label + ': no NaN/Infinity', st.bad === 0, 'bad=' + st.bad);
            check(label + ': in [0,1]', st.min >= 0 && st.max <= 1,
                'min=' + st.min + ' max=' + st.max);
            check(label + ': variance > 0.05', st.variance > 0.05,
                'var=' + st.variance.toFixed(4));
        }
    }

    /* --- Determinism: same seed bit-identical, different seed differs --- */
    for (const gc of ORGANIC_CASES) {
        const a = genOver(gc[1], 7, 64, 64).height;
        const b = genOver(gc[1], 7, 64, 64).height;
        const c = genOver(gc[1], 8, 64, 64).height;
        check(gc[0] + ': same seed bit-identical', arraysEqual(a, b));
        check(gc[0] + ': different seed differs', !arraysEqual(a, c));
    }

    /* --- Marble grain: default (absent) === explicit 0; > 0 changes output --- */
    const marbleBase = { type: 'marble', tiles: 3, frequency: 5, warp: 1.2, angle: 30, octaves: 4, gain: 0.5 };
    const mDefault = genOver(marbleBase, 5, 64, 64).height;
    const mZero = genOver(Object.assign({}, marbleBase, { grain: 0 }), 5, 64, 64).height;
    const mHi = genOver(Object.assign({}, marbleBase, { grain: 0.7 }), 5, 64, 64).height;
    check('marble: grain default equals grain:0', arraysEqual(mDefault, mZero));
    check('marble: grain:0.7 changes output', !arraysEqual(mDefault, mHi));

    /* --- Formula-level seam periodicity ---
       The organic generators build their bands from integer-lattice sine /
       cosine terms, so shifting u by one whole tile must reproduce the band
       exactly. The fbm modulation they use is checked directly. */
    const TWO_PI = 2 * Math.PI;
    let wSeam = 0, cSeam = 0, mSeam = 0, fSeam = 0;
    for (let i = 0; i < 50; i++) {
        const u = i * 0.037, v = i * 0.011;
        wSeam = Math.max(wSeam, Math.abs(
            Math.sin(TWO_PI * 9 * (u + 1)) - Math.sin(TWO_PI * 9 * u)));
        cSeam = Math.max(cSeam, Math.abs(
            Math.cos(3 * TWO_PI * (2 * (u + 1) + v)) - Math.cos(3 * TWO_PI * (2 * u + v))));
        mSeam = Math.max(mSeam, Math.abs(
            Math.sin(TWO_PI * (4 * (u + 1) + 3 * v)) - Math.sin(TWO_PI * (4 * u + 3 * v))));
        fSeam = Math.max(fSeam, Math.abs(
            F.fbm(u + 1, v, 7, 3, 4, 0.5) - F.fbm(u, v, 7, 3, 4, 0.5)));
    }
    check('seam eps: waves band < 1e-9', wSeam < 1e-9, 'eps=' + wSeam);
    check('seam eps: caustics band < 1e-9', cSeam < 1e-9, 'eps=' + cSeam);
    check('seam eps: marble band < 1e-9', mSeam < 1e-9, 'eps=' + mSeam);
    check('seam eps: fbm wrap < 1e-9', fSeam < 1e-9, 'eps=' + fSeam);

    /* --- End-to-end: waves generator through the full renderRecipe pipeline --- */
    const recipe = {
        seed: 99, width: 96, height: 96, tiles: 3,
        generator: { type: 'waves', waves: 9, angle: 0, warp: 1.1, sharp: 0.6, octaves: 4, gain: 0.5 },
        palette: { kind: 'builtin', name: 'thermal' },
        dither: { mode: 'gilbert', ratio: 16, queue: 16, strength: 0.5 },
        effects: {
            emboss: { on: false, value: 0.5 },
            gamma: { on: false, value: 1 },
            contrast: { on: false, value: 1 },
            saturation: { on: false, value: 1 },
            posterize: { on: false, value: 8 }
        }
    };
    let res = null;
    try {
        res = F.renderRecipe(recipe);
    } catch (err) {
        check('renderRecipe waves', false, String(err));
    }
    if (res) {
        check('renderRecipe waves: numeric dims',
            typeof res.width === 'number' && res.width === 96 && res.height === 96,
            'got ' + res.width + 'x' + res.height);
        check('renderRecipe waves: rgba length', res.rgba.length === 96 * 96 * 4);
        check('renderRecipe waves: heightField',
            res.heightField instanceof Float32Array && res.heightField.length === 96 * 96);
        check('renderRecipe waves: oklab + linear fields',
            res.oklab instanceof Float32Array && res.linear instanceof Float32Array &&
            res.oklab.length === 96 * 96 * 3 && res.linear.length === 96 * 96 * 3);
        const stride = res.width * 4;
        const mid = Math.floor(96 / 2) * stride;
        const row0 = res.rgba.slice(0, stride).join(',');
        const rowMid = res.rgba.slice(mid, mid + stride).join(',');
        check('renderRecipe waves: rows vary', row0 !== rowMid);
        let allOpaque = true;
        for (let p = 3; p < res.rgba.length; p += 4) {
            if (res.rgba[p] !== 255) { allOpaque = false; break; }
        }
        check('renderRecipe waves: all alpha 255', allOpaque);
        const st = heightStats(res.heightField);
        check('renderRecipe waves: heightField in [0,1]',
            st.min >= 0 && st.max <= 1 && st.bad === 0,
            'min=' + st.min + ' max=' + st.max + ' bad=' + st.bad);
        check('renderRecipe waves: heightField variance > 0.05',
            st.variance > 0.05, 'var=' + st.variance.toFixed(4));

        const same = JSON.parse(JSON.stringify(recipe));
        const resSame = F.renderRecipe(same);
        check('renderRecipe waves: same seed identical', arraysEqual(res.rgba, resSame.rgba));
        const other = JSON.parse(JSON.stringify(recipe));
        other.seed = 100;
        const resOther = F.renderRecipe(other);
        check('renderRecipe waves: different seed differs',
            !arraysEqual(res.rgba, resOther.rgba));
    }

    /* --- Harmony palettes: HSL math + seeded harmony generation --- */
    check('hslToRgb01: red primary', arraysEqual(F.hslToRgb01(0, 1, 0.5), [1, 0, 0]));
    check('hslToRgb01: green primary', arraysEqual(F.hslToRgb01(1 / 3, 1, 0.5), [0, 1, 0]));
    check('hslToRgb01: blue primary', arraysEqual(F.hslToRgb01(2 / 3, 1, 0.5), [0, 0, 1]));
    check('hslToRgb01: zero saturation is gray',
        arraysEqual(F.hslToRgb01(0.5, 0, 0.25), [0.25, 0.25, 0.25]));
    check('hslToRgb01: hue +2 wraps', arraysEqual(F.hslToRgb01(2, 1, 0.5), F.hslToRgb01(0, 1, 0.5)));
    check('hslToRgb01: hue -0.25 wraps',
        arraysEqual(F.hslToRgb01(-0.25, 1, 0.5), F.hslToRgb01(0.75, 1, 0.5)));
    check('hslToRgb01: s/l clamp to white', arraysEqual(F.hslToRgb01(0.1, 2, 3), [1, 1, 1]));

    check('harmonyPalette: same seed identical',
        arraysEqual(F.harmonyPalette('analogous', 42, 5), F.harmonyPalette('analogous', 42, 5)));
    check('harmonyPalette: different seed differs',
        !arraysEqual(F.harmonyPalette('analogous', 42, 5), F.harmonyPalette('analogous', 43, 5)));
    check('harmonyPalette: lowercase #rrggbb format',
        F.harmonyPalette('analogous', 42, 5).every((x) => /^#[0-9a-f]{6}$/.test(x)));
    check('harmonyPalette: count 100 clamps to 16',
        F.harmonyPalette('triadic', 7, 100).length === 16);
    check('harmonyPalette: count 0 clamps to 2',
        F.harmonyPalette('triadic', 7, 0).length === 2);
    check('harmonyPalette: unknown kind falls back to analogous',
        arraysEqual(F.harmonyPalette('weird', 9, 6), F.harmonyPalette('analogous', 9, 6)));

    let kindsOk = true;
    for (const kind of ['monochrome', 'analogous', 'complementary', 'triadic', 'tetradic']) {
        const pal = F.harmonyPalette(kind, 1234, 4);
        if (pal.length !== 4 || !pal.every((x) => /^#[0-9a-f]{6}$/.test(x))) kindsOk = false;
    }
    check('harmonyPalette: all 5 kinds yield valid hex ramps', kindsOk);

    let rampOk = true;
    let prevL = -1;
    for (const hex of F.harmonyPalette('monochrome', 3, 10)) {
        const rgb = F.hexToRgb01(hex);
        const L = F.linearRgbToOklab(F.srgbToLinear(rgb[0]),
            F.srgbToLinear(rgb[1]), F.srgbToLinear(rgb[2]))[0];
        if (!(L > prevL)) rampOk = false;
        prevL = L;
    }
    check('harmonyPalette: monochrome Oklab-L strictly increasing', rampOk);

    const roundTrip = F.harmonyPalette('tetradic', 5, 6);
    check('parseHexPalette round-trips harmony hexes',
        arraysEqual(F.parseHexPalette(roundTrip.join(',')).map((e) => e.hex), roundTrip));

    /* --- T2.1a-3: all 6 harmony schemes, IQ Cosine API, pipeline integration --- */
    let schemesOk = true;
    for (const kind of ['monochromatic', 'analogous', 'complementary',
            'split-complementary', 'triadic', 'tetradic']) {
        const pal = F.harmonyPalette(kind, 77, 5);
        if (pal.length !== 5 || !pal.every((x) => /^#[0-9a-f]{6}$/.test(x))) schemesOk = false;
    }
    check('harmonyPalette: all 6 schemes yield valid hex ramps', schemesOk);
    check('harmonyPalette: alias monochrome === monochromatic',
        arraysEqual(F.harmonyPalette('monochrome', 11, 6), F.harmonyPalette('monochromatic', 11, 6)));
    check('harmonyPalette: alias comp === complementary',
        arraysEqual(F.harmonyPalette('comp', 11, 6), F.harmonyPalette('complementary', 11, 6)));
    check('harmonyPalette: alias split === split-complementary',
        arraysEqual(F.harmonyPalette('split', 11, 6), F.harmonyPalette('split-complementary', 11, 6)));

    check('IQ_COSINE_PRESETS has >= 6 presets', F.IQ_COSINE_PRESETS.length >= 6);

    let phaseWrapOk = true;
    let phaseWrapMax = 0;
    for (let cycles = 1; cycles <= 3; cycles++) {
        const a0 = F.evalIqCosine(0.37, F.IQ_COSINE_PRESETS[0], 0, cycles);
        const a1 = F.evalIqCosine(0.37, F.IQ_COSINE_PRESETS[0], 1, cycles);
        for (let k = 0; k < 3; k++) phaseWrapMax = Math.max(phaseWrapMax, Math.abs(a0[k] - a1[k]));
    }
    phaseWrapOk = phaseWrapMax <= 1e-12;
    check('evalIqCosine: phase 0 == phase 1 for cycles 1..3 within 1e-12',
        phaseWrapOk, 'max diff ' + phaseWrapMax);

    const cyc3 = F.iqCosinePalette(F.IQ_COSINE_PRESETS[0], 0, 3, 12);
    let chromatic = false;
    for (const hex of cyc3) {
        const rgb = F.hexToRgb01(hex);
        const mx = Math.max(rgb[0], rgb[1], rgb[2]);
        const mn = Math.min(rgb[0], rgb[1], rgb[2]);
        if (mx - mn > 0.05) chromatic = true;
    }
    check('iqCosinePalette: Rainbow cycles=3 stays chromatic (not grayscale)', chromatic);

    const rp1 = F.randomIqCosineParams(2024);
    const rp2 = F.randomIqCosineParams(2024);
    const rp3 = F.randomIqCosineParams(2025);
    check('randomIqCosineParams: deterministic for same seed',
        JSON.stringify(rp1) === JSON.stringify(rp2));
    check('randomIqCosineParams: different seeds differ',
        JSON.stringify(rp1) !== JSON.stringify(rp3));
    check('randomIqCosineParams: a/b/c/d are 3-element in-range arrays',
        ['a', 'b', 'c', 'd'].every((k) =>
            Array.isArray(rp1[k]) && rp1[k].length === 3 &&
            rp1[k].every((v) => typeof v === 'number' && v >= 0 && v <= 16)));

    const mig1 = F.migrateRecipe({ color: { mode: 'cosine', cosine: { preset: 'ocean' } } });
    check('migrateRecipe: ocean preset fills d=[0.5,0.6,0.7]',
        arraysEqual(mig1.color.cosine.d, [0.5, 0.6, 0.7]));
    check('migrateRecipe: cycleSpeed defaults to 0.25', mig1.color.cycleSpeed === 0.25);
    check('migrateRecipe: cycleSpeed clamps to [0,1]',
        F.migrateRecipe({ color: { cycleSpeed: 5 } }).color.cycleSpeed === 1 &&
        F.migrateRecipe({ color: { cycleSpeed: -2 } }).color.cycleSpeed === 0);

    const baseRecipe = {
        width: 64, height: 64,
        math: { seed: 99, tiles: 2, generator: { type: 'fbm', octaves: 3, gain: 0.5 } },
        effects: { stackMode: false, seed: 99, items: [] }
    };
    const cosRecipe = Object.assign({}, baseRecipe, {
        color: {
            mode: 'cosine',
            cosine: { preset: 'rainbow', a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5],
                c: [1, 1, 1], d: [0, 0.33, 0.67], cycles: 1 },
            phase: 0.25, cycleSpeed: 0.25
        }
    });
    const cr1 = F.renderRecipe(cosRecipe);
    const cr2 = F.renderRecipe(Object.assign({}, cosRecipe, {
        color: Object.assign({}, cosRecipe.color, { phase: 0.75 })
    }));
    check('renderRecipe cosine: phase update hits math cache, misses color',
        cr2.cacheHit.math === true && cr2.cacheHit.color === false);
    let bytesDiffer = false;
    for (let i = 0; i < cr1.rgba.length; i++) {
        if (cr1.rgba[i] !== cr2.rgba[i]) { bytesDiffer = true; break; }
    }
    check('renderRecipe cosine: phase update changes output RGBA', bytesDiffer);

    const stopsRecipe = Object.assign({}, baseRecipe, {
        color: { palette: { kind: 'builtin', name: 'noir' }, mode: 'stops' }
    });
    const customRecipe = Object.assign({}, baseRecipe, {
        color: { palette: { kind: 'custom', hexes: ['#ff0000', '#00ff00', '#0000ff'] }, mode: 'stops' }
    });
    let stopsOk = true;
    let stopsDiffer = false;
    try {
        const sr1 = F.renderRecipe(stopsRecipe);
        const sr2 = F.renderRecipe(customRecipe);
        if (sr1.rgba.length !== 64 * 64 * 4 || sr2.rgba.length !== 64 * 64 * 4) stopsOk = false;
        if (sr1.palette.length === 0 || sr2.palette.length !== 3) stopsOk = false;
        for (let i = 0; i < sr1.rgba.length; i++) {
            if (sr1.rgba[i] !== sr2.rgba[i]) { stopsDiffer = true; break; }
        }
    } catch (e) { stopsOk = false; }
    check('renderRecipe stops: builtin + custom palettes render', stopsOk);
    check('renderRecipe stops: builtin vs custom palettes differ', stopsDiffer);
})();

/* ---------------------------------------------------------------- *
 * T2.2a-2 — Loop engine wiring: registry, migration, seam, cache keys
 * ---------------------------------------------------------------- */
(function () {
    /* 1. LOOP_REGISTRY Batch 1 entries */
    check('LOOP_REGISTRY: Batch 1 exposes julia_loop, mandelbrot_loop, droste_spiral',
        !!F.LOOP_REGISTRY &&
        !!F.LOOP_REGISTRY.julia_loop &&
        !!F.LOOP_REGISTRY.mandelbrot_loop &&
        !!F.LOOP_REGISTRY.droste_spiral &&
        typeof F.generateLoop === 'function');

    /* 2. migrateRecipe: mode + loop defaults / wrapping / clamping */
    const migL = F.migrateRecipe({ math: { mode: 'loop' } });
    check('migrateRecipe: math.mode defaults to static unless loop',
        F.migrateRecipe({}).math.mode === 'static' &&
        F.migrateRecipe({ math: { mode: 'bogus' } }).math.mode === 'static' &&
        migL.math.mode === 'loop');
    check('migrateRecipe: loop defaults (julia_loop, t=0, speed=0.25, loopRes=256, params={})',
        migL.math.loop.type === 'julia_loop' && migL.math.loop.t === 0 &&
        migL.math.loop.speed === 0.25 && migL.math.loop.loopRes === 256 &&
        Object.keys(migL.math.loop.params).length === 0);
    check('migrateRecipe: invalid loop type falls back to julia_loop',
        F.migrateRecipe({ math: { mode: 'loop', loop: { type: 'nope' } } }).math.loop.type === 'julia_loop');
    check('migrateRecipe: loop.t wraps into [0,1)',
        F.migrateRecipe({ math: { mode: 'loop', loop: { t: 1.25 } } }).math.loop.t === 0.25 &&
        F.migrateRecipe({ math: { mode: 'loop', loop: { t: -0.25 } } }).math.loop.t === 0.75 &&
        F.migrateRecipe({ math: { mode: 'loop', loop: { t: NaN } } }).math.loop.t === 0);
    check('migrateRecipe: loop speed clamps to [0.01, 2], non-finite -> 0.25',
        F.migrateRecipe({ math: { mode: 'loop', loop: { speed: 5 } } }).math.loop.speed === 2 &&
        F.migrateRecipe({ math: { mode: 'loop', loop: { speed: -3 } } }).math.loop.speed === 0.01 &&
        F.migrateRecipe({ math: { mode: 'loop', loop: { speed: 'x' } } }).math.loop.speed === 0.25);
    check('migrateRecipe: loopRes rounds and clamps to [64, 1024]',
        F.migrateRecipe({ math: { mode: 'loop', loop: { loopRes: 4000 } } }).math.loop.loopRes === 1024 &&
        F.migrateRecipe({ math: { mode: 'loop', loop: { loopRes: 10 } } }).math.loop.loopRes === 64 &&
        F.migrateRecipe({ math: { mode: 'loop', loop: { loopRes: 300.7 } } }).math.loop.loopRes === 301);
    const paramsSrc = { zoom: 1.5 };
    const migP = F.migrateRecipe({ math: { mode: 'loop', loop: { params: paramsSrc } } });
    paramsSrc.zoom = 9;
    check('migrateRecipe: loop params shallow-cloned (source mutation ignored)',
        migP.math.loop.params.zoom === 1.5 && migP.math.loop.params !== paramsSrc);

    /* 3. Endpoint closure: frame(0) == frame(1), t->1- approaches t=0 */
    function loopFrame(type, t) {
        return F.generateSource({
            width: 64, height: 64, seed: 7, mode: 'loop', loop: { type: type, t: t }
        }).height;
    }
    function maxFrameDiff(a, b) {
        let m = 0;
        for (let i = 0; i < a.length; i++) {
            const d = Math.abs(a[i] - b[i]);
            if (d > m) m = d;
        }
        return m;
    }
    const seamTypes = ['julia_loop', 'mandelbrot_loop', 'droste_spiral',
        'burning_ship_loop', 'newton_loop', 'multibrot_loop',
        'hyperbolic_kaleido', 'moire_plasma', 'inversion_loop'];
    for (let si = 0; si < seamTypes.length; si++) {
        const type = seamTypes[si];
        const f0 = loopFrame(type, 0);
        const f1 = loopFrame(type, 1);
        const fNear = loopFrame(type, 0.99999999);
        check('loop seam [' + type + ']: frame(0) === frame(1)',
            maxFrameDiff(f0, f1) < 1e-9);
        let meanD = 0;
        for (let di = 0; di < f0.length; di++) meanD += Math.abs(f0[di] - fNear[di]);
        meanD /= f0.length;
        const seamOk = type === 'mandelbrot_loop'
            ? (meanD < 1e-4 && maxFrameDiff(f0, fNear) < 2e-2)
            : (maxFrameDiff(f0, fNear) < 1e-3);
        check('loop seam [' + type + ']: frame(0.99999999) close to frame(0)',
            seamOk);
    }

    /* 3b. Batch-2: registry keys/labels, non-constant frames, tricorn mode */
    check('LOOP_REGISTRY: batch-2 keys present',
        !!F.LOOP_REGISTRY.burning_ship_loop && !!F.LOOP_REGISTRY.newton_loop &&
        !!F.LOOP_REGISTRY.multibrot_loop);
    check('LOOP_REGISTRY: batch-2 labels',
        F.LOOP_REGISTRY.burning_ship_loop.label === 'Burning Ship Zoom' &&
        F.LOOP_REGISTRY.newton_loop.label === 'Newton Roots' &&
        F.LOOP_REGISTRY.multibrot_loop.label === 'Multibrot & Tricorn');
    const nonConstTypes = ['burning_ship_loop', 'newton_loop', 'multibrot_loop'];
    for (let ni = 0; ni < nonConstTypes.length; ni++) {
        const fr = loopFrame(nonConstTypes[ni], 0.3);
        let lo = fr[0], hi = fr[0];
        for (let i = 1; i < fr.length; i++) {
            if (fr[i] < lo) lo = fr[i];
            if (fr[i] > hi) hi = fr[i];
        }
        check('loop height non-constant [' + nonConstTypes[ni] + ']', hi > lo);
    }
    const tri0 = F.generateLoop({ width: 64, height: 64, seed: 7, type: 'multibrot_loop', t: 0.25, params: { tricorn: 0 } });
    const tri1 = F.generateLoop({ width: 64, height: 64, seed: 7, type: 'multibrot_loop', t: 0.25, params: { tricorn: 1 } });
    check('multibrot_loop: tricorn=1 differs from tricorn=0',
        maxFrameDiff(tri0.height, tri1.height) > 1e-3);

    /* 3c. Batch-3: registry keys/labels, non-constant frames, emitter count */
    check('LOOP_REGISTRY: batch-3 keys present',
        !!F.LOOP_REGISTRY.hyperbolic_kaleido && !!F.LOOP_REGISTRY.moire_plasma &&
        !!F.LOOP_REGISTRY.inversion_loop);
    check('LOOP_REGISTRY: batch-3 labels',
        F.LOOP_REGISTRY.hyperbolic_kaleido.label === 'Hyperbolic Kaleidoscope' &&
        F.LOOP_REGISTRY.moire_plasma.label === 'Moiré Plasma' &&
        F.LOOP_REGISTRY.inversion_loop.label === 'Circle Inversion');
    const nonConstTypes3 = ['hyperbolic_kaleido', 'moire_plasma', 'inversion_loop'];
    for (let ni = 0; ni < nonConstTypes3.length; ni++) {
        const fr = loopFrame(nonConstTypes3[ni], 0.3);
        let lo = fr[0], hi = fr[0];
        for (let i = 1; i < fr.length; i++) {
            if (fr[i] < lo) lo = fr[i];
            if (fr[i] > hi) hi = fr[i];
        }
        check('loop height non-constant [' + nonConstTypes3[ni] + ']', hi > lo);
    }
    const em3 = F.generateLoop({ width: 64, height: 64, seed: 7, type: 'moire_plasma', t: 0.3, params: { emitters: 3 } });
    const em5 = F.generateLoop({ width: 64, height: 64, seed: 7, type: 'moire_plasma', t: 0.3, params: { emitters: 5 } });
    check('moire_plasma: emitters=3 differs from emitters=5',
        maxFrameDiff(em3.height, em5.height) > 1e-3);

    /* 4. renderRecipe mathKey caching with mode:'loop' */
    const loopRecipe = {
        width: 64, height: 64,
        math: {
            seed: 99, tiles: 1,
            generator: { type: 'fbm', octaves: 3, gain: 0.5 },
            mode: 'loop',
            loop: { type: 'julia_loop', t: 0, speed: 0.25, loopRes: 64, params: {} }
        },
        color: { palette: { kind: 'builtin', name: 'noir' }, mode: 'stops' },
        effects: { stackMode: false, seed: 99, items: [] }
    };
    const lr1 = F.renderRecipe(loopRecipe);
    check('renderRecipe loop: mode=loop produces 64x64 RGBA + heightField',
        lr1.rgba.length === 64 * 64 * 4 && lr1.heightField.length === 64 * 64);
    check('renderRecipe loop: identical recipe hits math cache',
        F.renderRecipe(loopRecipe).cacheHit.math === true);
    const lrPhase = F.renderRecipe(Object.assign({}, loopRecipe, {
        color: Object.assign({}, loopRecipe.color, { phase: 0.5 })
    }));
    check('renderRecipe loop: color phase change -> math:true, color:false',
        lrPhase.cacheHit.math === true && lrPhase.cacheHit.color === false);
    const lrT = F.renderRecipe(Object.assign({}, loopRecipe, {
        math: Object.assign({}, loopRecipe.math, {
            loop: Object.assign({}, loopRecipe.math.loop, { t: 0.5 })
        })
    }));
    check('renderRecipe loop: loop.t change -> math:false',
        lrT.cacheHit.math === false);
})();

/* ---------------------------------------------------------------- *
 * Summary
 * ---------------------------------------------------------------- */
console.log('');
console.log('FractDith engine tests: ' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
    process.exit(1);
}
console.log('ALL TESTS PASSED');
process.exit(0);
