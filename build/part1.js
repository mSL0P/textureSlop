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