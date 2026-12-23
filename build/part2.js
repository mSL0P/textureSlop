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