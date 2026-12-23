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