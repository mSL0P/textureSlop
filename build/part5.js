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