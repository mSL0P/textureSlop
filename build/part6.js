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