/* ---------------------------------------------------------------- *
 * 9. Public API surface
 * ---------------------------------------------------------------- */
{
    const required = [
        'VERSION', 'clamp01', 'clamp', 'lerp', 'wrap',
        'mulberry32', 'hash2i',
        'srgbToLinear', 'linearToSrgb', 'linearRgbToOklab', 'oklabToLinearRgb', 'oklabDistSq',
        'hexToRgb01', 'rgb01ToHex',
        'paletteNames', 'getPalette', 'parseHexPalette', 'extractPaletteOklab', 'samplePaletteRamp',
        'hslToRgb01', 'harmonyPalette',
        'periodicNoise2D', 'fbm', 'domainWarpHeight',
        'gilbert2d', 'hilbert2d', 'hilbertD2xy', 'morton2d',
        'riemerWeights', 'ditherOklab',
        'generateFbm', 'generateDomainWarp', 'generateVoronoi', 'generateMarble',
        'generateBricks', 'generateReaction', 'customImageSource', 'generateSource',
        'generateWaves', 'generateCaustics', 'generatePaper', 'generateFoil',
        'generateMandelbrot', 'generateJulia', 'fractalSeedOffsets',
        'RD_PRESETS', 'RD_DEFAULTS', 'resolvePalette',
        'EFFECT_ORDER', 'applyEffects',
        'heightToNormal', 'heightToRoughness', 'heightToAO', 'buildPbrSet',
        'renderRecipe', 'randomizeRecipe', 'DEFAULT_RECIPE'
    ];
    const missing = required.filter((k) => typeof F[k] === 'undefined');
    check('public API surface complete', missing.length === 0, 'missing: ' + missing.join(','));

    const palNames = F.paletteNames();
    const needPalettes = ['noir', 'gameboy', 'risograph', 'thermal', 'cyber_acid',
        'indigo_paper', 'terracotta', 'phosphor'];
    const palMissing = needPalettes.filter((p) => palNames.indexOf(p) < 0);
    check('all 8 built-in palettes present', palMissing.length === 0,
        'missing: ' + palMissing.join(','));

    check('RD defaults verbatim',
        F.RD_DEFAULTS.D_A === 1.0 && F.RD_DEFAULTS.D_B === 0.5 &&
        F.RD_DEFAULTS.f === 0.055 && F.RD_DEFAULTS.k === 0.062 && F.RD_DEFAULTS.dt === 1.0);
    check('RD presets verbatim',
        F.RD_PRESETS.coral.f === 0.0545 && F.RD_PRESETS.coral.k === 0.062 &&
        F.RD_PRESETS.mitosis.f === 0.0367 && F.RD_PRESETS.mitosis.k === 0.0649 &&
        F.RD_PRESETS.spots.f === 0.03 && F.RD_PRESETS.spots.k === 0.062 &&
        F.RD_PRESETS.maze.f === 0.029 && F.RD_PRESETS.maze.k === 0.057 &&
        F.RD_PRESETS.worms.f === 0.078 && F.RD_PRESETS.worms.k === 0.061);

    /* engine purity: no DOM usage in the source file */
    const fs = require('fs');
    const src = fs.readFileSync(__dirname + '/engine.js', 'utf8');
    const banned = ['document.', 'window.', 'canvas.getContext', 'Math.random'];
    const hits = banned.filter((b) => src.indexOf(b) >= 0);
    check('engine.js free of DOM/Math.random', hits.length === 0, 'hits: ' + hits.join(','));
}
/* (Summary block lives at the end of test_c2.js — chunk order.) */
