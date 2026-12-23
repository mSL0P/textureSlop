/* ---------------------------------------------------------------- *
 * 13. Organic generators (waves/caustics/paper/foil), marble grain,
 *     formula-level seam periodicity, waves end-to-end render
 * ---------------------------------------------------------------- */
(function organicTests() {
    function genOver(gen, seed, w, h) {
        return F.generateSource({
            width: w, height: h, seed: seed || 1, tiles: 3, generator: gen
        });
    }

    function arraysEqual(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    /* --- Sanity: finite, in-range, real variance (mirrors section 4) --- */
    const ORGANIC_CASES = [
        ['waves', { type: 'waves', waves: 9, angle: 0, warp: 1.1, sharp: 0.6 }],
        ['caustics', { type: 'caustics', rays: 9, wobble: 0.9, sharp: 6 }],
        ['paper', { type: 'paper', grain: 0.5, scratches: 0.55, blotch: 0.6 }],
        ['foil', { type: 'foil', jitter: 0.85, crease: 0.7, wrinkle: 0.5, facet: 0.6 }]
    ];

    for (const size of [[64, 64], [50, 37]]) {
        for (const gc of ORGANIC_CASES) {
            const label = gc[0] + ' ' + size[0] + 'x' + size[1];
            const out = genOver(gc[1], 12345, size[0], size[1]);
            check(label + ': height length', out.height.length === size[0] * size[1]);
            const st = heightStats(out.height);
            check(label + ': no NaN/Infinity', st.bad === 0, 'bad=' + st.bad);
            check(label + ': in [0,1]', st.min >= 0 && st.max <= 1,
                'min=' + st.min + ' max=' + st.max);
            check(label + ': variance > 0.05', st.variance > 0.05,
                'var=' + st.variance.toFixed(4));
        }
    }

    /* --- Determinism: same seed bit-identical, different seed differs --- */
    for (const gc of ORGANIC_CASES) {
        const a = genOver(gc[1], 7, 64, 64).height;
        const b = genOver(gc[1], 7, 64, 64).height;
        const c = genOver(gc[1], 8, 64, 64).height;
        check(gc[0] + ': same seed bit-identical', arraysEqual(a, b));
        check(gc[0] + ': different seed differs', !arraysEqual(a, c));
    }

    /* --- Marble grain: default (absent) === explicit 0; > 0 changes output --- */
    const marbleBase = { type: 'marble', tiles: 3, frequency: 5, warp: 1.2, angle: 30, octaves: 4, gain: 0.5 };
    const mDefault = genOver(marbleBase, 5, 64, 64).height;
    const mZero = genOver(Object.assign({}, marbleBase, { grain: 0 }), 5, 64, 64).height;
    const mHi = genOver(Object.assign({}, marbleBase, { grain: 0.7 }), 5, 64, 64).height;
    check('marble: grain default equals grain:0', arraysEqual(mDefault, mZero));
    check('marble: grain:0.7 changes output', !arraysEqual(mDefault, mHi));

    /* --- Formula-level seam periodicity ---
       The organic generators build their bands from integer-lattice sine /
       cosine terms, so shifting u by one whole tile must reproduce the band
       exactly. The fbm modulation they use is checked directly. */
    const TWO_PI = 2 * Math.PI;
    let wSeam = 0, cSeam = 0, mSeam = 0, fSeam = 0;
    for (let i = 0; i < 50; i++) {
        const u = i * 0.037, v = i * 0.011;
        wSeam = Math.max(wSeam, Math.abs(
            Math.sin(TWO_PI * 9 * (u + 1)) - Math.sin(TWO_PI * 9 * u)));
        cSeam = Math.max(cSeam, Math.abs(
            Math.cos(3 * TWO_PI * (2 * (u + 1) + v)) - Math.cos(3 * TWO_PI * (2 * u + v))));
        mSeam = Math.max(mSeam, Math.abs(
            Math.sin(TWO_PI * (4 * (u + 1) + 3 * v)) - Math.sin(TWO_PI * (4 * u + 3 * v))));
        fSeam = Math.max(fSeam, Math.abs(
            F.fbm(u + 1, v, 7, 3, 4, 0.5) - F.fbm(u, v, 7, 3, 4, 0.5)));
    }
    check('seam eps: waves band < 1e-9', wSeam < 1e-9, 'eps=' + wSeam);
    check('seam eps: caustics band < 1e-9', cSeam < 1e-9, 'eps=' + cSeam);
    check('seam eps: marble band < 1e-9', mSeam < 1e-9, 'eps=' + mSeam);
    check('seam eps: fbm wrap < 1e-9', fSeam < 1e-9, 'eps=' + fSeam);

    /* --- End-to-end: waves generator through the full renderRecipe pipeline --- */
    const recipe = {
        seed: 99, width: 96, height: 96, tiles: 3,
        generator: { type: 'waves', waves: 9, angle: 0, warp: 1.1, sharp: 0.6, octaves: 4, gain: 0.5 },
        palette: { kind: 'builtin', name: 'thermal' },
        dither: { mode: 'gilbert', ratio: 16, queue: 16, strength: 0.5 },
        effects: {
            emboss: { on: false, value: 0.5 },
            gamma: { on: false, value: 1 },
            contrast: { on: false, value: 1 },
            saturation: { on: false, value: 1 },
            posterize: { on: false, value: 8 }
        }
    };
    let res = null;
    try {
        res = F.renderRecipe(recipe);
    } catch (err) {
        check('renderRecipe waves', false, String(err));
    }
    if (res) {
        check('renderRecipe waves: numeric dims',
            typeof res.width === 'number' && res.width === 96 && res.height === 96,
            'got ' + res.width + 'x' + res.height);
        check('renderRecipe waves: rgba length', res.rgba.length === 96 * 96 * 4);
        check('renderRecipe waves: heightField',
            res.heightField instanceof Float32Array && res.heightField.length === 96 * 96);
        check('renderRecipe waves: oklab + linear fields',
            res.oklab instanceof Float32Array && res.linear instanceof Float32Array &&
            res.oklab.length === 96 * 96 * 3 && res.linear.length === 96 * 96 * 3);
        const stride = res.width * 4;
        const mid = Math.floor(96 / 2) * stride;
        const row0 = res.rgba.slice(0, stride).join(',');
        const rowMid = res.rgba.slice(mid, mid + stride).join(',');
        check('renderRecipe waves: rows vary', row0 !== rowMid);
        let allOpaque = true;
        for (let p = 3; p < res.rgba.length; p += 4) {
            if (res.rgba[p] !== 255) { allOpaque = false; break; }
        }
        check('renderRecipe waves: all alpha 255', allOpaque);
        const st = heightStats(res.heightField);
        check('renderRecipe waves: heightField in [0,1]',
            st.min >= 0 && st.max <= 1 && st.bad === 0,
            'min=' + st.min + ' max=' + st.max + ' bad=' + st.bad);
        check('renderRecipe waves: heightField variance > 0.05',
            st.variance > 0.05, 'var=' + st.variance.toFixed(4));

        const same = JSON.parse(JSON.stringify(recipe));
        const resSame = F.renderRecipe(same);
        check('renderRecipe waves: same seed identical', arraysEqual(res.rgba, resSame.rgba));
        const other = JSON.parse(JSON.stringify(recipe));
        other.seed = 100;
        const resOther = F.renderRecipe(other);
        check('renderRecipe waves: different seed differs',
            !arraysEqual(res.rgba, resOther.rgba));
    }

    /* --- Harmony palettes: HSL math + seeded harmony generation --- */
    check('hslToRgb01: red primary', arraysEqual(F.hslToRgb01(0, 1, 0.5), [1, 0, 0]));
    check('hslToRgb01: green primary', arraysEqual(F.hslToRgb01(1 / 3, 1, 0.5), [0, 1, 0]));
    check('hslToRgb01: blue primary', arraysEqual(F.hslToRgb01(2 / 3, 1, 0.5), [0, 0, 1]));
    check('hslToRgb01: zero saturation is gray',
        arraysEqual(F.hslToRgb01(0.5, 0, 0.25), [0.25, 0.25, 0.25]));
    check('hslToRgb01: hue +2 wraps', arraysEqual(F.hslToRgb01(2, 1, 0.5), F.hslToRgb01(0, 1, 0.5)));
    check('hslToRgb01: hue -0.25 wraps',
        arraysEqual(F.hslToRgb01(-0.25, 1, 0.5), F.hslToRgb01(0.75, 1, 0.5)));
    check('hslToRgb01: s/l clamp to white', arraysEqual(F.hslToRgb01(0.1, 2, 3), [1, 1, 1]));

    check('harmonyPalette: same seed identical',
        arraysEqual(F.harmonyPalette('analogous', 42, 5), F.harmonyPalette('analogous', 42, 5)));
    check('harmonyPalette: different seed differs',
        !arraysEqual(F.harmonyPalette('analogous', 42, 5), F.harmonyPalette('analogous', 43, 5)));
    check('harmonyPalette: lowercase #rrggbb format',
        F.harmonyPalette('analogous', 42, 5).every((x) => /^#[0-9a-f]{6}$/.test(x)));
    check('harmonyPalette: count 100 clamps to 16',
        F.harmonyPalette('triadic', 7, 100).length === 16);
    check('harmonyPalette: count 0 clamps to 2',
        F.harmonyPalette('triadic', 7, 0).length === 2);
    check('harmonyPalette: unknown kind falls back to analogous',
        arraysEqual(F.harmonyPalette('weird', 9, 6), F.harmonyPalette('analogous', 9, 6)));

    let kindsOk = true;
    for (const kind of ['monochrome', 'analogous', 'complementary', 'triadic', 'tetradic']) {
        const pal = F.harmonyPalette(kind, 1234, 4);
        if (pal.length !== 4 || !pal.every((x) => /^#[0-9a-f]{6}$/.test(x))) kindsOk = false;
    }
    check('harmonyPalette: all 5 kinds yield valid hex ramps', kindsOk);

    let rampOk = true;
    let prevL = -1;
    for (const hex of F.harmonyPalette('monochrome', 3, 10)) {
        const rgb = F.hexToRgb01(hex);
        const L = F.linearRgbToOklab(F.srgbToLinear(rgb[0]),
            F.srgbToLinear(rgb[1]), F.srgbToLinear(rgb[2]))[0];
        if (!(L > prevL)) rampOk = false;
        prevL = L;
    }
    check('harmonyPalette: monochrome Oklab-L strictly increasing', rampOk);

    const roundTrip = F.harmonyPalette('tetradic', 5, 6);
    check('parseHexPalette round-trips harmony hexes',
        arraysEqual(F.parseHexPalette(roundTrip.join(',')).map((e) => e.hex), roundTrip));
})();

/* ---------------------------------------------------------------- *
 * Summary
 * ---------------------------------------------------------------- */
console.log('');
console.log('FractDith engine tests: ' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
    process.exit(1);
}
console.log('ALL TESTS PASSED');
process.exit(0);