/* ---------------------------------------------------------------- *
 * 6. Post-effects + PBR maps run on 64x64 and 50x37
 * ---------------------------------------------------------------- */
for (const size of [[64, 64], [50, 37]]) {
    const w = size[0], h = size[1];
    const recipe = {
        seed: 777, width: w, height: h, tiles: 3,
        generator: { type: 'fbm', tiles: 3, octaves: 4, gain: 0.5 },
        palette: { kind: 'builtin', name: 'thermal' },
        dither: { mode: 'gilbert', ratio: 16, queue: 16, strength: 0.5 },
        effects: {
            emboss: { on: true, value: 0.5 },
            gamma: { on: true, value: 1.3 },
            contrast: { on: true, value: 1.2 },
            saturation: { on: true, value: 1.4 },
            posterize: { on: true, value: 6 }
        }
    };
    let res;
    try {
        res = F.renderRecipe(recipe);
    } catch (err) {
        check('renderRecipe all-effects ' + w + 'x' + h, false, String(err));
        continue;
    }
    check('renderRecipe all-effects ' + w + 'x' + h + ': rgba length',
        res.rgba.length === 4 * w * h);
    check('renderRecipe all-effects ' + w + 'x' + h + ': numeric dims match recipe',
        typeof res.height === 'number' && res.width === w && res.height === h,
        'got ' + res.width + 'x' + res.height);
    check('renderRecipe all-effects ' + w + 'x' + h + ': heightField length',
        res.heightField.length === w * h);
    let alphaOk = true, bytesOk = true;
    for (let p = 0; p < w * h; p++) {
        if (res.rgba[p * 4 + 3] !== 255) alphaOk = false;
        for (let c = 0; c < 3; c++) {
            const v = res.rgba[p * 4 + c];
            if (v < 0 || v > 255) bytesOk = false;
        }
    }
    check('renderRecipe all-effects: alpha 255', alphaOk);
    check('renderRecipe all-effects: bytes in range', bytesOk);

    let pbr;
    try {
        pbr = F.buildPbrSet(res, {
            normalStrength: 2, roughLo: 0.35, roughHi: 0.95,
            aoRadius: 3, aoStrength: 1
        });
    } catch (err) {
        check('buildPbrSet ' + w + 'x' + h, false, String(err));
        continue;
    }
    const maps = ['albedo', 'heightMap', 'normal', 'roughness', 'ao'];
    for (const m of maps) {
        check('buildPbrSet has ' + m + ' ' + w + 'x' + h,
            pbr[m] && pbr[m].length === 4 * w * h);
    }
    let normalRangeOk = true;
    for (let p = 0; p < w * h; p++) {
        for (let c = 0; c < 3; c++) {
            const v = pbr.normal[p * 4 + c];
            if (v < 0 || v > 255) normalRangeOk = false;
        }
        /* blue channel (z) must be dominant-ish: encoded nz >= 0.5*255 */
        if (pbr.normal[p * 4 + 2] < 127) normalRangeOk = false;
    }
    check('buildPbrSet normal sane ' + w + 'x' + h, normalRangeOk);
}
