    /* ==================================================================== *
     * 9. customImage source, generator dispatch, palette resolution
     * ==================================================================== */

    /* User-uploaded RGBA bytes -> linear RGB + luma height. hasColor flag. */
    function customImageSource(rgba, width, height) {
        const n = width * height;
        const linearRgb = new Float32Array(3 * n);
        const h = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            const i4 = p * 4, i3 = p * 3;
            const r = srgbToLinear(rgba[i4] / 255);
            const g = srgbToLinear(rgba[i4 + 1] / 255);
            const b = srgbToLinear(rgba[i4 + 2] / 255);
            linearRgb[i3] = r;
            linearRgb[i3 + 1] = g;
            linearRgb[i3 + 2] = b;
            h[p] = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
        }
        return { linearRgb: linearRgb, height: h, hasColor: true };
    }

    /* Dispatch the recipe's generator. Returns { height } or
       { linearRgb, height, hasColor } for custom images. */
    function generateSource(recipe) {
        if (recipe.mode === 'loop') {
            const lp = recipe.loop || {};
            return generateLoop({
                width: recipe.width,
                height: recipe.height,
                seed: recipe.seed,
                type: lp.type,
                t: lp.t,
                params: lp.params
            });
        }
        const g = recipe.generator || {};
        const params = {
            width: recipe.width,
            height: recipe.height,
            seed: recipe.seed >>> 0,
            tiles: recipe.tiles != null ? recipe.tiles : 3
        };
        Object.assign(params, g);
        switch (g.type) {
            case 'fbm': return generateFbm(params);
            case 'domainwarp': return generateDomainWarp(params);
            case 'voronoi': return generateVoronoi(params);
            case 'marble': return generateMarble(params);
            case 'bricks': return generateBricks(params);
            case 'reaction': return generateReaction(params);
            case 'waves': return generateWaves(params);
            case 'caustics': return generateCaustics(params);
            case 'paper': return generatePaper(params);
            case 'foil': return generateFoil(params);
            case 'mandelbrot': return generateMandelbrot(params);
            case 'julia': return generateJulia(params);
            case 'custom': {
                const img = g.imageData;
                if (!img) return generateFbm(params);
                return customImageSource(img.rgba, img.width, img.height);
            }
            default: return generateFbm(params);
        }
    }

    /* Palette spec -> palette entries.
       { kind:'builtin', name } or { kind:'custom', hexes:[...] | 'a b c' },
       or a color object { mode:'cosine', cosine, phase } that resolves the
       IQ cosine gradient into 12 stops via parseHexPalette. */
    function resolvePalette(spec) {
        if (!spec) return getPalette('noir');
        if (spec.mode === 'cosine') {
            const cos = spec.cosine || IQ_COSINE_PRESETS[0];
            const hexes = iqCosinePalette(cos, spec.phase, cos.cycles || 1, 12);
            return parseHexPalette(hexes.join(','));
        }
        const pal = spec.palette !== undefined ? spec.palette : spec;
        if (pal.kind === 'custom') {
            const hexes = Array.isArray(pal.hexes)
                ? pal.hexes
                : String(pal.hexes == null ? '' : pal.hexes).split(/[\s,]+/);
            return parseHexPalette(hexes.join(','));
        }
        return getPalette(pal.name);
    }

    /* ==================================================================== *
     * 10. Post-effects (applied to final RGBA bytes, canonical order)
     *     emboss -> gamma -> contrast -> saturation -> posterize
     * ==================================================================== */

    const EFFECT_ORDER = ['emboss', 'gamma', 'contrast', 'saturation', 'posterize'];

    function effectEmboss(rgba, width, height, heightBuf, value) {
        const SQRT2 = 1.4142135623730951;
        for (let y = 0; y < height; y++) {
            const ym = wrap(y - 1, height) * width;
            const y0 = y * width;
            const yp = wrap(y + 1, height) * width;
            for (let x = 0; x < width; x++) {
                const xm = wrap(x - 1, width);
                const xp = wrap(x + 1, width);
                const gx = heightBuf[y0 + xp] - heightBuf[y0 + xm];
                const gy = heightBuf[yp + x] - heightBuf[ym + x];
                const s = 1 + value * SQRT2 * (-(gx + gy));
                const i4 = (y0 + x) * 4;
                rgba[i4] *= s;
                rgba[i4 + 1] *= s;
                rgba[i4 + 2] *= s;
            }
        }
    }

    function effectGamma(rgba, n, value) {
        for (let p = 0; p < n; p++) {
            const i4 = p * 4;
            rgba[i4] = 255 * Math.pow(rgba[i4] / 255, value);
            rgba[i4 + 1] = 255 * Math.pow(rgba[i4 + 1] / 255, value);
            rgba[i4 + 2] = 255 * Math.pow(rgba[i4 + 2] / 255, value);
        }
    }

    function effectContrast(rgba, n, value) {
        for (let p = 0; p < n; p++) {
            const i4 = p * 4;
            rgba[i4] = ((rgba[i4] / 255 - 0.5) * value + 0.5) * 255;
            rgba[i4 + 1] = ((rgba[i4 + 1] / 255 - 0.5) * value + 0.5) * 255;
            rgba[i4 + 2] = ((rgba[i4 + 2] / 255 - 0.5) * value + 0.5) * 255;
        }
    }

    function effectSaturation(rgba, n, value) {
        for (let p = 0; p < n; p++) {
            const i4 = p * 4;
            const r = srgbToLinear(rgba[i4] / 255);
            const g = srgbToLinear(rgba[i4 + 1] / 255);
            const b = srgbToLinear(rgba[i4 + 2] / 255);
            const ok = linearRgbToOklab(r, g, b);
            const back = oklabToLinearRgb(ok[0], ok[1] * value, ok[2] * value);
            rgba[i4] = linearToSrgb(back[0]) * 255;
            rgba[i4 + 1] = linearToSrgb(back[1]) * 255;
            rgba[i4 + 2] = linearToSrgb(back[2]) * 255;
        }
    }

    function effectPosterize(rgba, n, value) {
        const levels = Math.max(2, Math.round(value));
        const step = 255 / (levels - 1);
        for (let p = 0; p < n; p++) {
            const i4 = p * 4;
            rgba[i4] = Math.round(rgba[i4] / step) * step;
            rgba[i4 + 1] = Math.round(rgba[i4 + 1] / step) * step;
            rgba[i4 + 2] = Math.round(rgba[i4 + 2] / step) * step;
        }
    }

    /* effects: { emboss:{on,value}, gamma:{...}, contrast:{...},
                 saturation:{...}, posterize:{...} } — mutated in place. */
    function applyEffects(rgba, width, height, heightBuf, effects) {
        if (!effects) return;
        const n = width * height;
        for (let i = 0; i < EFFECT_ORDER.length; i++) {
            const name = EFFECT_ORDER[i];
            const fx = effects[name];
            if (!fx || !fx.on) continue;
            if (name === 'emboss') effectEmboss(rgba, width, height, heightBuf, fx.value);
            else if (name === 'gamma') effectGamma(rgba, n, fx.value);
            else if (name === 'contrast') effectContrast(rgba, n, fx.value);
            else if (name === 'saturation') effectSaturation(rgba, n, fx.value);
            else if (name === 'posterize') effectPosterize(rgba, n, fx.value);
        }
    }

    /* ==================================================================== *
     * 11. Effect registry (addressable ops with metadata; dither stage 2)
     * ==================================================================== */

    /* Shared dither wrapper: one implementation behind all dither entries.
       Uses ctx.srcOk / ctx.palette when provided; otherwise converts rgba
       bytes to Oklab and defaults the palette to builtin 'noir'. When
       ctx.dirtyColor is set (stage-1 FX rewrote the buffer) the cached
       ctx.srcOk is stale and ignored — rgba is re-converted instead. Copies
       the result bytes into rgba in place and records ctx.oklabOut/ctx.linearOut.
       Pure CPU JS — no DOM/Canvas/WebGL. rng is reserved (ditherOklab is
       deterministic and does not consume it). */
    function applyDither(mode, rgba, width, height, rng, params, ctx) {
        const c = ctx || {};
        const n = width * height;
        let srcOk = c.dirtyColor ? undefined : c.srcOk;
        let palette = c.palette;
        if (!srcOk || !palette) {
            const ok = new Float32Array(3 * n);
            for (let p = 0; p < n; p++) {
                const i4 = p * 4;
                const lab = linearRgbToOklab(
                    srgbToLinear(rgba[i4] / 255),
                    srgbToLinear(rgba[i4 + 1] / 255),
                    srgbToLinear(rgba[i4 + 2] / 255));
                ok[p * 3] = lab[0];
                ok[p * 3 + 1] = lab[1];
                ok[p * 3 + 2] = lab[2];
            }
            if (!srcOk) srcOk = ok;
            if (!palette) palette = getPalette('noir');
        }
        const p0 = params || {};
        const cfg = {
            mix: p0.mix !== undefined ? p0.mix : 1,
            ratio: p0.ratio !== undefined ? p0.ratio : 16,
            queue: p0.queue !== undefined ? p0.queue : 16,
            strength: p0.strength !== undefined ? p0.strength : 0.5
        };
        const d = ditherOklab(srcOk, width, height, palette, mode, cfg);
        const len = Math.min(rgba.length, d.rgba.length);
        for (let i = 0; i < len; i++) rgba[i] = d.rgba[i];
        if (ctx) {
            ctx.oklabOut = d.oklabOut;
            ctx.linearOut = d.linearOut;
        }
    }

    function makeDitherEntry(mode, label) {
        return {
            label: label,
            category: 'Dither',
            stage: 2,
            defaults: { ratio: 16, queue: 16, strength: 0.5 },
            apply: function (rgba, width, height, rng, params, ctx) {
                applyDither(mode, rgba, width, height, rng, params, ctx);
            }
        };
    }

    /* ==================================================================== *
     * Shared FX helpers (pure CPU JS — no DOM/Canvas/WebGL)
     * ==================================================================== */

    /* makeRng — deterministic [0,1) generator wrapper around mulberry32 */
    function makeRng(seed) {
        return mulberry32(seed >>> 0);
    }

    /* noise2D — stateless value noise: hash2i lattice + bilinear smoothstep.
       Returns [0,1]; deterministic for identical (x, y, seed). */
    function noise2D(x, y, seed) {
        const xi = Math.floor(x), yi = Math.floor(y);
        const xf = x - xi, yf = y - yi;
        const u = xf * xf * (3 - 2 * xf);
        const v = yf * yf * (3 - 2 * yf);
        const INV = 1 / 4294967296;
        const a = hash2i(xi, yi, seed) * INV;
        const b = hash2i(xi + 1, yi, seed) * INV;
        const c = hash2i(xi, yi + 1, seed) * INV;
        const d = hash2i(xi + 1, yi + 1, seed) * INV;
        const top = a + (b - a) * u;
        const bot = c + (d - c) * u;
        return top + (bot - top) * v;
    }

    /* sampleBilinear — clamped RGBA bilinear lookup; returns [r,g,b,a] */
    function sampleBilinear(src, w, h, x, y) {
        if (w < 1 || h < 1) return [0, 0, 0, 0];
        let fx = x < 0 ? 0 : (x > w - 1 ? w - 1 : x);
        let fy = y < 0 ? 0 : (y > h - 1 ? h - 1 : y);
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const x1 = x0 + 1 < w ? x0 + 1 : x0;
        const y1 = y0 + 1 < h ? y0 + 1 : y0;
        const tx = fx - x0, ty = fy - y0;
        const out = [0, 0, 0, 0];
        for (let ch = 0; ch < 4; ch++) {
            const i00 = (y0 * w + x0) * 4 + ch;
            const i10 = (y0 * w + x1) * 4 + ch;
            const i01 = (y1 * w + x0) * 4 + ch;
            const i11 = (y1 * w + x1) * 4 + ch;
            const top = src[i00] + (src[i10] - src[i00]) * tx;
            const bot = src[i01] + (src[i11] - src[i01]) * tx;
            out[ch] = top + (bot - top) * ty;
        }
        return out;
    }

    /* fastBoxBlurRGBA — O(w*h) separable sliding-window box blur, in place.
       H pass accumulates into a scratch buffer, V pass writes back into buf.
       radius < 1 is a no-op; edge windows average only in-range pixels. */
    function fastBoxBlurRGBA(buf, w, h, radius) {
        const r = radius | 0;
        if (r < 1 || w < 1 || h < 1) return;
        const tmp = new Float32Array(w * h * 4);
        for (let y = 0; y < h; y++) {
            const base = y * w * 4;
            let s0 = 0, s1 = 0, s2 = 0, s3 = 0, count = 0;
            const hi0 = r < w - 1 ? r : w - 1;
            for (let x = 0; x <= hi0; x++) {
                const i = base + x * 4;
                s0 += buf[i]; s1 += buf[i + 1]; s2 += buf[i + 2]; s3 += buf[i + 3];
            }
            count = hi0 + 1;
            for (let x = 0; x < w; x++) {
                const o = base + x * 4;
                tmp[o] = s0 / count; tmp[o + 1] = s1 / count;
                tmp[o + 2] = s2 / count; tmp[o + 3] = s3 / count;
                if (x - r >= 0) {
                    const i = base + (x - r) * 4;
                    s0 -= buf[i]; s1 -= buf[i + 1]; s2 -= buf[i + 2]; s3 -= buf[i + 3];
                    count--;
                }
                if (x + r < w - 1) {
                    const i = base + (x + r + 1) * 4;
                    s0 += buf[i]; s1 += buf[i + 1]; s2 += buf[i + 2]; s3 += buf[i + 3];
                    count++;
                }
            }
        }
        for (let x = 0; x < w; x++) {
            let s0 = 0, s1 = 0, s2 = 0, s3 = 0, count = 0;
            const hi0 = r < h - 1 ? r : h - 1;
            for (let y = 0; y <= hi0; y++) {
                const i = (y * w + x) * 4;
                s0 += tmp[i]; s1 += tmp[i + 1]; s2 += tmp[i + 2]; s3 += tmp[i + 3];
            }
            count = hi0 + 1;
            for (let y = 0; y < h; y++) {
                const o = (y * w + x) * 4;
                buf[o] = s0 / count; buf[o + 1] = s1 / count;
                buf[o + 2] = s2 / count; buf[o + 3] = s3 / count;
                if (y - r >= 0) {
                    const i = ((y - r) * w + x) * 4;
                    s0 -= tmp[i]; s1 -= tmp[i + 1]; s2 -= tmp[i + 2]; s3 -= tmp[i + 3];
                    count--;
                }
                if (y + r < h - 1) {
                    const i = ((y + r + 1) * w + x) * 4;
                    s0 += tmp[i]; s1 += tmp[i + 1]; s2 += tmp[i + 2]; s3 += tmp[i + 3];
                    count++;
                }
            }
        }
    }

    const EFFECT_REGISTRY = {
        hilbert: makeDitherEntry('hilbert', 'Hilbert'),
        gilbert: makeDitherEntry('gilbert', 'Gilbert'),
        morton: makeDitherEntry('morton', 'Morton'),
        bayer: makeDitherEntry('bayer', 'Bayer'),
        floyd: makeDitherEntry('floyd', 'Floyd-Steinberg'),
        atkinson: makeDitherEntry('atkinson', 'Atkinson'),

        /* Batch 1 — stage 1..3 pure-math FX */
        refrakt_glass: {
            label: 'Refract Glass',
            category: 'Glass & Chrome',
            stage: 1,
            defaults: { freq: 12, amp: 8, angle: 0, wave: 0, sheen: 0.25 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const freq = p.freq !== undefined ? p.freq : 12;
                const amp = p.amp !== undefined ? p.amp : 8;
                const ang = (p.angle !== undefined ? p.angle : 0) * Math.PI / 180;
                const wave = p.wave !== undefined ? p.wave : 0;
                const sheen = p.sheen !== undefined ? p.sheen : 0.25;
                const dx = Math.cos(ang), dy = Math.sin(ang);
                const src = rgba.slice();
                const TAU = Math.PI * 2;
                const inv = 1 / Math.max(width, height, 1);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const u = (x * dx + y * dy) * inv;
                        const phase = TAU * freq * u;
                        let off = amp * Math.sin(phase);
                        if (wave > 0) off += wave * amp * (((u * freq) % 1) - 0.5) * 2;
                        const s = sampleBilinear(src, width, height, x + off * dx, y + off * dy);
                        const gloss = sheen * 255 * Math.pow(Math.max(0, Math.cos(phase)), 8);
                        rgba[i4] = s[0] + gloss;
                        rgba[i4 + 1] = s[1] + gloss;
                        rgba[i4 + 2] = s[2] + gloss;
                        rgba[i4 + 3] = s[3];
                    }
                }
            }
        },

        halftoner: {
            label: 'Halftoner',
            category: 'Halftone & Print',
            stage: 2,
            defaults: { scale: 6, angle: 35, mode: 0, contrast: 1.2 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const scale = p.scale !== undefined ? p.scale : 6;
                const rad = (p.angle !== undefined ? p.angle : 35) * Math.PI / 180;
                const mode = p.mode !== undefined ? p.mode : 0;
                const contrast = p.contrast !== undefined ? p.contrast : 1.2;
                const cell = Math.max(2, scale);
                const ca = Math.cos(rad), sa = Math.sin(rad);
                const TAU = Math.PI * 2;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const u = x * ca - y * sa;
                        const v = x * sa + y * ca;
                        let s;
                        if (mode === 1) s = Math.sin(TAU * (u + v) / (2 * cell));
                        else if (mode === 2) s = 0.75 * Math.sin(TAU * u / cell) + 0.25 * Math.sin(TAU * v / (2 * cell));
                        else s = Math.sin(TAU * u / cell) * Math.sin(TAU * v / cell);
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const ink = clamp01((0.5 - L) * contrast + 0.5);
                        const on = s > 1 - 2 * ink;
                        const k = on ? 0.15 : 1;
                        rgba[i4] *= k; rgba[i4 + 1] *= k; rgba[i4 + 2] *= k;
                    }
                }
            }
        },

        photocopy: {
            label: 'Photocopy',
            category: 'Photocopy & Grit',
            stage: 3,
            defaults: { contrast: 1.8, thresh: 0.52, grit: 0.25, streaks: 0.3 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const contrast = p.contrast !== undefined ? p.contrast : 1.8;
                const thresh = p.thresh !== undefined ? p.thresh : 0.52;
                const grit = p.grit !== undefined ? p.grit : 0.25;
                const streaks = p.streaks !== undefined ? p.streaks : 0.3;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                for (let y = 0; y < height; y++) {
                    const streak = streaks > 0 ? noise2D(y * 0.35, 7.13, seed) : 0.5;
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        let v = clamp01((L - 0.5) * contrast + 0.5);
                        if (grit > 0) v += (noise2D(x * 0.9, y * 0.9, seed + 1) - 0.5) * grit;
                        if (streaks > 0) v *= 1 - streaks * 0.5 * (1 - streak);
                        v = v < thresh ? 0.06 : 0.96;
                        rgba[i4] = v * 255;
                        rgba[i4 + 1] = v * 255;
                        rgba[i4 + 2] = v * 255;
                    }
                }
            }
        },

        /* Batch 2 — stage 2..3 pure-math FX */
        smudged_gloomy: {
            label: 'Smudged & Gloomy',
            category: 'Photocopy & Grit',
            stage: 3,
            defaults: { radius: 4, amount: 0.65, grit: 0.35 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const radius = p.radius !== undefined ? p.radius : 4;
                const amount = p.amount !== undefined ? p.amount : 0.65;
                const grit = p.grit !== undefined ? p.grit : 0.35;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                const blur = rgba.slice();
                fastBoxBlurRGBA(blur, width, height, Math.max(1, radius | 0));
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const mask = noise2D(x * 0.06, y * 0.06, seed + 11);
                        const w = amount * mask;
                        const dust = noise2D(x * 0.9, y * 0.9, seed + 7);
                        const grain = noise2D(x * 0.5, y * 0.5, seed + 3);
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const gloom = 0.82 + 0.1 * L;
                        for (let ch = 0; ch < 3; ch++) {
                            let v = rgba[i4 + ch] * (1 - w) + blur[i4 + ch] * w;
                            v *= gloom;
                            if (dust < grit * 0.5) v -= 70 * grit;
                            v += (grain - 0.5) * 30 * grit;
                            rgba[i4 + ch] = v;
                        }
                    }
                }
            }
        },

        angelic_grunge: {
            label: 'Angelic Grunge',
            category: 'Photocopy & Grit',
            stage: 3,
            defaults: { radius: 2, thresh: 0.14, spray: 0.35, invert: 0 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const radius = p.radius !== undefined ? p.radius : 2;
                const thresh = p.thresh !== undefined ? p.thresh : 0.14;
                const spray = p.spray !== undefined ? p.spray : 0.35;
                const invert = p.invert !== undefined ? p.invert : 0;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                const blur = rgba.slice();
                fastBoxBlurRGBA(blur, width, height, Math.max(1, radius | 0));
                const dir = invert ? 1 : -1;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const Lb = (0.2126 * blur[i4] + 0.7152 * blur[i4 + 1] + 0.0722 * blur[i4 + 2]) / 255;
                        const edge = Math.min(1, Math.abs(L - Lb) * 6);
                        const sprayN = noise2D(x * 0.8, y * 0.8, seed + 19);
                        if (sprayN > 1 - spray) {
                            const boost = 0.35 + 0.65 * (edge > thresh ? 1 : edge / thresh);
                            const t = dir > 0 ? 240 : 16;
                            for (let ch = 0; ch < 3; ch++) {
                                rgba[i4 + ch] += (t - rgba[i4 + ch]) * 0.5 * boost;
                            }
                        }
                    }
                }
            }
        },

        engrave_hatch: {
            label: 'Engrave Hatch',
            category: 'Halftone & Print',
            stage: 2,
            defaults: { scale: 5, angle: 30, contrast: 1.3 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const scale = Math.max(2, p.scale !== undefined ? p.scale : 5);
                const ang = (p.angle !== undefined ? p.angle : 30) * Math.PI / 180;
                const contrast = p.contrast !== undefined ? p.contrast : 1.3;
                const TAU = Math.PI * 2;
                const angs = [ang, ang + Math.PI / 3, ang + 2 * Math.PI / 3];
                const cs = [], sn = [];
                for (let a = 0; a < 3; a++) { cs.push(Math.cos(angs[a])); sn.push(Math.sin(angs[a])); }
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const ink = clamp01((0.5 - L) * contrast + 0.5);
                        let band = 0;
                        for (let a = 0; a < 3; a++) {
                            const u = (x * cs[a] + y * sn[a]) / scale;
                            band += Math.sin(TAU * u);
                        }
                        band /= 3;
                        const on = band > 1 - 2 * ink;
                        const k = on ? 1 - 0.6 * ink : 1;
                        rgba[i4] *= k; rgba[i4 + 1] *= k; rgba[i4 + 2] *= k;
                    }
                }
            }
        },

        /* Batch 3 — stage 2..3 pure-math FX */
        stencil_offset: {
            label: 'Stencil Offset',
            category: 'Halftone & Print',
            stage: 2,
            defaults: { cell: 6, size: 0.5, jitter: 0.25, invert: 0 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const cell = Math.max(2, (p.cell !== undefined ? p.cell : 6) | 0);
                const size = p.size !== undefined ? p.size : 0.5;
                const jitter = p.jitter !== undefined ? p.jitter : 0.25;
                const invert = p.invert !== undefined ? p.invert : 0;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
                        const fx = x / cell - cx - 0.5, fy = y / cell - cy - 0.5;
                        const d = Math.sqrt(fx * fx + fy * fy);
                        const porous = (noise2D(cx * 1.7, cy * 1.3, seed + 23) - 0.5) * jitter;
                        const r = clamp(0.15 + 1.1 * (1 - L) * size, 0.05, 0.85) + porous;
                        let v = d < r ? 28 : 230;
                        if (invert) v = 255 - v;
                        for (let ch = 0; ch < 3; ch++) {
                            rgba[i4 + ch] += (v - rgba[i4 + ch]) * 0.85;
                        }
                    }
                }
            }
        },

        ink_smudge: {
            label: 'Ink Smudge',
            category: 'Halftone & Print',
            stage: 3,
            defaults: { radius: 3, warp: 6, strength: 0.55 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const radius = Math.max(1, (p.radius !== undefined ? p.radius : 3) | 0);
                const warp = p.warp !== undefined ? p.warp : 6;
                const strength = p.strength !== undefined ? p.strength : 0.55;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                const blur = rgba.slice();
                fastBoxBlurRGBA(blur, width, height, radius);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const wx = (noise2D(x * 0.12, y * 0.12, seed + 5) - 0.5) * warp;
                        const wy = (noise2D(x * 0.12, y * 0.12, seed + 9) - 0.5) * warp;
                        const s = sampleBilinear(blur, width, height, x + wx, y + wy);
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const k = clamp01(strength * (0.35 + 0.65 * (1 - L)));
                        for (let ch = 0; ch < 3; ch++) {
                            rgba[i4 + ch] = lerp(rgba[i4 + ch], s[ch], k);
                        }
                    }
                }
            }
        },

        off_register: {
            label: 'Off Register',
            category: 'Halftone & Print',
            stage: 3,
            defaults: { shift: 3, amount: 0.6, tint: 0.5 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const shift = p.shift !== undefined ? p.shift : 3;
                const amount = p.amount !== undefined ? p.amount : 0.6;
                const tint = p.tint !== undefined ? p.tint : 0.5;
                const dx = shift, dy = shift * 0.66;
                const src = rgba.slice();
                const ar = clamp(120 + 135 * tint, 0, 255);
                const ag = clamp(70 - 40 * tint, 0, 255);
                const ab = clamp(150 + 70 * tint, 0, 255);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const s = sampleBilinear(src, width, height, x - dx, y - dy);
                        const Ls = (0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]) / 255;
                        const over = clamp01((0.6 - Ls) * 2) * amount;
                        for (let ch = 0; ch < 3; ch++) {
                            const a = ch === 0 ? ar : (ch === 1 ? ag : ab);
                            rgba[i4 + ch] = lerp(rgba[i4 + ch], Math.min(rgba[i4 + ch], a), over);
                        }
                    }
                }
            }
        },

        risograph_grain: {
            label: 'Risograph Grain',
            category: 'Halftone & Print',
            stage: 3,
            defaults: { amount: 0.4, scale: 0.9, spread: 0.5 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const amount = p.amount !== undefined ? p.amount : 0.4;
                const scale = p.scale !== undefined ? p.scale : 0.9;
                const spread = p.spread !== undefined ? p.spread : 0.5;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const tier = L < 0.33 ? 2 : (L < 0.66 ? 1 : 0);
                        const w = 0.35 + 0.65 * (tier / 2);
                        const g1 = rng() - 0.5;
                        const g2 = noise2D(x * scale, y * scale, seed + 31) - 0.5;
                        const g = g1 * (1 - spread) + g2 * 2 * spread;
                        const k = g * 255 * amount * w;
                        for (let ch = 0; ch < 3; ch++) {
                            rgba[i4 + ch] = clamp(rgba[i4 + ch] + k, 0, 255);
                        }
                    }
                }
            }
        },

        /* Batch 4a — stage 1 pure-math FX */
        glass_mass: {
            label: 'Glass Mass',
            category: 'Glass & Chrome',
            stage: 1,
            defaults: { freq: 0.08, amp: 5, sheen: 0.3 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const freq = p.freq !== undefined ? p.freq : 0.08;
                const amp = p.amp !== undefined ? p.amp : 5;
                const sheen = p.sheen !== undefined ? p.sheen : 0.3;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                const src = rgba.slice();
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const nx = noise2D(x * freq, y * freq, seed + 41) - 0.5;
                        const ny = noise2D(x * freq + 19.7, y * freq + 7.3, seed + 43) - 0.5;
                        const s = sampleBilinear(src, width, height, x + amp * nx * 2, y + amp * ny * 2);
                        const ix1 = (y * width + (x < width - 1 ? x + 1 : x)) * 4;
                        const ix0 = (y * width + (x > 0 ? x - 1 : x)) * 4;
                        const iy1 = ((y < height - 1 ? y + 1 : y) * width + x) * 4;
                        const iy0 = ((y > 0 ? y - 1 : y) * width + x) * 4;
                        const gx = (src[ix1] - src[ix0]) / 255;
                        const gy = (src[iy1] - src[iy0]) / 255;
                        const fres = clamp01(Math.sqrt(gx * gx + gy * gy) * 3);
                        const add = 190 * sheen * fres;
                        for (let ch = 0; ch < 3; ch++) {
                            rgba[i4 + ch] = clamp(s[ch] + add, 0, 255);
                        }
                    }
                }
            }
        },

        iridescent_chrome: {
            label: 'Iridescent Chrome',
            category: 'Glass & Chrome',
            stage: 1,
            defaults: { freq: 4, fold: 0.5, tint: 0.6 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const freq = p.freq !== undefined ? p.freq : 4;
                const fold = p.fold !== undefined ? p.fold : 0.5;
                const tint = p.tint !== undefined ? p.tint : 0.6;
                const TAU = Math.PI * 2;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                        const wave = Math.sin(TAU * L * freq);
                        const L2 = clamp01(L + fold * wave * 0.5);
                        const ph = L2 * 1.5;
                        const cr = clamp01(0.5 + 0.5 * Math.cos(TAU * ph));
                        const cg = clamp01(0.5 + 0.5 * Math.cos(TAU * (ph + 0.33)));
                        const cb = clamp01(0.5 + 0.5 * Math.cos(TAU * (ph + 0.67)));
                        const g = 0.2 + 0.8 * L2;
                        rgba[i4] = clamp(255 * g * lerp(1, cr, tint), 0, 255);
                        rgba[i4 + 1] = clamp(255 * g * lerp(1, cg, tint), 0, 255);
                        rgba[i4 + 2] = clamp(255 * g * lerp(1, cb, tint), 0, 255);
                    }
                }
            }
        },

        chromatic_aberration: {
            label: 'Chromatic Aberration',
            category: 'CRT, Glitch & Glow',
            stage: 1,
            defaults: { shift: 2, angle: 0, radial: 0.4 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const shift = p.shift !== undefined ? p.shift : 2;
                const ang = (p.angle !== undefined ? p.angle : 0) * Math.PI / 180;
                const radial = p.radial !== undefined ? p.radial : 0.4;
                const dx = Math.cos(ang) * shift, dy = Math.sin(ang) * shift;
                const src = rgba.slice();
                const hw = width / 2, hh = height / 2;
                const maxD = Math.sqrt(hw * hw + hh * hh) || 1;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const rx = x - hw, ry = y - hh;
                        const d = Math.sqrt(rx * rx + ry * ry) / maxD;
                        const k = 1 + radial * d * 2;
                        const r = sampleBilinear(src, width, height, x - dx * k, y - dy * k);
                        const b = sampleBilinear(src, width, height, x + dx * k, y + dy * k);
                        rgba[i4] = r[0];
                        rgba[i4 + 2] = b[2];
                    }
                }
            }
        },

        liquid_glitch: {
            label: 'Liquid Glitch',
            category: 'CRT, Glitch & Glow',
            stage: 1,
            defaults: { blocks: 8, maxShift: 12, prob: 0.35 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const blocks = Math.max(1, (p.blocks !== undefined ? p.blocks : 8) | 0);
                const maxShift = p.maxShift !== undefined ? p.maxShift : 12;
                const prob = p.prob !== undefined ? p.prob : 0.35;
                const src = rgba.slice();
                const shifts = new Float64Array(blocks);
                const forced = Math.floor(rng() * blocks) % blocks;
                for (let b = 0; b < blocks; b++) {
                    shifts[b] = (b === forced || rng() < prob) ? (rng() * 2 - 1) * maxShift : 0;
                }
                const bh = Math.max(1, Math.ceil(height / blocks));
                for (let y = 0; y < height; y++) {
                    const sh = shifts[Math.min(blocks - 1, Math.floor(y / bh))];
                    if (sh === 0) continue;
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const s = sampleBilinear(src, width, height, x - sh, y);
                        rgba[i4] = s[0];
                        rgba[i4 + 1] = s[1];
                        rgba[i4 + 2] = s[2];
                    }
                }
            }
        },

        /* Batch 4b — stage 3 pure-math FX */
        lcd_static: {
            label: 'LCD Static',
            category: 'CRT, Glitch & Glow',
            stage: 3,
            defaults: { grid: 3, scan: 0.3, jitter: 6 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const grid = Math.max(2, (p.grid !== undefined ? p.grid : 3) | 0);
                const scan = p.scan !== undefined ? p.scan : 0.3;
                const jitter = p.jitter !== undefined ? p.jitter : 6;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                const src = rgba.slice();
                for (let y = 0; y < height; y++) {
                    const rowJ = Math.round((noise2D(y * 0.4, 3.7, seed + 13) - 0.5) * jitter);
                    const rowK = (y % 2 === 0) ? (1 - scan) : 1;
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        const s = sampleBilinear(src, width, height, x - rowJ, y);
                        const sub = ((x % grid) + grid) % grid;
                        for (let ch = 0; ch < 3; ch++) {
                            const boost = sub === ch ? 1.25 : 0.75;
                            rgba[i4 + ch] = clamp(s[ch] * boost * rowK, 0, 255);
                        }
                    }
                }
            }
        },

        glow_fx: {
            label: 'Glow FX',
            category: 'CRT, Glitch & Glow',
            stage: 3,
            defaults: { thresh: 0.6, radius: 4, strength: 0.8 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const thresh = p.thresh !== undefined ? p.thresh : 0.6;
                const radius = Math.max(1, (p.radius !== undefined ? p.radius : 4) | 0);
                const strength = p.strength !== undefined ? p.strength : 0.8;
                const buf = new Uint8ClampedArray(rgba.length);
                const inv = 1 / Math.max(0.0001, 1 - thresh);
                for (let i4 = 0; i4 < rgba.length; i4 += 4) {
                    const L = (0.2126 * rgba[i4] + 0.7152 * rgba[i4 + 1] + 0.0722 * rgba[i4 + 2]) / 255;
                    const k = L > thresh ? (L - thresh) * inv : 0;
                    buf[i4] = rgba[i4] * k;
                    buf[i4 + 1] = rgba[i4 + 1] * k;
                    buf[i4 + 2] = rgba[i4 + 2] * k;
                    buf[i4 + 3] = 255;
                }
                fastBoxBlurRGBA(buf, width, height, radius);
                for (let i4 = 0; i4 < rgba.length; i4 += 4) {
                    rgba[i4] = clamp(rgba[i4] + buf[i4] * strength, 0, 255);
                    rgba[i4 + 1] = clamp(rgba[i4 + 1] + buf[i4 + 1] * strength, 0, 255);
                    rgba[i4 + 2] = clamp(rgba[i4 + 2] + buf[i4 + 2] * strength, 0, 255);
                }
            }
        },

        film_burn: {
            label: 'Film Burn',
            category: 'Photocopy & Grit',
            stage: 3,
            defaults: { leaks: 2, amount: 0.55, spread: 0.3, flicker: 0.5 },
            apply: function (rgba, width, height, rng, params, ctx) {
                const p = params || {};
                const leaks = Math.max(1, (p.leaks !== undefined ? p.leaks : 2) | 0);
                const amount = p.amount !== undefined ? p.amount : 0.55;
                const spread = p.spread !== undefined ? p.spread : 0.3;
                const flicker = p.flicker !== undefined ? p.flicker : 0.5;
                const seed = (ctx && ctx.seed !== undefined ? ctx.seed : 1337) | 0;
                const centers = [];
                for (let k = 0; k < leaks; k++) {
                    const side = rng() < 0.5;
                    const cx = side ? (rng() < 0.5 ? 0 : width - 1) : rng() * width;
                    const cy = side ? rng() * height : (rng() < 0.5 ? 0 : height - 1);
                    centers.push([cx, cy, 0.25 + rng() * spread]);
                }
                const maxD = Math.sqrt(width * width + height * height) || 1;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i4 = (y * width + x) * 4;
                        let heat = 0;
                        for (let k = 0; k < leaks; k++) {
                            const c = centers[k];
                            const d = Math.sqrt((x - c[0]) * (x - c[0]) + (y - c[1]) * (y - c[1])) / (c[2] * maxD + 1);
                            heat += Math.max(0, 1 - d);
                        }
                        heat = clamp01(heat);
                        if (heat <= 0) continue;
                        const flick = 0.5 + flicker * noise2D(x * 0.15, y * 0.15, seed + 53);
                        const e = heat * flick * amount;
                        rgba[i4] = clamp(rgba[i4] + 255 * e, 0, 255);
                        rgba[i4 + 1] = clamp(rgba[i4 + 1] + 120 * e, 0, 255);
                        rgba[i4 + 2] = clamp(rgba[i4 + 2] + 30 * e, 0, 255);
                    }
                }
            }
        }
    };

    /* ==================================================================== *
     * 12. Active effect pipeline
     * ==================================================================== */

    /* applyActiveEffects — runs effects.items through EFFECT_REGISTRY in
       stage order (stable within a stage). Each pass blends centrally against
       a pre-pass snapshot by its mix (0..1); stage-1 ops set ctx.dirtyColor
       so downstream dither re-converts rgba instead of trusting stale
       ctx.srcOk. Every op gets its own deterministic rng via makeRng.
       Pure CPU JS — no DOM/Canvas/WebGL. */
    function applyActiveEffects(rgba, w, h, effects, ctx) {
        const c = ctx || {};
        const items = (effects && effects.items) ? effects.items : [];
        if (items.length === 0) return;
        const baseSeed = (effects && effects.seed !== undefined ? effects.seed : 0) >>> 0;
        if (c.seed === undefined) c.seed = baseSeed;
        const order = [];
        for (let i = 0; i < items.length; i++) {
            if (EFFECT_REGISTRY[items[i].id]) order.push({ it: items[i], idx: i });
        }
        order.sort(function (a, b) {
            const sa = EFFECT_REGISTRY[a.it.id].stage;
            const sb = EFFECT_REGISTRY[b.it.id].stage;
            return sa !== sb ? sa - sb : a.idx - b.idx;
        });
        for (let k = 0; k < order.length; k++) {
            const it = order[k].it;
            const def = EFFECT_REGISTRY[it.id];
            const params = {};
            for (const key in def.defaults) params[key] = def.defaults[key];
            if (it.params) for (const key in it.params) params[key] = it.params[key];
            const mix = it.mix !== undefined ? clamp01(it.mix) : 1;
            if (mix <= 0) continue;
            const snap = rgba.slice();
            def.apply(rgba, w, h, makeRng((baseSeed + k * 0x9E3779B9) >>> 0), params, c);
            if (def.stage === 1) c.dirtyColor = true;
            if (mix < 1) {
                for (let i = 0; i < rgba.length; i++) {
                    rgba[i] = snap[i] + (rgba[i] - snap[i]) * mix;
                }
            }
        }
    }