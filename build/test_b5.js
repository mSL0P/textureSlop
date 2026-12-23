/* ---------------------------------------------------------------- *
 * 7. Determinism: identical seeds -> bit-for-bit identical output
 * ---------------------------------------------------------------- */
{
    const recipe = {
        seed: 20261218, width: 64, height: 64, tiles: 4,
        generator: { type: 'domainwarp', tiles: 4, warp: 1.1, octaves: 4, gain: 0.5 },
        palette: { kind: 'builtin', name: 'cyber_acid' },
        dither: { mode: 'hilbert', ratio: 12, queue: 12, strength: 0.5 },
        effects: {
            emboss: { on: true, value: 0.4 },
            gamma: { on: false, value: 1 },
            contrast: { on: true, value: 1.1 },
            saturation: { on: false, value: 1 },
            posterize: { on: false, value: 8 }
        }
    };
    const a = F.renderRecipe(recipe);
    const b = F.renderRecipe(JSON.parse(JSON.stringify(recipe)));
    let same = a.rgba.length === b.rgba.length;
    for (let i = 0; same && i < a.rgba.length; i++) {
        if (a.rgba[i] !== b.rgba[i]) same = false;
    }
    check('renderRecipe deterministic (bytes identical)', same);

    /* height determinism too */
    let hSame = a.heightField.length === b.heightField.length;
    for (let i = 0; hSame && i < a.heightField.length; i++) {
        if (a.heightField[i] !== b.heightField[i]) hSame = false;
    }
    check('renderRecipe deterministic (height identical)', hSame);

    /* different seed -> different output (sanity, not required but cheap) */
    const recipe2 = JSON.parse(JSON.stringify(recipe));
    recipe2.seed = 20261219;
    const c = F.renderRecipe(recipe2);
    let diff = false;
    for (let i = 0; i < a.rgba.length; i++) {
        if (a.rgba[i] !== c.rgba[i]) { diff = true; break; }
    }
    check('different seed changes output', diff);
}

/* ---------------------------------------------------------------- *
 * 8. randomizeRecipe: deterministic, valid, renders
 * ---------------------------------------------------------------- */
{
    const r1 = F.randomizeRecipe(4242);
    const r2 = F.randomizeRecipe(4242);
    check('randomizeRecipe deterministic JSON',
        JSON.stringify(r1) === JSON.stringify(r2));
    const genTypes = ['fbm', 'domainwarp', 'voronoi', 'reaction', 'bricks', 'marble',
        'waves', 'caustics', 'paper', 'foil'];
    check('randomizeRecipe valid generator type',
        genTypes.indexOf(r1.generator.type) >= 0, r1.generator.type);
    check('randomizeRecipe valid dither mode',
        DITHER_MODES.indexOf(r1.dither.mode) >= 0, r1.dither.mode);
    check('randomizeRecipe seed preserved', r1.seed === 4242);
    let res;
    try {
        /* shrink resolution so reaction randomization stays fast in tests */
        const small = JSON.parse(JSON.stringify(r1));
        small.width = 64;
        small.height = 64;
        if (small.generator.type === 'reaction') small.generator.steps = 300;
        res = F.renderRecipe(small);
    } catch (err) {
        check('randomizeRecipe render', false, String(err));
        res = null;
    }
    if (res) {
        check('randomizeRecipe render rgba length',
            res.rgba.length === 4 * 64 * 64);
    }
}
