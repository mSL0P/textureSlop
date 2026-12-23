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