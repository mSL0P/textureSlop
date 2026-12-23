/* customImageSource */
{
    const w = 8, h = 4;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) {
        rgba[p * 4] = (p * 37) % 256;
        rgba[p * 4 + 1] = (p * 91) % 256;
        rgba[p * 4 + 2] = (p * 13) % 256;
        rgba[p * 4 + 3] = 255;
    }
    const src = F.customImageSource(rgba, w, h);
    check('customImageSource hasColor', src.hasColor === true);
    check('customImageSource linear length', src.linearRgb.length === 3 * w * h);
    check('customImageSource height length', src.height.length === w * h);
    const st = heightStats(src.height);
    check('customImageSource height finite', st.bad === 0);
    check('customImageSource height in [0,1]', st.min >= 0 && st.max <= 1);
}

/* Palette extraction + ramp */
{
    const w = 32, h = 32;
    const lin = new Float32Array(3 * w * h);
    for (let p = 0; p < w * h; p++) {
        lin[p * 3] = (p % 16) / 15;
        lin[p * 3 + 1] = ((p >> 4) % 16) / 15;
        lin[p * 3 + 2] = 1 - lin[p * 3];
    }
    const pal = F.extractPaletteOklab(lin, w, h, 5, 999);
    check('extractPaletteOklab returns k entries', pal.length === 5);
    let okHex = true;
    for (const e of pal) if (!/^#[0-9a-f]{6}$/.test(e.hex)) okHex = false;
    check('extractPaletteOklab hex format', okHex);
    const det1 = F.extractPaletteOklab(lin, w, h, 5, 999);
    const det2 = F.extractPaletteOklab(lin, w, h, 5, 999);
    check('extractPaletteOklab deterministic',
        det1.every((e, i) => e.hex === det2[i].hex));
    const ramp = F.samplePaletteRamp(pal, 0.5);
    check('samplePaletteRamp returns 3 finite channels',
        ramp.length === 3 && ramp.every((c) => Number.isFinite(c) && c >= 0 && c <= 1));
}

/* Noise periodicity (seamlessness): f(u=0) must equal f(u=1-) trend,
   i.e. periodicNoise2D wraps exactly on integer periods. */
{
    let seamOk = true;
    for (let i = 0; i < 50; i++) {
        const y = i * 0.37;
        const a = F.periodicNoise2D(0, y, 8, 42);
        const b = F.periodicNoise2D(8, y, 8, 42);
        if (a !== b) seamOk = false;
    }
    check('periodicNoise2D wraps exactly on period', seamOk);
    let fbmSeam = true;
    for (let i = 0; i < 30; i++) {
        const v = i * 0.11;
        const a = F.fbm(0, v, 7, 4, 5, 0.5);
        const b = F.fbm(4, v, 7, 4, 5, 0.5);
        if (a !== b) fbmSeam = false;
    }
    check('fbm wraps exactly on period', fbmSeam);
}
