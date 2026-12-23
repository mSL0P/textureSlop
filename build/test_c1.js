/* ---------------------------------------------------------------- *
 * 12. Escape-time fractals: Mandelbrot + Julia generators
 *     The seed deterministically pans/zooms the view (fractalSeedOffsets,
 *     mulberry32 only), so tests assert same-seed bit-identity and
 *     different-seed divergence instead of seed irrelevance.
 * ---------------------------------------------------------------- */
(function fractalTests() {
    const W = 64, H = 64;

    function genOver(gen, seed) {
        return F.generateSource({
            width: W, height: H, seed: seed || 1, tiles: 3, generator: gen
        });
    }

    function identical(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    function zeroFraction(h) {
        let z = 0;
        for (let i = 0; i < h.length; i++) {
            if (h[i] === 0) z++;
        }
        return z / h.length;
    }

    check('exports: generateMandelbrot', typeof F.generateMandelbrot === 'function');
    check('exports: generateJulia', typeof F.generateJulia === 'function');
    check('exports: fractalSeedOffsets', typeof F.fractalSeedOffsets === 'function');

    /* --- fractalSeedOffsets: deterministic + salt independence --- */
    const o1 = F.fractalSeedOffsets(7, 0x51ED5EED);
    const o2 = F.fractalSeedOffsets(7, 0x51ED5EED);
    check('fractalSeedOffsets: same seed identical',
        o1.r1 === o2.r1 && o1.r2 === o2.r2 && o1.r3 === o2.r3);
    const o3 = F.fractalSeedOffsets(8, 0x51ED5EED);
    check('fractalSeedOffsets: different seed differs',
        o1.r1 !== o3.r1 || o1.r2 !== o3.r2 || o1.r3 !== o3.r3);
    const o4 = F.fractalSeedOffsets(7, 0x9E3779B9);
    check('fractalSeedOffsets: salt changes the stream',
        o1.r1 !== o4.r1 || o1.r2 !== o4.r2 || o1.r3 !== o4.r3);
    check('fractalSeedOffsets: values in [0,1)',
        o1.r1 >= 0 && o1.r1 < 1 && o1.r2 >= 0 && o1.r2 < 1 && o1.r3 >= 0 && o1.r3 < 1);

    /* --- Mandelbrot geometry --- */
    const mbParams = { type: 'mandelbrot', zoom: 1.75, centerX: -0.75, centerY: 0, iterations: 128 };
    const mb = genOver(mbParams, 1);
    check('mandelbrot: height length', mb.height.length === W * H);
    const stM = heightStats(mb.height);
    check('mandelbrot: no NaN/Infinity', stM.bad === 0, 'bad=' + stM.bad);
    check('mandelbrot: in [0,1]', stM.min >= 0 && stM.max <= 1,
        'min=' + stM.min + ' max=' + stM.max);
    /* normalizeHeight guarantees min === 0, so the meaningful interior proxy
       is the fraction of exactly-zero pixels (empirically ~12% here). */
    const zfM = zeroFraction(mb.height);
    check('mandelbrot: interior fraction > 1% (non-vacuous)',
        zfM > 0.01, 'zero fraction=' + zfM.toFixed(4));
    check('mandelbrot: exterior bands present', stM.max > 0, 'max=' + stM.max);

    /* determinism: identical params + identical seed -> identical buffer */
    const mb2 = genOver(mbParams, 1);
    check('mandelbrot: deterministic (same seed)', identical(mb.height, mb2.height));

    /* seed pans/zooms the view -> a different seed yields a different picture */
    const mbS2 = genOver(mbParams, 2);
    check('mandelbrot: different seed differs', !identical(mb.height, mbS2.height));

    /* zoom changes the window -> different output */
    const mbZoom = genOver({ type: 'mandelbrot', zoom: 0.6, centerX: -0.75, centerY: 0, iterations: 128 }, 1);
    check('mandelbrot: zoom changes output', !identical(mb.height, mbZoom.height));

    /* center pan changes the window -> different output */
    const mbPan = genOver({ type: 'mandelbrot', zoom: 1.75, centerX: 0.3, centerY: 0.4, iterations: 128 }, 1);
    check('mandelbrot: center changes output', !identical(mb.height, mbPan.height));

    /* iteration cap changes the escape detail -> different output */
    const mbIt = genOver({ type: 'mandelbrot', zoom: 1.75, centerX: -0.75, centerY: 0, iterations: 48 }, 1);
    check('mandelbrot: iterations change output', !identical(mb.height, mbIt.height));

    /* --- Julia geometry --- */
    const jz = genOver({ type: 'julia', cRe: 0, cIm: 0, zoom: 1.6, iterations: 128 }, 1);
    check('julia: height length', jz.height.length === W * H);
    const stJ = heightStats(jz.height);
    check('julia: no NaN/Infinity', stJ.bad === 0, 'bad=' + stJ.bad);
    check('julia: in [0,1]', stJ.min >= 0 && stJ.max <= 1,
        'min=' + stJ.min + ' max=' + stJ.max);
    /* c = 0, seed perturbs |dc| <= ~0.21 per component, staying inside the
       main cardioid (connected set): the interior (zero-height) pixels form
       a substantial fraction of the buffer. */
    const zfJ = zeroFraction(jz.height);
    check('julia c=0: interior fraction > 1% (non-vacuous)',
        zfJ > 0.01, 'zero fraction=' + zfJ.toFixed(4));
    check('julia c=0: exterior escapes', stJ.max > 0, 'max=' + stJ.max);

    /* determinism: same seed -> identical buffer */
    const jz2 = genOver({ type: 'julia', cRe: 0, cIm: 0, zoom: 1.6, iterations: 128 }, 1);
    check('julia: deterministic (same seed)', identical(jz.height, jz2.height));

    /* different seed perturbs c -> a different Julia set */
    const jz3 = genOver({ type: 'julia', cRe: 0, cIm: 0, zoom: 1.6, iterations: 128 }, 2);
    check('julia: different seed differs', !identical(jz.height, jz3.height));

    /* classic spiral c produces a different set */
    const jsp = genOver({ type: 'julia', cRe: -0.7, cIm: 0.27, zoom: 1.6, iterations: 128 }, 1);
    check('julia: c parameter changes output', !identical(jz.height, jsp.height));

    /* --- end-to-end through renderRecipe --- */
    const recipe = {
        seed: 42, width: 96, height: 96, tiles: 3,
        generator: { type: 'mandelbrot', zoom: 1.75, centerX: -0.75, centerY: 0, iterations: 128 },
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
        check('renderRecipe mandelbrot', false, String(err));
    }
    if (res) {
        check('renderRecipe mandelbrot: numeric dims',
            typeof res.width === 'number' && res.width === 96 && res.height === 96,
            'got ' + res.width + 'x' + res.height);
        check('renderRecipe mandelbrot: rgba length',
            res.rgba.length === 96 * 96 * 4);
        /* rows vary (Mandelbrot is symmetric top/bottom, so compare
           row 0 against the middle row which crosses the set) */
        const stride = res.width * 4;
        const mid = Math.floor(96 / 2) * stride;
        const row0 = res.rgba.slice(0, stride).join(',');
        const rowMid = res.rgba.slice(mid, mid + stride).join(',');
        check('renderRecipe mandelbrot: rows vary', row0 !== rowMid);
    }

    const juliaRecipe = JSON.parse(JSON.stringify(recipe));
    juliaRecipe.generator = { type: 'julia', cRe: -0.7, cIm: 0.27, zoom: 1.6, iterations: 128 };
    let resJ = null;
    try {
        resJ = F.renderRecipe(juliaRecipe);
    } catch (err) {
        check('renderRecipe julia', false, String(err));
    }
    if (resJ) {
        check('renderRecipe julia: numeric dims',
            typeof resJ.width === 'number' && resJ.width === 96 && resJ.height === 96,
            'got ' + resJ.width + 'x' + resJ.height);
        check('renderRecipe julia: rgba length',
            resJ.rgba.length === 96 * 96 * 4);
    }
})();