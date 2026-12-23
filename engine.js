/*
 * FractDith HTML5 Studio — engine.js
 * Pure deterministic math core. Zero DOM, zero window, zero document, zero Canvas API.
 * Every matrix, constant, kernel and equation is implemented verbatim from FORMULAS.md
 * so the core ports 1-to-1 to Rust later.
 *
 * Buffer conventions (mirror Rust Vec<f32> / Vec<u8>):
 *   linearRgb : Float32Array, linear RGB, [r,g,b,...], 3 floats per pixel
 *   height    : Float32Array, normalized [0,1], 1 float per pixel
 *   RGBA out  : Uint8ClampedArray, sRGB bytes, 4 bytes per pixel
 *
 * Exposed as: const FractDith = (...})(); if (typeof module !== 'undefined') module.exports = FractDith;
 */
const FractDith = (() => {
    'use strict';

    /* ==================================================================== *
     * 0. Small utilities
     * ==================================================================== */

    function clamp01(c) {
        return c < 0 ? 0 : (c > 1 ? 1 : c);
    }

    function clamp(c, lo, hi) {
        return c < lo ? lo : (c > hi ? hi : c);
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    /* Toroidal wrap: wrap(i, n) = ((i % n) + n) % n  (verbatim) */
    function wrap(i, n) {
        return ((i % n) + n) % n;
    }

    /* ==================================================================== *
     * 1. Deterministic PRNG & stateless hash
     * ==================================================================== */

    /* mulberry32 — 32-bit stateful PRNG, returns [0,1) */
    function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    /* hash2i — stateless integer lattice hash -> uint32. Pure & deterministic. */
    function hash2i(x, y, seed) {
        let h = (seed | 0) ^ 0x9E3779B9;
        h = Math.imul(h ^ (x | 0), 0x85EBCA6B);
        h = Math.imul(h ^ (y | 0), 0xC2B2AE3D);
        h ^= h >>> 15;
        h = Math.imul(h, 0x27D4EB2D);
        h ^= h >>> 13;
        h = Math.imul(h, 0x85EBCA6B);
        h ^= h >>> 16;
        return h >>> 0;
    }

    /* ==================================================================== *
     * 2. sRGB <-> Linear RGB & Oklab  (VERBATIM FROM FORMULAS.md §1)
     * ==================================================================== */

    /* IEC 61966-2-1 sRGB -> Linear RGB (channel in [0,1]) */
    function srgbToLinear(c) {
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    /* Linear RGB -> sRGB (channel clamped to [0,1] first, verbatim) */
    function linearToSrgb(c) {
        c = Math.max(0, Math.min(1, c));
        return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    }

    /* Björn Ottosson linear_srgb_to_oklab — full decimal precision, verbatim */
    function linearRgbToOklab(r, g, b) {
        const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
        const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
        const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
        const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
        const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
        const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
        const b_ = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
        return [L, a, b_];
    }

    /* Björn Ottosson oklab_to_linear_srgb — full decimal precision, verbatim */
    function oklabToLinearRgb(L, a, b_) {
        const l_ = L + 0.3963377774 * a + 0.2158037573 * b_;
        const m_ = L - 0.1055613458 * a - 0.0638541728 * b_;
        const s_ = L - 0.0894841775 * a - 1.2914855480 * b_;
        const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
        const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
        const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
        const b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
        return [r, g, b];
    }

    /* Squared Euclidean distance in Oklab (perceptual nearest-color metric) */
    function oklabDistSq(L1, a1, b1, L2, a2, b2) {
        const dL = L1 - L2, da = a1 - a2, db = b1 - b2;
        return dL * dL + da * da + db * db;
    }

    /* ==================================================================== *
     * 3. Palette system
     * ==================================================================== */

    function hexToRgb01(hex) {
        const h = String(hex).replace('#', '');
        return [
            parseInt(h.slice(0, 2), 16) / 255,
            parseInt(h.slice(2, 4), 16) / 255,
            parseInt(h.slice(4, 6), 16) / 255
        ];
    }

    function rgb01ToHex(r, g, b) {
        const to2 = (v) => {
            const n = Math.round(clamp01(v) * 255);
            return (n < 16 ? '0' : '') + n.toString(16);
        };
        return '#' + to2(r) + to2(g) + to2(b);
    }

    /* One palette entry: hex + preconverted Oklab + preconverted Linear RGB */
    function buildPaletteEntry(hex) {
        const srgb = hexToRgb01(hex);
        const linear = [srgbToLinear(srgb[0]), srgbToLinear(srgb[1]), srgbToLinear(srgb[2])];
        const oklab = linearRgbToOklab(linear[0], linear[1], linear[2]);
        return { hex: hex.toLowerCase(), oklab: oklab, linear: linear };
    }

    /* 8 built-in palettes (hex source-of-truth; Oklab + Linear precomputed below) */
    const PALETTE_HEX = {
        noir: ['#0d0d12', '#23252e', '#454a58', '#767d8d', '#aab1bf', '#e8ebf1'],
        gameboy: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
        risograph: ['#f2e8dc', '#e4572e', '#f2a65a', '#4e9f6e', '#3d5a80', '#2b2b33'],
        thermal: ['#000004', '#420a68', '#932667', '#dd513a', '#f7d49a', '#fcffa4'],
        cyber_acid: ['#03071e', '#0b3b46', '#0f766e', '#10b981', '#a3e635', '#f0fdf4'],
        indigo_paper: ['#1e1b4b', '#3730a3', '#6366f1', '#a5b4fc', '#e0e7ff', '#fafaf9'],
        terracotta: ['#2a1610', '#7c2d12', '#c2410c', '#ea580c', '#fb923c', '#fed7aa'],
        phosphor: ['#020403', '#041f0b', '#0a3f14', '#16a34a', '#4ade80', '#d1fae5']
    };

    /* Preconverted palettes: name -> [{ hex, oklab:[L,a,b], linear:[r,g,b] }, ...] */
    const PALETTES = {};
    for (const name of Object.keys(PALETTE_HEX)) {
        PALETTES[name] = PALETTE_HEX[name].map(buildPaletteEntry);
    }

    function paletteNames() {
        return Object.keys(PALETTE_HEX);
    }

    /* Resolve a palette by name (falls back to 'noir' for unknown names) */
    function getPalette(name) {
        return PALETTES[name] || PALETTES.noir;
    }

    /* Custom hex parser: "#RRGGBB" tokens separated by commas/spaces/whitespace.
       Invalid tokens are safely ignored; result clamped to 2..16 colors. */
    function parseHexPalette(text) {
        const tokens = String(text).split(/[\s,]+/);
        const out = [];
        for (const t of tokens) {
            const m = /^#?([0-9a-fA-F]{6})$/.exec(t.trim());
            if (m) out.push('#' + m[1].toLowerCase());
        }
        if (out.length === 0) out.push('#808080');
        while (out.length > 16) out.pop();
        while (out.length < 2) out.push(out[0]);
        return out.map(buildPaletteEntry);
    }

    /* HSL -> RGB (0..1). s/l clamped; hue wrapped in 12-turn phase units so
       primaries land exact (no wrap-first ulp drift). */
    function hslToRgb01(h, s, l) {
        s = clamp(s, 0, 1);
        l = clamp(l, 0, 1);
        const a = s * Math.min(l, 1 - l);
        const hh = ((Number(h) * 12) % 12 + 12) % 12;
        const f = (n) => {
            const k = (n + hh) % 12;
            return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        };
        return [f(0), f(8), f(4)];
    }

    /* IQ Cosine palettes (Inigo Quilez cosine gradient): per channel k,
        rgb[k] = clamp01(a[k] + b[k] * cos(2pi * (c[k] * t + d[k] + phase * round(cycles))))
        Params carry per-channel arrays {a,b,c,d} (scalars also accepted).
        Pure CPU, deterministic given params + rng. */
    var IQ_COSINE_PRESETS = [
        { name: 'rainbow', label: 'Rainbow',
          a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0.00, 0.33, 0.67] },
        { name: 'red-blue', label: 'Red to Blue',
          a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0.00, 0.10, 0.20] },
        { name: 'aqua', label: 'Aqua Summer',
          a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 0.5], d: [0.30, 0.20, 0.20] },
        { name: 'sunset', label: 'Desert Sunset',
          a: [0.8, 0.5, 0.4], b: [0.2, 0.4, 0.3], c: [1, 0.7, 0.4], d: [0.00, 0.15, 0.20] },
        { name: 'ocean', label: 'Deep Ocean',
          a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0.50, 0.60, 0.70] },
        { name: 'earth', label: 'Earth Tones',
          a: [0.6, 0.5, 0.3], b: [0.3, 0.3, 0.2], c: [0.8, 0.6, 0.5], d: [0.00, 0.10, 0.20] },
        { name: 'candy', label: 'Candy Floss',
          a: [0.7, 0.5, 0.6], b: [0.3, 0.4, 0.3], c: [1, 1, 1], d: [0.00, 0.25, 0.50] }
    ];

    function iqChan(v, k) {
        if (v && typeof v === 'object' && v.length >= 3) return Number(v[k]) || 0;
        return Number(v) || 0;
    }

    function evalIqCosine(t, p, phase, cycles) {
        const q = p || {};
        const ph = Number(phase) || 0;
        const intCycles = Math.round(Number(cycles) || 0);
        const shift = ph * intCycles;
        const tt = Number(t) || 0;
        const r = clamp01(iqChan(q.a, 0) + iqChan(q.b, 0) * Math.cos(Math.PI * 2 * (iqChan(q.c, 0) * tt + iqChan(q.d, 0) + shift)));
        const g = clamp01(iqChan(q.a, 1) + iqChan(q.b, 1) * Math.cos(Math.PI * 2 * (iqChan(q.c, 1) * tt + iqChan(q.d, 1) + shift)));
        const b = clamp01(iqChan(q.a, 2) + iqChan(q.b, 2) * Math.cos(Math.PI * 2 * (iqChan(q.c, 2) * tt + iqChan(q.d, 2) + shift)));
        return [r, g, b];
    }

    function randomIqCosineParams(rng) {
        const rand = typeof rng === 'function' ? rng : mulberry32((Number(rng) || 0) >>> 0);
        const roll = () => 0.35 + 0.3 * rand();
        return {
            a: [roll(), roll(), roll()],
            b: [0.25 + 0.25 * rand(), 0.25 + 0.25 * rand(), 0.25 + 0.25 * rand()],
            c: [0.5 + 1.5 * rand(), 0.5 + 1.5 * rand(), 0.5 + 1.5 * rand()],
            d: [rand(), rand(), rand()]
        };
    }

    function iqCosinePalette(p, phase, cycles, count) {
        const n = Math.round(clamp(Number(count) || 0, 2, 16));
        const out = [];
        for (let i = 0; i < n; i++) {
            const rgb = evalIqCosine(i / (n - 1), p, phase, cycles);
            out.push(rgb01ToHex(rgb[0], rgb[1], rgb[2]));
        }
        return out;
    }

    /* Seeded harmony palette: mulberry32 rolls a base hue + saturation; the
       kind picks hue offsets along the ramp; lightness walks 0.10 -> 0.90.
       Fully deterministic — all randomness derives from the seed argument. */
    function harmonyPalette(kind, seed, count) {
        const n = Math.round(clamp(Number(count) || 0, 2, 16));
        const rand = mulberry32(seed >>> 0);
        const baseHue = rand();
        const sat = 0.5 + rand() * 0.3;
        const k = String(kind || '').toLowerCase();
        const out = [];
        for (let i = 0; i < n; i++) {
            const t = i / (n - 1);
            let off;
            if (k === 'monochrome' || k === 'monochromatic') off = 0;
            else if (k === 'complementary' || k === 'comp') off = t < 0.5 ? 0 : 0.5;
            else if (k === 'split' || k === 'split-complementary') off = t < 0.5 ? 5 / 12 : 7 / 12; /* 150/210 deg */
            else if (k === 'triadic') off = Math.min(2, Math.floor(3 * t)) / 3;
            else if (k === 'tetradic') off = Math.min(3, Math.floor(4 * t)) / 4;
            else off = (t - 0.5) * 0.16; /* analogous +-28.8 deg + unknown fallback */
            const light = 0.10 + 0.80 * t;
            const rgb = hslToRgb01(wrap(baseHue + off, 1), sat, light);
            out.push(rgb01ToHex(rgb[0], rgb[1], rgb[2]));
        }
        return out;
    }

    /* Deterministic Oklab k-means++ palette extractor for custom textures/images.
       linearRgb: Float32Array (3 floats/px), k in 2..16, seed -> palette entries. */
    function extractPaletteOklab(linearRgb, width, height, k, seed) {
        const n = width * height;
        k = Math.round(clamp(k, 2, 16));
        /* Deterministic subsample: at most 4096 pixels, stride keeps toroidal coverage */
        const stride = Math.max(1, Math.floor(n / 4096));
        const samples = [];
        for (let p = 0; p < n; p += stride) {
            const i3 = p * 3;
            samples.push(linearRgbToOklab(linearRgb[i3], linearRgb[i3 + 1], linearRgb[i3 + 2]));
        }
        const m = samples.length;
        const rand = mulberry32(seed >>> 0);
        /* k-means++ seeding */
        const centers = [samples[Math.floor(rand() * m)].slice()];
        const distToNearest = new Float64Array(m);
        while (centers.length < k) {
            let total = 0;
            for (let i = 0; i < m; i++) {
                let best = Infinity;
                const c = centers[centers.length - 1];
                const s = samples[i];
                const d = oklabDistSq(s[0], s[1], s[2], c[0], c[1], c[2]);
                if (d < best) best = d;
                distToNearest[i] = best;
                total += best;
            }
            let pick;
            if (total <= 0) {
                pick = Math.floor(rand() * m);
            } else {
                let target = rand() * total;
                pick = m - 1;
                for (let i = 0; i < m; i++) {
                    target -= distToNearest[i];
                    if (target <= 0) { pick = i; break; }
                }
            }
            centers.push(samples[pick].slice());
        }
        /* Lloyd iterations (fixed count => deterministic) */
        const sums = new Float64Array(k * 3);
        const counts = new Float64Array(k);
        for (let iter = 0; iter < 12; iter++) {
            sums.fill(0);
            counts.fill(0);
            for (let i = 0; i < m; i++) {
                const s = samples[i];
                let bi = 0, bd = Infinity;
                for (let c = 0; c < k; c++) {
                    const d = oklabDistSq(s[0], s[1], s[2], centers[c][0], centers[c][1], centers[c][2]);
                    if (d < bd) { bd = d; bi = c; }
                }
                sums[bi * 3] += s[0];
                sums[bi * 3 + 1] += s[1];
                sums[bi * 3 + 2] += s[2];
                counts[bi] += 1;
            }
            for (let c = 0; c < k; c++) {
                if (counts[c] > 0) {
                    centers[c][0] = sums[c * 3] / counts[c];
                    centers[c][1] = sums[c * 3 + 1] / counts[c];
                    centers[c][2] = sums[c * 3 + 2] / counts[c];
                }
            }
        }
        /* Sort by lightness for a usable ramp */
        centers.sort((p, q) => p[0] - q[0]);
        return centers.map((ok) => {
            const lin = oklabToLinearRgb(ok[0], ok[1], ok[2]);
            const c0 = clamp01(lin[0]), c1 = clamp01(lin[1]), c2 = clamp01(lin[2]);
            return {
                oklab: [ok[0], ok[1], ok[2]],
                linear: [c0, c1, c2],
                hex: rgb01ToHex(c0, c1, c2)
            };
        });
    }

    /* Sample the palette ramp at t in [0,1]: Oklab lerp -> clamped Linear RGB */
    function samplePaletteRamp(palette, t) {
        const n = palette.length;
        if (n === 0) return [0, 0, 0];
        if (n === 1) return palette[0].linear.slice();
        const pos = clamp01(t) * (n - 1);
        const i = Math.min(Math.floor(pos), n - 2);
        const f = pos - i;
        const A = palette[i].oklab, B = palette[i + 1].oklab;
        const lin = oklabToLinearRgb(
            lerp(A[0], B[0], f),
            lerp(A[1], B[1], f),
            lerp(A[2], B[2], f)
        );
        return [clamp01(lin[0]), clamp01(lin[1]), clamp01(lin[2])];
    }
    /* ==================================================================== *
     * 4. Periodic gradient noise, fBM & nested domain warping
     *    (VERBATIM STRUCTURE FROM FORMULAS.md section 4)
     * ==================================================================== */

    /* 8 unit gradient vectors for gradient noise */
    const GRADS = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [0.7071067811865476, 0.7071067811865476],
        [-0.7071067811865476, 0.7071067811865476],
        [0.7071067811865476, -0.7071067811865476],
        [-0.7071067811865476, -0.7071067811865476]
    ];

    /* Integer-periodic 2D gradient noise; lattice wraps mod period. Returns [0,1]. */
    function periodicNoise2D(x, y, period, seed) {
        const p = Math.max(1, Math.round(period));
        const xi = Math.floor(x), yi = Math.floor(y);
        const xf = x - xi, yf = y - yi;
        const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
        const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
        const x0 = wrap(xi, p), x1 = wrap(xi + 1, p);
        const y0 = wrap(yi, p), y1 = wrap(yi + 1, p);
        const g00 = GRADS[hash2i(x0, y0, seed) & 7];
        const g10 = GRADS[hash2i(x1, y0, seed) & 7];
        const g01 = GRADS[hash2i(x0, y1, seed) & 7];
        const g11 = GRADS[hash2i(x1, y1, seed) & 7];
        const n00 = g00[0] * xf + g00[1] * yf;
        const n10 = g10[0] * (xf - 1) + g10[1] * yf;
        const n01 = g01[0] * xf + g01[1] * (yf - 1);
        const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);
        const nx0 = lerp(n00, n10, u);
        const nx1 = lerp(n01, n11, u);
        return clamp01(0.5 + lerp(nx0, nx1, v) * 0.7071067811865475);
    }
    /* Normalized integer-periodic fBM — verbatim loop from FORMULAS.md section 4:
       amp starts 0.5, freq starts at basePeriod and doubles (lacunarity 2),
       amp *= gain per octave, seed offset i*1013, return value / ampSum. */
    function fbm(u, v, seed, period, octaves, gain) {
        const basePeriod = Math.max(1, Math.round(period));
        const nOct = Math.max(1, Math.round(octaves));
        const g = gain;
        let value = 0.0, amp = 0.5, ampSum = 0.0, freq = basePeriod;
        for (let i = 0; i < nOct; i++) {
            value += amp * periodicNoise2D(u * freq, v * freq, freq, seed + i * 1013);
            ampSum += amp;
            freq *= 2;
            amp *= gain;
        }
        return value / ampSum;
    }

    /* Nested domain warping — verbatim offsets/seeds from FORMULAS.md section 4:
       qx,qy then rx,ry then h with constants 0.52/0.13/0.17/0.92/0.83/0.28
       and seed offsets +17/+31/+53/+79. */
    function domainWarpHeight(u, v, seed, warp, period, octaves, gain) {
        const qx = fbm(u, v, seed, period, octaves, gain);
        const qy = fbm(u + 0.52, v + 0.13, seed + 17, period, octaves, gain);
        const rx = fbm(u + warp * qx + 0.17, v + warp * qy + 0.92, seed + 31, period, octaves, gain);
        const ry = fbm(u + warp * qx + 0.83, v + warp * qy + 0.28, seed + 53, period, octaves, gain);
        return fbm(u + warp * rx, v + warp * ry, seed + 79, period, octaves, gain);
    }
    /* ==================================================================== *
     * 5. Space-filling curve visit orders
     *    gilbert2d : Gilbert-Edwards-Julien curve, works for any W x H.
     *                Recursive Hilbert-style subdivision (odd sizes split
     *                top-heavy/left-heavy; single-row / single-column regions
     *                emit a straight run).
     *    hilbert2d : classic Hilbert d2xy for power-of-two squares, else
     *                delegates to gilbert2d.
     *    morton2d  : interleaved-bit Morton (Z-order) raster scan.
     * ==================================================================== */

    /* Gilbert-Edwards-Julien curve: fill rect (x,y,w,h) appending pixel
       indices (row-major) to `out` in visit order. `s` is the curve
       orientation state: even s walks rows downward, odd s upward. */
    function gilbertFill(x, y, w, h, s, out, W) {
        if (w <= 0 || h <= 0) return;
        if (w === 1) {
            if (s & 1) {
                for (let i = h - 1; i >= 0; i--) out.push((y + i) * W + x);
            } else {
                for (let i = 0; i < h; i++) out.push((y + i) * W + x);
            }
            return;
        }
        if (h === 1) {
            if (s & 1) {
                for (let i = w - 1; i >= 0; i--) out.push(y * W + x + i);
            } else {
                for (let i = 0; i < w; i++) out.push(y * W + x + i);
            }
            return;
        }
        const w1 = w >> 1, w2 = w - w1;
        const h1 = h >> 1, h2 = h - h1;
        if (s & 1) {
            gilbertFill(x, y, w1, h1, s + 1, out, W);         /* TL */
            gilbertFill(x + w1, y, w2, h1, s + 1, out, W);    /* TR */
            gilbertFill(x + w1, y + h1, w2, h2, s + 1, out, W); /* BR */
            gilbertFill(x, y + h1, w1, h2, s + 1, out, W);    /* BL */
        } else {
            gilbertFill(x, y + h1, w1, h2, s + 1, out, W);    /* BL */
            gilbertFill(x, y, w1, h1, s + 1, out, W);          /* TL */
            gilbertFill(x + w1, y, w2, h1, s + 1, out, W);     /* TR */
            gilbertFill(x + w1, y + h1, w2, h2, s + 1, out, W); /* BR */
        }
    }

    function gilbert2d(width, height) {
        const out = [];
        gilbertFill(0, 0, width, height, 0, out, width);
        return out;
    }

    /* Classic Hilbert d2xy (Wikipedia, power-of-two n). d -> [x, y]. */
    function hilbertD2xy(n, d) {
        let rx = 0, ry = 0, s = 1, x = 0, y = 0;
        let dd = d;
        while (s < n) {
            rx = 1 & (dd >> 1);
            ry = 1 & (dd ^ rx);
            if (ry === 0) {
                if (rx === 1) {
                    x = s - 1 - x;
                    y = s - 1 - y;
                }
                const t = x; x = y; y = t;
            }
            x += s * rx;
            y += s * ry;
            dd >>= 2;
            s <<= 1;
        }
        return [x, y];
    }

    function hilbert2d(width, height) {
        if (height == null) height = width;
        if (width === height && width > 0 && (width & (width - 1)) === 0) {
            const n = width;
            const out = new Array(n * n);
            for (let d = 0; d < n * n; d++) {
                const p = hilbertD2xy(n, d);
                out[d] = p[1] * width + p[0];
            }
            return out;
        }
        return gilbert2d(width, height);
    }

    /* Morton (Z-order) scan: interleave bits of x and y. */
    function spreadBits(v) {
        v &= 0x0000FFFF;
        v = (v | (v << 8)) & 0x00FF00FF;
        v = (v | (v << 4)) & 0x0F0F0F0F;
        v = (v | (v << 2)) & 0x33333333;
        v = (v | (v << 1)) & 0x55555555;
        return v;
    }

    function morton2d(width, height) {
        /* Z-order: sort every pixel index by its Morton key. Guarantees a
           permutation (full coverage) for any W x H and good locality. */
        const n = width * height;
        const key = new Float64Array(n);
        const out = new Array(n);
        for (let y = 0; y < height; y++) {
            const ky = spreadBits(y);
            for (let x = 0; x < width; x++) {
                const p = y * width + x;
                key[p] = (ky << 1) | spreadBits(x);
                out[p] = p;
            }
        }
        out.sort(function (a, b) { return key[a] - key[b]; });
        return out;
    }
    /* ==================================================================== *
     * 6. Palette quantization & 7 dither modes (VERBATIM RULES §2 + §3)
     *    none      : nearest palette color in Oklab
     *    hilbert   : Riemersma curve diffusion along Hilbert order
     *    gilbert   : Riemersma curve diffusion along Gilbert order
     *    morton    : Riemersma curve diffusion along Morton order
     *    bayer     : 8x8 ordered dither threshold in Oklab
     *    floyd     : classic Floyd-Steinberg diffusion (wrapped)
     *    atkinson  : Atkinson diffusion, 3/4 of error spread (wrapped)
     * ==================================================================== */

    /* Standard 8x8 Bayer matrix (recursive doubling, values 0..63 unique). */
    const BAYER8 = [
        0, 32, 8, 40, 2, 34, 10, 42,
        48, 16, 56, 24, 50, 18, 58, 26,
        12, 44, 4, 36, 14, 46, 6, 38,
        60, 28, 52, 20, 62, 30, 54, 22,
        3, 35, 11, 43, 1, 33, 9, 41,
        51, 19, 59, 27, 49, 17, 57, 25,
        15, 47, 7, 39, 13, 45, 5, 37,
        63, 31, 55, 23, 61, 29, 53, 21
    ];

    /* Nearest palette entry (squared Oklab distance). Returns index. */
    function nearestPaletteIndex(L, a, b, palOk, k) {
        let best = 0, bd = Infinity;
        for (let c = 0; c < k; c++) {
            const d = oklabDistSq(L, a, b, palOk[c * 3], palOk[c * 3 + 1], palOk[c * 3 + 2]);
            if (d < bd) { bd = d; best = c; }
        }
        return best;
    }

    /* Riemersma exponential-decay weights (verbatim §2):
       decay = (1/r)^(1/(q-1)); weight[i] = decay^i  =>  weight[0] = 1, weight[q-1] = 1/r. */
    function riemerWeights(r, q) {
        const decay = Math.pow(1 / r, 1 / (q - 1));
        const weight = new Float64Array(q);
        for (let i = 0; i < q; i++) weight[i] = Math.pow(decay, i);
        return weight;
    }

    /* Main dither entry point.
       src      : Float32Array, source Oklab per pixel (3 floats/px)
       palette  : [{ hex, oklab:[L,a,b], linear:[r,g,b] }, ...] (>= 2 entries)
       mode     : none | hilbert | gilbert | morton | bayer | floyd | atkinson
       opts     : { ratio (2..64, default 16), queue (8..32, default 16),
                    strength (0..1, default 0.5, Bayer only) }
       Returns  : { oklabOut, linearOut, rgba } */
    function ditherOklab(src, width, height, palette, mode, opts) {
        opts = opts || {};
        const n = width * height;
        const k = palette.length;
        const palOk = new Float32Array(k * 3);
        for (let c = 0; c < k; c++) {
            const ok = palette[c].oklab;
            palOk[c * 3] = ok[0];
            palOk[c * 3 + 1] = ok[1];
            palOk[c * 3 + 2] = ok[2];
        }
        const oklabOut = new Float32Array(3 * n);
        const linearOut = new Float32Array(3 * n);
        const idxOut = new Int32Array(n);

        if (mode === 'hilbert' || mode === 'gilbert' || mode === 'morton') {
            /* Riemersma exponential-decay error diffusion along curve order. */
            const r = clamp(opts.ratio != null ? opts.ratio : 16, 2, 64);
            const q = Math.round(clamp(opts.queue != null ? opts.queue : 16, 8, 32));
            const weight = riemerWeights(r, q);

            const order = mode === 'morton' ? morton2d(width, height)
                : (mode === 'hilbert' ? hilbert2d(width, height) : gilbert2d(width, height));

            /* Ring buffer of the last q Oklab errors; head = newest slot. */
            const ring = new Float64Array(3 * q);
            let head = 0;
            for (let oi = 0; oi < n; oi++) {
                const p = order[oi];
                const i3 = p * 3;
                let accL = 0, accA = 0, accB = 0;
                for (let i = 0; i < q; i++) {
                    const slot = ((head - i) % q + q) % q;
                    const w = weight[i];
                    accL += ring[slot * 3] * w;
                    accA += ring[slot * 3 + 1] * w;
                    accB += ring[slot * 3 + 2] * w;
                }
                /* target = sourceOklab + acc ; quantize by oklabDistSq */
                const bi = nearestPaletteIndex(
                    src[i3] + accL, src[i3 + 1] + accA, src[i3 + 2] + accB, palOk, k);
                idxOut[p] = bi;
                /* newError = sourceOklab - quantized (original source, NOT target) */
                const nL = src[i3] - palOk[bi * 3];
                const nA = src[i3 + 1] - palOk[bi * 3 + 1];
                const nB = src[i3 + 2] - palOk[bi * 3 + 2];
                /* Push newest: overwrite the oldest slot (head+1)%q, advance head
                   so age 0 (weight 1.0) is always the error just computed. */
                const oldest = (head + 1) % q;
                ring[oldest * 3] = nL;
                ring[oldest * 3 + 1] = nA;
                ring[oldest * 3 + 2] = nB;
                head = oldest;
            }
        } else if (mode === 'bayer') {
            const strength = opts.strength != null ? opts.strength : 0.5;
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const p = y * width + x;
                    const i3 = p * 3;
                    const t = BAYER8[(y & 7) * 8 + (x & 7)] / 64 - 0.5;
                    const off = t * strength * 0.5;
                    const bi = nearestPaletteIndex(
                        src[i3] + off, src[i3 + 1] + off, src[i3 + 2] + off, palOk, k);
                    idxOut[p] = bi;
                }
            }
        } else if (mode === 'floyd' || mode === 'atkinson') {
            /* Error accumulator over the whole image; neighbors wrap toroidally. */
            const acc = new Float32Array(3 * n);
            for (let p = 0; p < n; p++) {
                const i3 = p * 3;
                const bi = nearestPaletteIndex(
                    src[i3] + acc[i3], src[i3 + 1] + acc[i3 + 1], src[i3 + 2] + acc[i3 + 2], palOk, k);
                idxOut[p] = bi;
                const eL = src[i3] - palOk[bi * 3];
                const eA = src[i3 + 1] - palOk[bi * 3 + 1];
                const eB = src[i3 + 2] - palOk[bi * 3 + 2];
                const x = p % width, y = (p / width) | 0;
                if (mode === 'floyd') {
                    /* Kernel: (x+1,y)=7/16, (x-1,y+1)=3/16, (x,y+1)=5/16, (x+1,y+1)=1/16 */
                    const spread = (xx, yy, w) => {
                        const q2 = wrap(yy, height) * width + wrap(xx, width);
                        const j3 = q2 * 3;
                        acc[j3] += eL * w;
                        acc[j3 + 1] += eA * w;
                        acc[j3 + 2] += eB * w;
                    };
                    spread(x + 1, y, 7 / 16);
                    spread(x - 1, y + 1, 3 / 16);
                    spread(x, y + 1, 5 / 16);
                    spread(x + 1, y + 1, 1 / 16);
                } else {
                    /* Atkinson: 6 neighbors x 1/8 (only 3/4 of the error is spread) */
                    const spread = (xx, yy) => {
                        const q2 = wrap(yy, height) * width + wrap(xx, width);
                        const j3 = q2 * 3;
                        acc[j3] += eL / 8;
                        acc[j3 + 1] += eA / 8;
                        acc[j3 + 2] += eB / 8;
                    };
                    spread(x + 1, y);
                    spread(x + 2, y);
                    spread(x - 1, y + 1);
                    spread(x, y + 1);
                    spread(x + 1, y + 1);
                    spread(x, y + 2);
                }
            }
        } else {
            /* mode === 'none' : straight nearest-color quantization */
            for (let p = 0; p < n; p++) {
                const i3 = p * 3;
                idxOut[p] = nearestPaletteIndex(src[i3], src[i3 + 1], src[i3 + 2], palOk, k);
            }
        }

        /* Materialize outputs: Oklab + Linear RGB + sRGB bytes. */
        const rgba = new Uint8ClampedArray(4 * n);
        for (let p = 0; p < n; p++) {
            const bi = idxOut[p];
            const ok = palette[bi].oklab;
            const lin = palette[bi].linear;
            const i3 = p * 3, i4 = p * 4;
            oklabOut[i3] = ok[0];
            oklabOut[i3 + 1] = ok[1];
            oklabOut[i3 + 2] = ok[2];
            linearOut[i3] = lin[0];
            linearOut[i3 + 1] = lin[1];
            linearOut[i3 + 2] = lin[2];
            rgba[i4] = linearToSrgb(lin[0]) * 255;
            rgba[i4 + 1] = linearToSrgb(lin[1]) * 255;
            rgba[i4 + 2] = linearToSrgb(lin[2]) * 255;
            rgba[i4 + 3] = 255;
        }
        return { oklabOut, linearOut, rgba };
    }
    /* ==================================================================== *
     * 7. Procedural generators -> Float32Array height [0,1]
     *    All periodic in u,v in [0,1) so every output tiles seamlessly.
     *    Deterministic: mulberry32 / hash2i only (no builtin RNG).
     * ==================================================================== */

    function hash01(h) {
        return (h >>> 0) / 4294967296;
    }

    /* Autocontrast for a height field: pointwise min-max stretch to fill
       [0,1], then a contrast gain around the field mean so smooth noise keeps
       healthy variance. Affine per-pixel (pre-clamp), so periodicity,
       seamlessness and determinism are preserved. Constant fields untouched. */
    function normalizeHeight(h) {
        const n = h.length;
        if (n === 0) return h;
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < n; i++) {
            const v = h[i];
            if (v < min) min = v;
            if (v > max) max = v;
        }
        const range = max - min;
        if (!(range > 1e-9)) return h;
        const inv = 1 / range;
        for (let i = 0; i < n; i++) h[i] = (h[i] - min) * inv;
        let sum = 0;
        for (let i = 0; i < n; i++) sum += h[i];
        const mean = sum / n;
        const C = 1.5;
        for (let i = 0; i < n; i++) h[i] = clamp01(mean + (h[i] - mean) * C);
        return h;
    }

    /* Seamless fBM terrain. params: { tiles, octaves, gain } */
    function generateFbm(opts) {
        const width = opts.width, height = opts.height;
        const seed = opts.seed >>> 0;
        const tiles = Math.max(1, Math.round(opts.tiles));
        const octaves = Math.max(1, Math.round(opts.octaves));
        const gain = opts.gain;
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                h[y * width + x] = fbm(u, v, seed, tiles, octaves, gain);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Seamless nested domain-warped fBM. params: { tiles, warp, octaves, gain } */
    function generateDomainWarp(opts) {
        const width = opts.width, height = opts.height;
        const seed = opts.seed >>> 0;
        const tiles = Math.max(1, Math.round(opts.tiles));
        const warp = opts.warp;
        const octaves = Math.max(1, Math.round(opts.octaves));
        const gain = opts.gain;
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                h[y * width + x] = domainWarpHeight(u, v, seed, warp, tiles, octaves, gain);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Seamless periodic Voronoi cells. params: { tiles, jitter }
       jitter 0 -> feature points pinned to cell centers (regular grid),
       jitter 1 -> fully scattered feature points. */
    function generateVoronoi(opts) {
        const width = opts.width, height = opts.height;
        const seed = opts.seed >>> 0;
        const P = Math.max(1, Math.round(opts.tiles));
        const jitter = clamp01(opts.jitter);
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                const fx = u * P, fy = v * P;
                const cx = Math.floor(fx), cy = Math.floor(fy);
                let f1 = Infinity, f2 = Infinity;
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const gx = wrap(cx + dx, P), gy = wrap(cy + dy, P);
                        const hs = hash2i(gx, gy, seed);
                        const px = gx + 0.5 + (hash01(hs) - 0.5) * jitter;
                        const py = gy + 0.5 + (hash01(Math.imul(hs, 0x9E3779B1)) - 0.5) * jitter;
                        const ddx = fx - px, ddy = fy - py;
                        const d = Math.sqrt(ddx * ddx + ddy * ddy);
                        if (d < f1) { f2 = f1; f1 = d; }
                        else if (d < f2) { f2 = d; }
                    }
                }
                const dome = clamp01(1 - f1 * 1.15);
                const ridge = clamp01(1 - (f2 - f1) * 3);
                h[y * width + x] = clamp01(dome * 0.8 + ridge * 0.2);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Seamless marble bands. params: { tiles, frequency, warp, angle, octaves,
       gain, grain } — grain (optional, default 0) adds per-pixel speckle so
       bands get a gritty printed look; old recipes without it render as before. */
    function generateMarble(opts) {
        const width = opts.width, height = opts.height;
        const seed = opts.seed >>> 0;
        const tiles = Math.max(1, Math.round(opts.tiles));
        const freq = Math.max(1, Math.round(opts.frequency));
        const warp = opts.warp;
        const octaves = Math.max(1, Math.round(opts.octaves));
        const gain = opts.gain;
        const grain = clamp01(opts.grain != null ? opts.grain : 0);
        const ang = opts.angle * Math.PI / 180;
        const fx = Math.round(freq * Math.cos(ang));
        const fy = Math.round(freq * Math.sin(ang));
        const TWO_PI = 2 * Math.PI;
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                const turb = fbm(u, v, seed, tiles, octaves, gain);
                const phase = TWO_PI * (fx * u + fy * v) + warp * TWO_PI * turb;
                let s = 0.5 + 0.5 * Math.sin(phase);
                if (grain > 0) {
                    s += (hash01(hash2i(x, y, (seed ^ 0x5B8D) >>> 0)) - 0.5) * grain * 0.5;
                }
                h[y * width + x] = clamp01(s);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Seamless running-bond brickwork. params: { tiles, courses, mortar, variation, grain }
       tiles = bricks per row (horizontal period), courses = rows (rounded to even
       so the running-bond offset stays periodic). */
    function generateBricks(opts) {
        const width = opts.width, height = opts.height;
        const seed = opts.seed >>> 0;
        const BX = Math.max(1, Math.round(opts.tiles));
        let BY = Math.max(2, Math.round(opts.courses));
        if (BY % 2 !== 0) BY += 1;
        const mortar = clamp(opts.mortar, 0.02, 0.4);
        const variation = clamp01(opts.variation);
        const grain = clamp01(opts.grain);
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height * BY;
            const row = Math.floor(v);
            const offset = (row & 1) ? 0.5 : 0;
            const fy = v - row;
            const dym = Math.min(fy, 1 - fy);
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width * BX + offset;
                const col = Math.floor(u);
                const fx = u - col;
                const dxm = Math.min(fx, 1 - fx);
                const e = Math.min(dxm, dym);
                const t = clamp01((e - mortar * 0.25) / mortar);
                const brickVal = hash01(hash2i(wrap(col, BX), wrap(row, BY), seed));
                const base = 1 - variation * 0.5 * (1 - brickVal);
                let val = lerp(0.12, base, t);
                if (grain > 0) val += (hash01(hash2i(x, y, seed ^ 0x5B8D)) - 0.5) * grain * 0.1;
                h[y * width + x] = clamp01(val);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* ==================================================================== *
     * 7b. Escape-time fractals (Mandelbrot / Julia)
     *     Beyond FORMULAS.md's six periodic generators: a complex-plane
     *     window with smooth escape iteration counts mapped to height.
     *     NOT periodic, so these outputs do not tile seamlessly (the UI hides
     *     the tiles slider for them; tiles is ignored). Deterministic via
     *     mulberry32 only: the seed deterministically pans/zooms the view
     *     (fractalSeedOffsets), so a new seed always yields a new picture
     *     and identical seeds reproduce bit-for-bit.
     * ==================================================================== */

    /* Smooth escape-time iteration for z <- z^2 + c starting at (zr0, zi0)
       with constant (cr, ci). Bail-out radius squared 16 (|z| > 4) keeps the
       log-smoothed count banding-free. Returns a smooth count; interior
       points (never escaping within maxIter) return 0. */
    function escapeTime(zr0, zi0, cr, ci, maxIter) {
        let zr = zr0, zi = zi0, iter = 0;
        while (iter < maxIter) {
            const zr2 = zr * zr, zi2 = zi * zi;
            if (zr2 + zi2 > 16) break;
            const zn = zr2 - zi2 + cr;
            zi = 2 * zr * zi + ci;
            zr = zn;
            iter++;
        }
        if (iter >= maxIter) return 0;
        const mag = Math.sqrt(zr * zr + zi * zi);
        /* Smooth count: iter + 1 - log2(ln|z|) removes escape banding. */
        const sm = iter + 1 - Math.log(Math.log(mag)) / Math.LN2;
        return sm > 0 ? sm : 0;
    }

    /* Deterministic per-seed view offsets for the escape-time fractals
       (mulberry32 only, no RNG). The salt keeps the Mandelbrot and Julia
       streams independent. Exported so the UI can invert the seed pan
       exactly when the user clicks a spot on the render. */
    function fractalSeedOffsets(seed, salt) {
        const rnd = mulberry32(((seed >>> 0) ^ salt) >>> 0);
        return { r1: rnd(), r2: rnd(), r3: rnd() };
    }

    /* Mandelbrot set over a complex-plane plane region; params:
       { zoom, centerX, centerY, iterations }.
       The seed deterministically pans/zooms the view around the slider
       settings, so changing the seed always yields a new picture and
       identical seeds reproduce exactly. */
    function generateMandelbrot(opts) {
        const width = Math.max(1, Math.round(opts.width));
        const height = Math.max(1, Math.round(opts.height));
        const seed = (opts.seed || 0) >>> 0;
        const zoom = clamp(opts.zoom != null ? opts.zoom : 1.75, 0.05, 8);
        const cx = opts.centerX != null ? opts.centerX : -0.75;
        const cy = opts.centerY != null ? opts.centerY : 0;
        const maxIter = Math.max(8, Math.round(
            opts.iterations != null ? opts.iterations : 256));
        const off = fractalSeedOffsets(seed, 0x51ED5EED);
        const baseSpanY = 2 * zoom;
        const baseSpanX = baseSpanY * (width / height);
        const cx2 = cx + (off.r1 - 0.5) * baseSpanX * 0.5;
        const cy2 = cy + (off.r2 - 0.5) * baseSpanY * 0.5;
        const zoom2 = clamp(zoom * Math.pow(2, (off.r3 - 0.5) * 2.4), 0.05, 8);
        const spanY = 2 * zoom2;
        const spanX = spanY * (width / height);
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const ci = cy2 + ((y + 0.5) / height - 0.5) * spanY;
            const row = y * width;
            for (let x = 0; x < width; x++) {
                const cr = cx2 + ((x + 0.5) / width - 0.5) * spanX;
                h[row + x] = clamp01(escapeTime(0, 0, cr, ci, maxIter) / maxIter);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Julia set for a constant c. The pixel maps to the starting z;
       params: { cRe, cIm, zoom, iterations }.
       The seed deterministically perturbs c and zooms the view around the
       slider settings (mulberry32 only), so a new seed always yields a
       different Julia set; identical seeds reproduce exactly. */
    function generateJulia(opts) {
        const width = Math.max(1, Math.round(opts.width));
        const height = Math.max(1, Math.round(opts.height));
        const seed = (opts.seed || 0) >>> 0;
        const zoom = clamp(opts.zoom != null ? opts.zoom : 1.6, 0.05, 8);
        const cre = opts.cRe != null ? opts.cRe : -0.7;
        const cim = opts.cIm != null ? opts.cIm : 0.27;
        const maxIter = Math.max(8, Math.round(
            opts.iterations != null ? opts.iterations : 256));
        const off = fractalSeedOffsets(seed, 0x9E3779B9);
        const cre2 = cre + (off.r1 - 0.5) * 0.3;
        const cim2 = cim + (off.r2 - 0.5) * 0.3;
        const zoom2 = clamp(zoom * Math.pow(2, (off.r3 - 0.5) * 1.6), 0.05, 8);
        const spanY = 2 * zoom2;
        const spanX = spanY * (width / height);
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const zi0 = ((y + 0.5) / height - 0.5) * spanY;
            const row = y * width;
            for (let x = 0; x < width; x++) {
                const zr0 = ((x + 0.5) / width - 0.5) * spanX;
                h[row + x] = clamp01(escapeTime(zr0, zi0, cre2, cim2, maxIter) / maxIter);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* ==================================================================== *
     * 7c. Organic texture generators (waves, caustics, paper, foil)
     *     Seamless + deterministic like the originals above: integer wave
     *     frequencies and periodic fbm only, so every output tiles.
     * ==================================================================== */

    const TWO_PI_T = 2 * Math.PI;

    /* Dithered wave ribbons (screen-print style stacked waves).
       params: { tiles, waves, angle, warp, sharp, octaves, gain }
       waves = band count (integer frequency vector -> exact wrap),
       angle snaps to the nearest lattice direction, warp = fbm turbulence
       on the band phase, sharp 0 = smooth sine ribbons, 1 = flat-topped
       bands with crisp edges (pair with bayer/halftone dither). */
    function generateWaves(opts) {
        const width = Math.max(1, Math.round(opts.width));
        const height = Math.max(1, Math.round(opts.height));
        const seed = opts.seed >>> 0;
        const tiles = Math.max(1, Math.round(opts.tiles));
        const waves = Math.max(1, Math.round(opts.waves != null ? opts.waves : 9));
        const warp = opts.warp != null ? opts.warp : 1.1;
        const sharp = clamp01(opts.sharp != null ? opts.sharp : 0.6);
        const octaves = Math.max(1, Math.round(opts.octaves != null ? opts.octaves : 4));
        const gain = opts.gain != null ? opts.gain : 0.5;
        const ang = (opts.angle != null ? opts.angle : 0) * Math.PI / 180;
        /* Snap the band direction to an integer lattice vector so the sine
           phase advances by whole cycles at the image edges (seamless). */
        const fx = Math.round(waves * Math.cos(ang));
        const fy = Math.round(waves * Math.sin(ang));
        const k = 1 + sharp * 8;
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            const row = y * width;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                const turb = fbm(u, v, seed, tiles, octaves, gain);
                let s = 0.5 + 0.5 * Math.sin(TWO_PI_T * (fx * u + fy * v) + warp * TWO_PI_T * turb);
                if (sharp > 0) {
                    const s2 = clamp01(0.5 + (s - 0.5) * k);
                    s = lerp(s, s2 * s2 * (3 - 2 * s2), sharp);
                }
                h[row + x] = s;
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Water caustic filament web. params: { tiles, rays, wobble, sharp }
       Seeded integer-frequency plane waves are summed; bright filaments
       form where the sum crosses zero (interference lines), modulated by a
       slow fbm so some regions glow brighter. Integer frequencies keep the
       whole field exactly periodic. */
    function generateCaustics(opts) {
        const width = Math.max(1, Math.round(opts.width));
        const height = Math.max(1, Math.round(opts.height));
        const seed = opts.seed >>> 0;
        const P = Math.max(1, Math.round(opts.tiles));
        const rays = Math.max(3, Math.round(opts.rays != null ? opts.rays : 9));
        const wobble = opts.wobble != null ? opts.wobble : 0.9;
        const sharp = clamp(opts.sharp != null ? opts.sharp : 6, 1, 24);
        const rnd = mulberry32(seed >>> 0);
        const waves = [];
        for (let i = 0; i < rays; i++) {
            let fx = 0, fy = 0;
            do {
                fx = Math.floor(rnd() * 9) - 4;   /* integer components -4..4 */
                fy = Math.floor(rnd() * 9) - 4;
            } while (fx === 0 && fy === 0);
            waves.push({ fx: fx, fy: fy, ph: rnd() * TWO_PI_T });
        }
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            const row = y * width;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                const wob = wobble * TWO_PI_T * fbm(u, v, seed, P, 4, 0.5);
                let s = 0;
                for (let i = 0; i < rays; i++) {
                    const w = waves[i];
                    s += Math.cos(P * TWO_PI_T * (w.fx * u + w.fy * v) + w.ph + wob);
                }
                const a = s / rays;                                  /* [-1,1] */
                let fil = 1 - clamp01(Math.abs(a) * (sharp / 4));    /* 1 at zero crossings */
                fil = fil * fil * (3 - 2 * fil);                     /* smoothstep: thin webs */
                const glow = 0.45 + 0.55 * fbm(u + 0.37, v + 0.71, (seed ^ 0x7733) >>> 0, P, 3, 0.55);
                const bg = fbm(u, v, (seed + 991) >>> 0, P, 3, 0.5); /* soft water body */
                h[row + x] = clamp01(fil * glow + 0.22 * bg);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Gritty scratched paper. params: { tiles, grain, scratches, blotch }
       Soft fbm stains + two ridged-noise scratch layers (thin curved
       strokes in many directions) + per-pixel speckle grain. Ridges come
       from periodic noise so scratches stay seamless. */
    function generatePaper(opts) {
        const width = Math.max(1, Math.round(opts.width));
        const height = Math.max(1, Math.round(opts.height));
        const seed = opts.seed >>> 0;
        const tiles = Math.max(1, Math.round(opts.tiles));
        const grain = clamp01(opts.grain != null ? opts.grain : 0.5);
        const scratches = clamp01(opts.scratches != null ? opts.scratches : 0.55);
        const blotch = clamp01(opts.blotch != null ? opts.blotch : 0.6);
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            const row = y * width;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                const base = fbm(u, v, seed, tiles, 3, 0.55);
                /* Ridged noise: thin curved lines where n ~ 0.5. Two
                   frequencies give coarse + fine scratch strokes. */
                const n1 = periodicNoise2D(u * tiles * 5, v * tiles * 5, tiles * 5, (seed + 101) >>> 0);
                const n2 = periodicNoise2D(u * tiles * 9, v * tiles * 9, tiles * 9, (seed + 202) >>> 0);
                const d1 = Math.min(1, Math.abs(n1 - 0.5) * 4);
                const d2 = Math.min(1, Math.abs(n2 - 0.5) * 5);
                const r1 = (1 - d1) * (1 - d1);
                const r2 = (1 - d2) * (1 - d2);
                const patch = fbm(u + 0.31, v + 0.77, (seed + 411) >>> 0, tiles, 3, 0.5);
                const speck = hash01(hash2i(x, y, (seed ^ 0x5B8D) >>> 0)) - 0.5;
                let val = 0.5
                    + blotch * (base - 0.5) * 0.9
                    + scratches * (r1 * 0.30 + r2 * 0.22) * (0.35 + 0.65 * patch)
                    + grain * speck * 0.34;
                h[row + x] = clamp01(val);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* Crumpled foil / hammered metal. params: { tiles, jitter, crease, wrinkle, facet }
       Periodic Voronoi facets with per-cell tone variation, bright crease
       ridges along cell borders, and fine fbm wrinkles between them. */
    function generateFoil(opts) {
        const width = Math.max(1, Math.round(opts.width));
        const height = Math.max(1, Math.round(opts.height));
        const seed = opts.seed >>> 0;
        const P = Math.max(1, Math.round(opts.tiles));
        const jitter = clamp01(opts.jitter != null ? opts.jitter : 0.85);
        const crease = clamp01(opts.crease != null ? opts.crease : 0.7);
        const wrinkle = clamp01(opts.wrinkle != null ? opts.wrinkle : 0.5);
        const facet = clamp01(opts.facet != null ? opts.facet : 0.6);
        const h = new Float32Array(width * height);
        for (let y = 0; y < height; y++) {
            const v = (y + 0.5) / height;
            const row = y * width;
            for (let x = 0; x < width; x++) {
                const u = (x + 0.5) / width;
                const fx = u * P, fy = v * P;
                const cx = Math.floor(fx), cy = Math.floor(fy);
                let f1 = Infinity, f2 = Infinity;
                let h1 = 0;
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const gx = wrap(cx + dx, P), gy = wrap(cy + dy, P);
                        const hs = hash2i(gx, gy, seed);
                        const px = gx + 0.5 + (hash01(hs) - 0.5) * jitter;
                        const py = gy + 0.5 + (hash01(Math.imul(hs, 0x9E3779B1)) - 0.5) * jitter;
                        const ddx = fx - px, ddy = fy - py;
                        const d = Math.sqrt(ddx * ddx + ddy * ddy);
                        if (d < f1) { f2 = f1; f1 = d; h1 = hs; }
                        else if (d < f2) { f2 = d; }
                    }
                }
                /* Per-cell tone: some facets catch the light, others sit dark */
                const tone = 0.5 + (hash01(Math.imul(h1, 0x85EBCA6B)) - 0.5) * facet;
                /* Crease ridge: bright thin line where two cells meet */
                const edge = clamp01(1 - (f2 - f1) * 5);
                /* Fine wrinkle texture inside facets */
                const wr = fbm(u, v, (seed + 733) >>> 0, P * 2, 4, 0.55);
                let val = tone * 0.72 + edge * edge * crease * 0.55
                    + (wr - 0.5) * wrinkle * 0.5
                    - (1 - clamp01(1 - f1 * 1.3)) * 0.08; /* slight cell-center dip */
                h[row + x] = clamp01(val);
            }
        }
        return { height: normalizeHeight(h) };
    }

    /* ==================================================================== *
     * Loop engine: seamlessly looping generators over t in [0,1). Each loop
     * is pure CPU, deterministic, and frame t=1- matches t=0 exactly.
     * ==================================================================== */

    const LOOP_REGISTRY = {
        julia_loop: {
            label: 'Julia Orbit',
            defaults: { span: 3.2, iterations: 96 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const span = clamp(p.span != null ? p.span : 3.2, 0.5, 8);
                const maxIter = Math.round(p.iterations != null ? p.iterations : 96);
                /* c orbits a 0.7885 circle around the main cardioid. */
                const ang = Math.PI * 2 * t;
                const cr = 0.7885 * Math.cos(ang), ci = 0.7885 * Math.sin(ang);
                const rnd = mulberry32(((opts.seed || 0) >>> 0) ^ 0x51A3E7);
                const cx = (rnd() - 0.5) * 0.2, cy = (rnd() - 0.5) * 0.2;
                const inv = span / Math.min(width, height);
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const zr = (x - width / 2) * inv + cx;
                        const zi = (y - height / 2) * inv + cy;
                        h[y * width + x] = clamp01(
                            escapeTime(zr, zi, cr, ci, maxIter) / (maxIter * 0.5));
                    }
                }
                return { height: normalizeHeight(h) };
            }
        },
        mandelbrot_loop: {
            label: 'Mandelbrot Zoom',
            defaults: { centerX: -1.401155, centerY: 0, span: 0.06, R: 4.669202, iterations: 192 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                /* Feigenbaum point c = -1.4011551890920506 + 0i: Mandelbrot
                   period-doubling cascades repeat identically every factor
                   DELTA = 4.66920160910299 (98-99% layer alignment!). */
                const DELTA = 4.66920160910299;
                const logD = Math.log(DELTA);
                const cx = p.centerX != null ? p.centerX : -1.4011551890920506;
                const cy = p.centerY != null ? p.centerY : 0;
                const span = clamp(p.span != null ? p.span : 0.06, 0.0005, 8);
                const R = clamp(p.R != null ? p.R : DELTA, 1.5, 25);
                const baseIter = Math.round(p.iterations != null ? p.iterations : 192);
                const w1 = Math.pow(Math.cos(Math.PI / 2 * t), 2);
                const w2 = Math.pow(Math.sin(Math.PI / 2 * t), 2);
                const layer = (zoom) => {
                    const inv = span / (zoom * Math.min(width, height));
                    const maxIter = Math.min(768, Math.max(64,
                        Math.round(baseIter * Math.pow(2, Math.log(zoom) / logD))));
                    const denom = Math.log2(maxIter + 1);
                    const out = new Float32Array(width * height);
                    for (let y = 0; y < height; y++) {
                        const ci = (y + 0.5 - height / 2) * inv + cy;
                        for (let x = 0; x < width; x++) {
                            const cr = (x + 0.5 - width / 2) * inv + cx;
                            let zr = 0, zi = 0, iter = 0;
                            while (iter < maxIter) {
                                const a = zr * zr, b = zi * zi;
                                if (a + b > 16) break;
                                zi = 2 * zr * zi + ci;
                                zr = a - b + cr;
                                iter++;
                            }
                            /* Interior = 1.0 (continuous with boundary escaping
                               at maxIter); fixed [0.5..1.0] stretch avoids per-frame
                               brightness pumping across the zoom loop. */
                            let v = 1;
                            if (iter < maxIter) {
                                const mag = Math.sqrt(zr * zr + zi * zi);
                                const sm = iter + 1 - Math.log(Math.log(mag)) / Math.LN2;
                                v = sm > 0 ? Math.min(1, Math.log2(sm + 1) / denom) : 0;
                            }
                            out[y * width + x] = clamp01((v - 0.5) * 2);
                        }
                    }
                    return out;
                };
                const A = layer(Math.pow(R, t)), B = layer(Math.pow(R, t - 1));
                const h = new Float32Array(width * height);
                for (let i = 0; i < h.length; i++) h[i] = clamp01(A[i] * w1 + B[i] * w2);
                return { height: h };
            }
        },
        droste_spiral: {
            label: 'Droste Spiral',
            defaults: { sectors: 5, twist: 2.0, scale: 1.6 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const n = Math.max(2, Math.round(p.sectors != null ? p.sectors : 5));
                const twist = p.twist != null ? p.twist : 2.0;
                const k = clamp(p.scale != null ? p.scale : 1.6, 0.25, 8);
                const cx = width / 2, cy = height / 2;
                const inv = 1 / Math.min(width, height);
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const dx = (x - cx) * inv, dy = (y - cy) * inv;
                        const r = Math.sqrt(dx * dx + dy * dy);
                        const a = Math.atan2(dy, dx);
                        /* Log-polar vortex: bands in log(r) march outward;
                           wrap(...,1) makes the frame exactly t-periodic. */
                        const v = wrap(Math.log(r + 1e-9) * k - t, 1);
                        const band = 2 * Math.abs(v - 0.5);
                        /* Dihedral mirror folds: n mirrored angular sectors,
                           spiral-sheared by v so arms twist inward. */
                        const sec = wrap(a * n / (Math.PI * 2), 1);
                        const fold = Math.abs(sec - 0.5) * 2;
                        const sh = wrap(fold + twist * v, 1);
                        const mir = 2 * Math.abs(sh - 0.5);
                        h[y * width + x] = clamp01(0.65 * band + 0.35 * mir);
                    }
                }
                return { height: normalizeHeight(h) };
            }
        },
        burning_ship_loop: {
            label: 'Burning Ship Zoom',
            defaults: { centerX: -1.755, centerY: -0.028, span: 3.0, R: 4, iterations: 48 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const cx = p.centerX != null ? p.centerX : -1.755;
                const cy = p.centerY != null ? p.centerY : -0.028;
                const span = clamp(p.span != null ? p.span : 3.0, 0.5, 8);
                const R = clamp(p.R != null ? p.R : 4, 1.5, 16);
                const maxIter = Math.round(p.iterations != null ? p.iterations : 48);
                /* Burning Ship: z -> (|Re z| + i|Im z|)^2 + c; ship detail below. */
                const escShip = (cr, ci) => {
                    let zr = 0, zi = 0;
                    for (let n = 1; n <= maxIter; n++) {
                        const a = Math.abs(zr), b = Math.abs(zi);
                        zr = a * a - b * b + cr;
                        zi = 2 * a * b + ci;
                        if (zr * zr + zi * zi > 4) return n;
                    }
                    return maxIter;
                };
                /* 2-layer Shepard zoom over R^t and R^(t-1): t -> 1- lands on t=0. */
                const w1 = Math.pow(Math.cos(Math.PI / 2 * t), 2);
                const w2 = Math.pow(Math.sin(Math.PI / 2 * t), 2);
                const layer = (zoom) => {
                    const inv = span / (zoom * Math.min(width, height));
                    const out = new Float32Array(width * height);
                    for (let y = 0; y < height; y++) {
                        for (let x = 0; x < width; x++) {
                            const cr = (x - width / 2) * inv + cx;
                            const ci = (y - height / 2) * inv + cy;
                            out[y * width + x] = escShip(cr, ci) / maxIter;
                        }
                    }
                    return normalizeHeight(out);
                };
                const A = layer(Math.pow(R, t)), B = layer(Math.pow(R, t - 1));
                const h = new Float32Array(width * height);
                for (let i = 0; i < h.length; i++) h[i] = clamp01(A[i] * w1 + B[i] * w2);
                return { height: normalizeHeight(h) };
            }
        },
        newton_loop: {
            label: 'Newton Roots',
            defaults: { power: 4, iterations: 24, span: 3.4 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const pw = Math.max(3, Math.min(6, Math.round(p.power != null ? p.power : 4)));
                const baseIter = Math.round(p.iterations != null ? p.iterations : 24);
                const span = clamp(p.span != null ? p.span : 3.4, 0.5, 8);
                const maxIter = Math.max(8, baseIter + Math.round(6 * Math.cos(Math.PI * 2 * t)));
                const inv = span / Math.min(width, height);
                const ipow = (xr, xi, n2) => {
                    let ar = 1, ai = 0;
                    for (let k = 0; k < n2; k++) {
                        const rr = ar * xr - ai * xi, ri = ar * xi + ai * xr;
                        ar = rr; ai = ri;
                    }
                    return [ar, ai];
                };
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        let zr = (x - width / 2) * inv, zi = (y - height / 2) * inv;
                        let n = 0;
                        /* Newton step for z^p - 1: z' = ((p-1)z^p + 1) / (p*z^(p-1)). */
                        while (n < maxIter) {
                            const zp = ipow(zr, zi, pw);
                            if ((zp[0] - 1) * (zp[0] - 1) + zp[1] * zp[1] < 1e-10) break;
                            const zm = ipow(zr, zi, pw - 1);
                            const dr = pw * zm[0], di = pw * zm[1], dd = dr * dr + di * di;
                            if (dd < 1e-30) break;
                            const fr = (pw - 1) * zp[0] + 1, fi = pw * zp[1];
                            const nx = (fr * dr + fi * di) / dd, ny = (fi * dr - fr * di) / dd;
                            zr = nx; zi = ny;
                            n++;
                        }
                        /* Root phase sweeps one turn per loop; -t keeps t=1- === t=0. */
                        const ph = wrap(Math.atan2(zi, zr) / (Math.PI * 2) - t, 1);
                        h[y * width + x] = clamp01(0.75 * (n / maxIter) + 0.25 * ph);
                    }
                }
                return { height: normalizeHeight(h) };
            }
        },
        multibrot_loop: {
            label: 'Multibrot & Tricorn',
            defaults: { power: 3, tricorn: 0, iterations: 64, span: 3.2 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const d = Math.max(2, Math.min(5, Math.round(p.power != null ? p.power : 3)));
                const tric = p.tricorn ? 1 : 0;
                const maxIter = Math.round(p.iterations != null ? p.iterations : 64);
                const span = clamp(p.span != null ? p.span : 3.2, 0.5, 8);
                const ang = Math.PI * 2 * t;
                const cr = 0.75 * Math.cos(ang), ci = 0.75 * Math.sin(ang);
                const inv = span / Math.min(width, height);
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        /* Julia-style z^d + c(tt); tricorn conjugates zi -> -zi each step. */
                        let zr = (x - width / 2) * inv, zi = (y - height / 2) * inv;
                        let esc = maxIter;
                        for (let n = 0; n < maxIter; n++) {
                            if (tric) zi = -zi;
                            let ar = zr, ai = zi;
                            for (let k = 1; k < d; k++) {
                                const rr = ar * zr - ai * zi, ri = ar * zi + ai * zr;
                                ar = rr; ai = ri;
                            }
                            zr = ar + cr; zi = ai + ci;
                            if (zr * zr + zi * zi > 4) { esc = n + 1; break; }
                        }
                        h[y * width + x] = esc / maxIter;
                    }
                }
                return { height: normalizeHeight(h) };
            }
        },
        hyperbolic_kaleido: {
            label: 'Hyperbolic Kaleidoscope',
            defaults: { folds: 6, rings: 8, span: 4.0 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const N = Math.max(2, Math.min(12, Math.round(p.folds != null ? p.folds : 6)));
                const rings = Math.max(2, Math.min(16, Math.round(p.rings != null ? p.rings : 8)));
                const span = clamp(p.span != null ? p.span : 4.0, 0.5, 8);
                const inv = span / Math.min(width, height);
                const wedge = Math.PI / N;
                /* Rings advance with -2*PI*t: exactly 2*pi-periodic in t. */
                const phase = -Math.PI * 2 * t;
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const zr = (x - width / 2) * inv, zi = (y - height / 2) * inv;
                        /* Dihedral mirror fold into the 2*pi/N wedge. */
                        let a = Math.atan2(zi, zr) % (2 * wedge);
                        if (a < 0) a += 2 * wedge;
                        if (a > wedge) a = 2 * wedge - a;
                        /* Hyperbolic tunnel depth: atanh on clamped radius. */
                        const r = Math.sqrt(zr * zr + zi * zi) * (2 / span);
                        const rc = clamp(r, 0, 0.985);
                        const tu = 0.5 + 0.5 * Math.sin(rings * Math.PI * Math.atanh(rc) + phase);
                        h[y * width + x] = clamp01(0.7 * tu + 0.3 * (a / wedge));
                    }
                }
                return { height: normalizeHeight(h) };
            }
        },
        moire_plasma: {
            label: 'Moiré Plasma',
            defaults: { emitters: 4, freq: 6, span: 3.5 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const E = Math.max(3, Math.min(5, Math.round(p.emitters != null ? p.emitters : 4)));
                const freq = Math.max(2, Math.min(14, Math.round(p.freq != null ? p.freq : 6)));
                const span = clamp(p.span != null ? p.span : 3.5, 0.5, 8);
                const inv = span / Math.min(width, height);
                const ang = Math.PI * 2 * t;
                /* Emitters orbit on integer multiples of 2*PI*t: exact period. */
                const exs = new Float64Array(E), eys = new Float64Array(E);
                for (let k = 0; k < E; k++) {
                    const a = (k + 1) * ang;
                    exs[k] = 0.6 * Math.sin(a);
                    eys[k] = 0.6 * Math.sin(a + Math.PI / 3);
                }
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const zr = (x - width / 2) * inv, zi = (y - height / 2) * inv;
                        let v = 0;
                        for (let k = 0; k < E; k++) {
                            const dx = zr - exs[k], dy = zi - eys[k];
                            v += Math.sin(freq * Math.sqrt(dx * dx + dy * dy));
                        }
                        h[y * width + x] = clamp01(0.5 + 0.5 * (v / E));
                    }
                }
                return { height: normalizeHeight(h) };
            }
        },
        inversion_loop: {
            label: 'Circle Inversion',
            defaults: { iters: 6, radius: 1.1, orbit: 0.5, span: 3.2 },
            compute(opts) {
                const width = Math.max(1, Math.round(opts.width));
                const height = Math.max(1, Math.round(opts.height));
                const t = wrap(Number(opts.t) || 0, 1);
                const p = opts.params || {};
                const E = Math.max(2, Math.min(10, Math.round(p.iters != null ? p.iters : 6)));
                const R = clamp(p.radius != null ? p.radius : 1.1, 0.4, 3);
                const C = clamp(p.orbit != null ? p.orbit : 0.5, 0.1, 2);
                const span = clamp(p.span != null ? p.span : 3.2, 0.5, 8);
                const inv = span / Math.min(width, height);
                const R2 = R * R;
                const h = new Float32Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        /* Fold center orbits on 2*PI*tt; each inversion step
                           advances it along the orbit (a fixed center makes
                           the inversion an involution, so it must move). */
                        let zr = (x - width / 2) * inv, zi = (y - height / 2) * inv;
                        let minD = 1e9;
                        for (let k = 0; k < E; k++) {
                            const a = Math.PI * 2 * (t + k / (2 * E));
                            const cx = C * Math.cos(a), cy = C * Math.sin(a);
                            const wr = zr - cx, wi = zi - cy;
                            const d2 = wr * wr + wi * wi;
                            if (d2 < minD) minD = Math.sqrt(d2);
                            if (d2 < 1e-30) break;
                            const s = R2 / d2;
                            zr = s * wr + cx; zi = s * wi + cy;
                        }
                        /* Shade by closest approach to the fold center. */
                        h[y * width + x] = clamp01(0.5 + 0.5 * Math.cos(5 * minD));
                    }
                }
                return { height: normalizeHeight(h) };
            }
        }
    };

    /* generateLoop — dispatch by type; unknown types fall back to julia_loop.
       opts: { width, height, seed, type, t, params }. Merges loop defaults. */
    function generateLoop(opts) {
        const o = Object.assign({ t: 0, params: {} }, opts || {});
        const def = LOOP_REGISTRY[o.type] || LOOP_REGISTRY.julia_loop;
        o.params = Object.assign({}, def.defaults, o.params || {});
        return def.compute(o);
    }
    /* ==================================================================== *
     * 8. Gray-Scott reaction-diffusion generator (VERBATIM §3)
     *    Update : abb = a*b*b
     *             nextA = clamp01(a + (D_A*lapA - abb + f*(1-a)) * dt)
     *             nextB = clamp01(b + (D_B*lapB + abb - (k+f)*b) * dt)
     *    Kernel : [ .05 .20 .05 / .20 -1 .20 / .05 .20 .05 ] wrapping 3x3
     *    Seeding: A=1, B=0 everywhere; 8-14 random disks with B=1, A=0.5
     * ==================================================================== */

    const RD_DEFAULTS = { D_A: 1.0, D_B: 0.5, f: 0.055, k: 0.062, dt: 1.0 };

    const RD_PRESETS = {
        coral: { f: 0.0545, k: 0.0620 },
        mitosis: { f: 0.0367, k: 0.0649 },
        spots: { f: 0.0300, k: 0.0620 },
        maze: { f: 0.0290, k: 0.0570 },
        worms: { f: 0.0780, k: 0.0610 }
    };

    /* params: { tiles(unused), preset, f, k, dt, steps, disks, seed }
       Returns { height } where height = B channel of the reaction field. */
    function generateReaction(opts) {
        const width = opts.width, height = opts.height;
        const n = width * height;
        const seed = opts.seed >>> 0;
        const preset = RD_PRESETS[opts.preset] || RD_PRESETS.coral;
        const f = opts.f != null ? opts.f : preset.f;
        const k = opts.k != null ? opts.k : preset.k;
        const D_A = RD_DEFAULTS.D_A, D_B = RD_DEFAULTS.D_B, dt = RD_DEFAULTS.dt;
        const steps = Math.max(1, Math.round(opts.steps));
        const disks = Math.round(clamp(opts.disks != null ? opts.disks : 10, 8, 14));

        let A = new Float32Array(n);
        let B = new Float32Array(n);
        A.fill(1.0);
        B.fill(0.0);

        /* Seed 8-14 small random disks: B = 1.0, A = 0.5 */
        const rand = mulberry32(seed);
        const maxR = Math.max(2, Math.round(Math.min(width, height) / 10));
        for (let d = 0; d < disks; d++) {
            const cx = Math.floor(rand() * width);
            const cy = Math.floor(rand() * height);
            const r = 1 + Math.floor(rand() * maxR);
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (dx * dx + dy * dy <= r * r) {
                        const idx = wrap(cy + dy, height) * width + wrap(cx + dx, width);
                        B[idx] = 1.0;
                        A[idx] = 0.5;
                    }
                }
            }
        }

        /* Wrapping 3x3 Laplacian, weights verbatim from FORMULAS.md */
        let A2 = new Float32Array(n);
        let B2 = new Float32Array(n);
        for (let s = 0; s < steps; s++) {
            for (let y = 0; y < height; y++) {
                const ym = wrap(y - 1, height) * width;
                const y0 = y * width;
                const yp = wrap(y + 1, height) * width;
                for (let x = 0; x < width; x++) {
                    const xm = wrap(x - 1, width);
                    const xp = wrap(x + 1, width);
                    const c = y0 + x;
                    const a = A[c], b = B[c];
                    const lapA =
                        0.05 * (A[ym + xm] + A[ym + xp] + A[yp + xm] + A[yp + xp]) +
                        0.20 * (A[y0 + xm] + A[y0 + xp] + A[ym + x] + A[yp + x]) -
                        1.00 * a;
                    const lapB =
                        0.05 * (B[ym + xm] + B[ym + xp] + B[yp + xm] + B[yp + xp]) +
                        0.20 * (B[y0 + xm] + B[y0 + xp] + B[ym + x] + B[yp + x]) -
                        1.00 * b;
                    const abb = a * b * b;
                    A2[c] = clamp01(a + (D_A * lapA - abb + f * (1.0 - a)) * dt);
                    B2[c] = clamp01(b + (D_B * lapB + abb - (k + f) * b) * dt);
                }
            }
            const tA = A; A = A2; A2 = tA;
            const tB = B; B = B2; B2 = tB;
        }
        return { height: normalizeHeight(B) };
    }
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
    /* ==================================================================== *
     * 11. PBR map generation from the height field
     *     heightToNormal   : Sobel gradient -> tangent-space normal (RGBA)
     *     heightToRoughness: height ramp (RGBA grayscale)
     *     heightToAO       : cavity/occlusion from wrapped box blur (RGBA)
     * ==================================================================== */

    /* Separable wrapped box blur, radius r >= 1. Returns Float32Array. */
    function boxBlurWrap(src, width, height, r) {
        const n = width * height;
        const tmp = new Float32Array(n);
        const win = 2 * r + 1;
        for (let y = 0; y < height; y++) {
            const row = y * width;
            let sum = 0;
            for (let dx = -r; dx <= r; dx++) sum += src[row + wrap(dx, width)];
            for (let x = 0; x < width; x++) {
                tmp[row + x] = sum / win;
                sum += src[row + wrap(x + r + 1, width)] - src[row + wrap(x - r, width)];
            }
        }
        const out = new Float32Array(n);
        for (let x = 0; x < width; x++) {
            let sum = 0;
            for (let dy = -r; dy <= r; dy++) sum += tmp[wrap(dy, height) * width + x];
            for (let y = 0; y < height; y++) {
                out[y * width + x] = sum / win;
                sum += tmp[wrap(y + r + 1, height) * width + x] - tmp[wrap(y - r, height) * width + x];
            }
        }
        return out;
    }

    /* Sobel -> normal map bytes. Convention: image y grows downward,
       N = normalize(-gx*s, -gy*s, 1)  (DirectX-style green channel). */
    function heightToNormal(heightBuf, width, height, strength) {
        const n = width * height;
        const rgba = new Uint8ClampedArray(4 * n);
        const s = strength;
        for (let y = 0; y < height; y++) {
            const ym = wrap(y - 1, height) * width;
            const y0 = y * width;
            const yp = wrap(y + 1, height) * width;
            for (let x = 0; x < width; x++) {
                const xm = wrap(x - 1, width);
                const xp = wrap(x + 1, width);
                const tl = heightBuf[ym + xm], t = heightBuf[ym + x], tr = heightBuf[ym + xp];
                const ml = heightBuf[y0 + xm], mr = heightBuf[y0 + xp];
                const bl = heightBuf[yp + xm], b = heightBuf[yp + x], br = heightBuf[yp + xp];
                const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
                const gy = (bl + 2 * b + br) - (tl + 2 * t + tr);
                let nx = -gx * s, ny = -gy * s;
                const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
                nx *= inv; ny *= inv;
                const nz = inv;
                const i4 = (y0 + x) * 4;
                rgba[i4] = (nx * 0.5 + 0.5) * 255;
                rgba[i4 + 1] = (ny * 0.5 + 0.5) * 255;
                rgba[i4 + 2] = (nz * 0.5 + 0.5) * 255;
                rgba[i4 + 3] = 255;
            }
        }
        return rgba;
    }

    /* Roughness ramp: valleys rough (roughHi), peaks smooth (roughLo). */
    function heightToRoughness(heightBuf, width, height, roughLo, roughHi) {
        const n = width * height;
        const rgba = new Uint8ClampedArray(4 * n);
        const lo = clamp01(roughLo), hi = clamp01(roughHi);
        for (let p = 0; p < n; p++) {
            const rough = lerp(hi, lo, clamp01(heightBuf[p]));
            const v = rough * 255;
            const i4 = p * 4;
            rgba[i4] = v;
            rgba[i4 + 1] = v;
            rgba[i4 + 2] = v;
            rgba[i4 + 3] = 255;
        }
        return rgba;
    }

    /* AO from cavity: pixels lower than their blurred neighborhood darken. */
    function heightToAO(heightBuf, width, height, radius, strength) {
        const n = width * height;
        const rgba = new Uint8ClampedArray(4 * n);
        const r = Math.max(1, Math.round(radius));
        const blurred = boxBlurWrap(heightBuf, width, height, r);
        const s = strength;
        for (let p = 0; p < n; p++) {
            const cavity = Math.max(0, blurred[p] - heightBuf[p]);
            const ao = clamp01(1 - cavity * s * 6);
            const v = ao * 255;
            const i4 = p * 4;
            rgba[i4] = v;
            rgba[i4 + 1] = v;
            rgba[i4 + 2] = v;
            rgba[i4 + 3] = 255;
        }
        return rgba;
    }

    /* Build the full PBR set from a render result.
       opts: { normalStrength, roughLo, roughHi, aoRadius, aoStrength }
       Returns { albedo, heightMap, normal, roughness, ao } (all RGBA bytes). */
    function buildPbrSet(result, opts) {
        opts = opts || {};
        const width = result.width;
        const heightBuf = result.heightField;       /* Float32Array height field */
        const height = Math.round(heightBuf.length / width);
        const n = width * height;
        const heightMap = new Uint8ClampedArray(4 * n);
        for (let p = 0; p < n; p++) {
            const v = clamp01(heightBuf[p]) * 255;
            const i4 = p * 4;
            heightMap[i4] = v;
            heightMap[i4 + 1] = v;
            heightMap[i4 + 2] = v;
            heightMap[i4 + 3] = 255;
        }
        return {
            albedo: result.rgba,
            heightMap: heightMap,
            normal: heightToNormal(
                heightBuf, width, height,
                opts.normalStrength != null ? opts.normalStrength : 2),
            roughness: heightToRoughness(
                heightBuf, width, height,
                opts.roughLo != null ? opts.roughLo : 0.35,
                opts.roughHi != null ? opts.roughHi : 0.95),
            ao: heightToAO(
                heightBuf, width, height,
                opts.aoRadius != null ? opts.aoRadius : 3,
                opts.aoStrength != null ? opts.aoStrength : 1)
        };
    }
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
