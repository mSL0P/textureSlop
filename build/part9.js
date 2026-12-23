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