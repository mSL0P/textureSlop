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
