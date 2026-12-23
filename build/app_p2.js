    /* ---------------------------------------------------------------- *
     * Source controls (generator type, dynamic params, seamless, upload)
     * ---------------------------------------------------------------- */
    function tilesToSlider(t) { return Math.round((F.clamp(t, 1, 16) - 1) / 15 * 100); }
    function sliderToTiles(v) { return 1 + Math.round(F.clamp(v, 0, 100) / 100 * 15); }

    function fmtFor(step) {
        return step >= 1 ? function (v) { return String(Math.round(v)); }
                         : function (v) { return v.toFixed(2); };
    }

    function buildGeneratorParams(box) {
        box.innerHTML = '';
        var g = state.recipe.math.generator;
        var type = g.type;
        var meta = GEN_META[type];
        if (!meta) return;
        if (type === 'reaction') {
            var names = [];
            for (var pn in F.RD_PRESETS) names.push([pn, pn]);
            box.appendChild(selectRow('Preset', names, g.preset || 'coral', function (v) {
                g.preset = v; schedulePreview();
            }).row);
        }
        if (type === 'custom') {
            box.appendChild(h('div', { class: 'hint',
                text: state.customImage
                    ? ('Image ' + state.customImage.width + '\u00D7' + state.customImage.height + ' loaded as source.')
                    : 'No image loaded \u2014 upload one below. Falls back to fBM until then.' }));
            return;
        }
        if (type === 'mandelbrot' || type === 'julia') {
            box.appendChild(h('div', { class: 'hint',
                text: 'Escape-time fractal over a fixed complex-plane window \u2014 not periodic, does not tile seamlessly.' }));
        }
        for (var k in meta.params) {
            var spec = meta.params[k];
            var fmt = fmtFor(spec[2]);
            box.appendChild(sliderRow(PRETTY[k], spec[0], spec[1], spec[2], g[k], fmt,
                function (key) {
                    return function (v) { g[key] = v; schedulePreview(); };
                }(k)).row);
        }
    }

    function buildSource() {
        var box = $('srcControls');
        box.innerHTML = '';

        /* One grouped Source select: static generators + infinite loops. */
        var srcId = nextId();
        var srcRow = h('div', { class: 'row' });
        var srcLab = h('label', { text: 'Source' });
        srcLab.setAttribute('for', srcId);
        srcRow.appendChild(srcLab);
        var sel = h('select', { id: srcId });
        var grpStatic = h('optgroup', { label: 'Static Generators' });
        for (var skey in GEN_META) {
            grpStatic.appendChild(h('option', { value: 'static:' + skey, text: GEN_META[skey].label }));
        }
        var grpLoop = h('optgroup', { label: 'Infinite Loops' });
        for (var lkey in F.LOOP_REGISTRY) {
            grpLoop.appendChild(h('option', { value: 'loop:' + lkey, text: F.LOOP_REGISTRY[lkey].label }));
        }
        sel.appendChild(grpStatic);
        sel.appendChild(grpLoop);
        srcRow.appendChild(sel);
        box.appendChild(srcRow);

        var mode = state.recipe.math.mode === 'loop' ? 'loop' : 'static';
        sel.value = mode === 'loop'
            ? 'loop:' + state.recipe.math.loop.type
            : 'static:' + state.recipe.math.generator.type;
        sel.addEventListener('change', function () {
            var idx = sel.value.indexOf(':');
            var prefix = sel.value.slice(0, idx);
            var key = sel.value.slice(idx + 1);
            if (prefix === 'loop' && F.LOOP_REGISTRY[key]) {
                state.recipe.math.mode = 'loop';
                var lp = state.recipe.math.loop || (state.recipe.math.loop = {});
                lp.type = key;
                lp.params = clone(F.LOOP_REGISTRY[key].defaults);
            } else {
                state.recipe.math.mode = 'static';
                state.recipe.math.generator = defaultGenerator(key);
            }
            if (typeof syncLoopPlayback === 'function') syncLoopPlayback();
            if (typeof syncModeToggle === 'function') syncModeToggle();
            if (typeof updateTabBadges === 'function') updateTabBadges();
            buildSource();
            if (typeof updateLoopStripValues === 'function') updateLoopStripValues();
            schedulePreview();
        });

        if (mode === 'loop') {
            buildLoopControls(box);
            return;
        }
        var strip = $('loopStrip');
        if (strip) strip.hidden = true;

        /* Generator params live in their own child box, so clearing it can
           never remove the Source <select> row above. */
        var paramBox = h('div', { id: 'genParams' });
        box.appendChild(paramBox);
        buildGeneratorParams(paramBox);

        /* Advanced (static only), collapsed: tiling + custom image. */
        var adv = h('details', { class: 'fx-tone' });
        adv.appendChild(h('summary', { text: 'Advanced' }));
        var advBody = h('div', { class: 'fx-tone-body' });
        adv.appendChild(advBody);

        /* Escape-time fractals are not periodic: hide the tiles slider. */
        var gtype = state.recipe.math.generator.type;
        if (gtype !== 'mandelbrot' && gtype !== 'julia') {
            advBody.appendChild(sliderRow('Seamless', 0, 100, 1, tilesToSlider(state.recipe.math.tiles),
                function (v) { return 'tile ' + sliderToTiles(v); },
                function (v) {
                    state.recipe.math.tiles = sliderToTiles(v);
                    updateStatus();
                    schedulePreview();
                }).row);
        }

        var up = h('div', { class: 'row' });
        var btn = h('button', { text: 'Upload image\u2026' });
        btn.addEventListener('click', function () { $('fileImage').click(); });
        up.appendChild(btn);
        if (state.customImage) {
            var clear = h('button', { class: 'ghost', text: 'Clear' });
            clear.addEventListener('click', function () {
                state.customImage = null;
                state.recipe.math.generator = { type: 'custom' };
                buildSource();
                schedulePreview();
            });
            up.appendChild(clear);
        }
        advBody.appendChild(up);
        box.appendChild(adv);
    }

    /* ---------------------------------------------------------------- *
     * Loop controls: params in #srcControls (type picked via the grouped
     * Source select), playback strip in #loopStrip (built once; values
     * updated in place so DOM refs stay stable for the playback ticket).
     * ---------------------------------------------------------------- */
    /* Friendly slider ranges mirror the engine compute clamps, so a slider
       can never push a param out of range. */
    var LOOP_PARAM_META = {
        span: { label: 'Span', min: 0.001, max: 8, step: 0.001 },
        iterations: { label: 'Iterations', min: 32, max: 512, step: 8 },
        centerX: { label: 'Center X', min: -2, max: 1, step: 0.0005 },
        centerY: { label: 'Center Y', min: -1, max: 1, step: 0.0005 },
        R: { label: 'Zoom ratio', min: 1.5, max: 25, step: 0.05 },
        sectors: { label: 'Sectors', min: 2, max: 12, step: 1 },
        twist: { label: 'Twist', min: 0, max: 4, step: 0.1 },
        scale: { label: 'Scale', min: 0.25, max: 8, step: 0.05 },
        power: { label: 'Power', min: 2, max: 6, step: 1 },
        tricorn: { label: 'Tricorn conjugate', toggle: true },
        folds: { label: 'Folds', min: 2, max: 12, step: 1 },
        rings: { label: 'Rings', min: 2, max: 16, step: 1 },
        emitters: { label: 'Emitters', min: 3, max: 5, step: 1 },
        freq: { label: 'Frequency', min: 2, max: 14, step: 1 },
        iters: { label: 'Iterations', min: 2, max: 10, step: 1 },
        radius: { label: 'Radius', min: 0.4, max: 3, step: 0.05 },
        orbit: { label: 'Orbit', min: 0.1, max: 2, step: 0.05 }
    };
    var LOOP_RES_OPTS = [192, 256, 320, 384];

    function loopFmtFor(key, step) {
        if (key === 'centerX' || key === 'centerY') {
            return function (v) { return v.toFixed(6); };
        }
        if (key === 'span') {
            return function (v) { return v < 0.1 ? v.toFixed(4) : v.toFixed(2); };
        }
        return fmtFor(step);
    }

    function buildLoopControls(box) {
        /* Type is chosen via the grouped Source select; active loop params
           and Preview resolution live cleanly inside [EQ] -> Math (Play,
           Speed, and Phase live on the bottom transport deck). */
        buildLoopParams(box);

        var loop = state.recipe.math.loop;
        var resOpts = [];
        for (var i = 0; i < LOOP_RES_OPTS.length; i++) {
            resOpts.push([String(LOOP_RES_OPTS[i]), LOOP_RES_OPTS[i] + '\u00B2']);
        }
        var resRow = selectRow('Preview', resOpts, String(nearestLoopRes(loop.loopRes)),
            function (v) {
                state.recipe.math.loop.loopRes = nearestLoopRes(parseInt(v, 10));
                updateStatus();
                schedulePreview();
            });
        resRow.sel.id = 'loopResSelect';
        box.appendChild(resRow.row);
    }

    function buildLoopParams(box) {
        var loop = state.recipe.math.loop;
        var defaults = (F.LOOP_REGISTRY[loop.type] || {}).defaults || {};
        for (var k in defaults) {
            var meta = LOOP_PARAM_META[k];
            if (!meta) continue;
            var val = loop.params && loop.params[k] != null ? loop.params[k] : defaults[k];
            if (meta.toggle) {
                var cbId = nextId();
                var cb = h('input', { type: 'checkbox', id: cbId });
                cb.checked = !!val;
                cb.addEventListener('change', function (key) {
                    return function () {
                        state.recipe.math.loop.params[key] = cb.checked ? 1 : 0;
                        schedulePreview();
                    };
                }(k));
                var row = h('div', { class: 'row' });
                row.appendChild(cb);
                row.appendChild(h('label', { for: cbId, text: meta.label, style: 'flex:1' }));
                box.appendChild(row);
                continue;
            }
            box.appendChild(sliderRow(meta.label, meta.min, meta.max, meta.step, val,
                loopFmtFor(k, meta.step),
                function (key) {
                    return function (v) { state.recipe.math.loop.params[key] = v; schedulePreview(); };
                }(k)).row);
        }
    }

    function nearestLoopRes(v) {
        var best = LOOP_RES_OPTS[0], d = Math.abs(LOOP_RES_OPTS[0] - v);
        for (var i = 1; i < LOOP_RES_OPTS.length; i++) {
            var dd = Math.abs(LOOP_RES_OPTS[i] - v);
            if (dd < d) { best = LOOP_RES_OPTS[i]; d = dd; }
        }
        return best;
    }

    var loopStripRefs = null;

    function buildLoopStrip() {
        /* Legacy #loopStrip removed in Milestone 3.5b: Play/Speed/Phase live on
           #transportDeck, Preview res in Math tab, Color cycle in Color tab. */
        return;
    }

    /* Sync play state + slider readouts in place — never rebuilds the strip
       and dispatches no events, so no feedback loops into schedulePreview. */
    function updateLoopStripValues() {
        var refs = loopStripRefs;
        if (!refs) return;
        var loop = state.recipe.math.loop || {};
        if (refs.playLabel) {
            refs.playLabel.textContent = state.loopPlaying ? 'Pause' : 'Play';
        }
        if (refs.playBtn) {
            refs.playBtn.setAttribute('aria-pressed', String(!!state.loopPlaying));
        }
        var vals = [
            loop.speed != null ? loop.speed : 0.25,
            loop.t != null ? loop.t : 0,
            state.recipe.color && state.recipe.color.cycleSpeed != null
                ? state.recipe.color.cycleSpeed : 0.25
        ];
        for (var i = 0; i < refs.sliders.length; i++) {
            var s = refs.sliders[i];
            s.input.value = vals[i];
            if (s.val) s.val.textContent = s.fmt(parseFloat(vals[i]));
        }
        if (refs.resSel) refs.resSel.value = String(nearestLoopRes(loop.loopRes));
    }

    /* ---------------------------------------------------------------- *
     * Palette controls
     * ---------------------------------------------------------------- */
    function paletteSpecList(spec) {
        if (spec.kind === 'custom') {
            var hx = spec.hexes;
            if (typeof hx === 'string') {
                return F.parseHexPalette(hx).map(function (e) { return e.hex; });
            }
            return hx.slice();
        }
        return F.getPalette(spec.name).map(function (e) { return e.hex; });
    }

    /* Copy a hex to the clipboard with a brief flash + toast. Falls back to
       execCommand where navigator.clipboard is unavailable or denied (common
       on file:// without focus), and reports failure honestly if both fail. */
    function copyHex(hex, el) {
        function flash() {
            el.classList.add('active');
            setTimeout(function () { el.classList.remove('active'); }, 320);
        }
        function legacy() {
            var ok = false;
            try {
                var ta = document.createElement('textarea');
                ta.value = hex;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                ta.remove();
            } catch (e) { ok = false; }
            if (ok) { flash(); toast('Copied ' + hex); }
            else toast('Copy failed \u2014 ' + hex);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(hex).then(function () {
                flash();
                toast('Copied ' + hex);
            }, legacy);
        } else {
            legacy();
        }
    }

    /* ---------------------------------------------------------------- *
     * Harmony palette controls: sticky kind/count/seed in module scope.
     * The seed is rolled once, lazily, then reused until "Randomize".
     * ---------------------------------------------------------------- */
    var colorTab = null;
    var harmonyKind = 'analogous';
    var harmonyCount = 4;
    var harmonySeed = null;
    var HARMONY_LABELS = {
        monochrome: 'Monochromatic',
        analogous: 'Analogous',
        complementary: 'Complementary',
        split: 'Split-Complementary',
        triadic: 'Triadic',
        tetradic: 'Tetradic'
    };

    function applyHarmony() {
        if (harmonySeed === null) {
            harmonySeed = (Math.random() * 0x100000000) >>> 0;
        }
        state.recipe.color.palette = {
            kind: 'custom',
            hexes: F.harmonyPalette(harmonyKind, harmonySeed, harmonyCount)
        };
        buildPalette();
        schedulePreview();
        toast('Harmony \u00B7 ' + (HARMONY_LABELS[harmonyKind] || harmonyKind) +
            ' \u00B7 ' + harmonyCount + ' colors');
    }

    function buildPalette() {
        var box = $('palControls');
        box.innerHTML = '';
        var color = state.recipe.color;
        var spec = color.palette;
        var mode = color.mode === 'cosine' ? 'cosine' : 'stops';
        if (color.mode !== mode) color.mode = mode;

        /* 3-way segmented switch. Cosine pins its own tab; palette/harmony
           share 'stops' and fall back to palette when unset or stale. */
        if (color.mode === 'cosine') colorTab = 'cosine';
        else if (!colorTab || colorTab === 'cosine') colorTab = 'palette';

        var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Color mode' });
        var tabDefs = [['palette', 'Palette'], ['harmony', 'Harmony'], ['cosine', 'Cosine']];
        for (var ti = 0; ti < tabDefs.length; ti++) {
            (function (id, label) {
                var btn = h('button', { type: 'button', text: label,
                    'aria-pressed': colorTab === id ? 'true' : 'false' });
                btn.addEventListener('click', function () {
                    if (colorTab === id) return;
                    colorTab = id;
                    if (id === 'cosine') {
                        color.mode = 'cosine';
                        if (!color.cosine) { applyIqPreset('rainbow'); return; }
                    } else {
                        color.mode = 'stops';
                    }
                    buildPalette();
                    schedulePreview();
                });
                seg.appendChild(btn);
            })(tabDefs[ti][0], tabDefs[ti][1]);
        }
        box.appendChild(seg);

        if (colorTab === 'cosine') {
            buildCosineControls(box, color);
            if (typeof updateTabBadges === 'function') updateTabBadges();
            return;
        }

        if (colorTab === 'harmony') {
            var harmonyOpts = [['monochrome', 'Monochromatic'],
                ['analogous', 'Analogous \u00B128\u00B0'],
                ['complementary', 'Complementary +180\u00B0'],
                ['split', 'Split-Complementary'],
                ['triadic', 'Triadic'],
                ['tetradic', 'Tetradic']];
            box.appendChild(selectRow('Harmony', harmonyOpts, harmonyKind, function (v) {
                harmonyKind = v;
                applyHarmony();
            }).row);

            var countOpts = ['2', '3', '4', '5', '6', '8', '10', '12', '16'].map(function (c) {
                return [c, c];
            });
            var countRow = selectRow('Colors', countOpts, String(harmonyCount), function (v) {
                harmonyCount = parseInt(v, 10);
                applyHarmony();
            });
            var rollBtn = h('button', {
                class: 'pill',
                text: 'Randomize',
                title: 'Roll a new random harmony seed'
            });
            rollBtn.addEventListener('click', function () {
                harmonySeed = (Math.random() * 0x100000000) >>> 0;
                applyHarmony();
            });
            countRow.row.appendChild(rollBtn);
            box.appendChild(countRow.row);
        } else {
            var kindOpts = [['builtin', 'Built-in'], ['custom', 'Custom hex']];
            box.appendChild(selectRow('Type', kindOpts, spec.kind, function (v) {
                if (v === 'custom') {
                    state.recipe.color.palette = { kind: 'custom', hexes: ['#222222', '#eeeeee'] };
                } else {
                    state.recipe.color.palette = { kind: 'builtin', name: 'noir' };
                }
                buildPalette();
                schedulePreview();
            }).row);

            if (spec.kind === 'builtin') {
                var names = F.paletteNames().map(function (n) { return [n, n]; });
                box.appendChild(selectRow('Palette', names, spec.name, function (v) {
                    spec.name = v;
                    buildPalette();
                    schedulePreview();
                }).row);
            } else {
                var row = h('div', { class: 'row' });
                var lid = nextId();
                var lab = h('label', { text: 'Hex list', for: lid });
                var inp = h('input', { id: lid, type: 'text', placeholder: '#a1b2c3 #c3d4e5, ...' });
                inp.value = Array.isArray(spec.hexes) ? spec.hexes.join(' ') : String(spec.hexes);
                /* Fix #6: derive the danger border from the stored spec on every
                   render, so it survives the buildPalette() rebuild and clears
                   itself once the tokens are fixed. */
                var badCount = 0;
                var hexTokens = String(inp.value).split(/[\s,]+/);
                for (var ti = 0; ti < hexTokens.length; ti++) {
                    if (hexTokens[ti].length && !/^#?[0-9a-fA-F]{6}$/.test(hexTokens[ti])) badCount++;
                }
                if (badCount > 0) {
                    inp.classList.add('bad');
                    inp.setAttribute('aria-invalid', 'true');
                }
                inp.addEventListener('change', function () {
                    /* Mirror the engine parser (split on whitespace/commas,
                       accept #RRGGBB or RRGGBB): count tokens it will ignore and
                       report them inline instead of silently falling back to gray. */
                    var tokens = String(inp.value).split(/[\s,]+/);
                    var bad = 0;
                    for (var i = 0; i < tokens.length; i++) {
                        if (tokens[i].length && !/^#?[0-9a-fA-F]{6}$/.test(tokens[i])) bad++;
                    }
                    spec.hexes = inp.value;
                    if (bad > 0) {
                        toast('Ignored ' + bad + ' invalid hex token' + (bad > 1 ? 's' : '') +
                            ' \u2014 use #rrggbb');
                    }
                    /* The rebuild re-renders this input; the render above
                       re-applies .bad from spec.hexes, so the border persists. */
                    buildPalette();
                    schedulePreview();
                });
                row.appendChild(lab); row.appendChild(inp);
                box.appendChild(row);
            }
        }

        var list = paletteSpecList(spec);
        var sw = h('div', { class: 'swatches' });
        for (var i = 0; i < list.length; i++) {
            (function (hex) {
                var s = h('button', {
                    class: 'swatch',
                    type: 'button',
                    title: 'Copy ' + hex,
                    'aria-label': 'Copy ' + hex,
                    style: 'background:' + hex
                });
                s.addEventListener('click', function () { copyHex(hex, s); });
                sw.appendChild(s);
            })(list[i]);
        }
        box.appendChild(sw);

        /* Color cycle slider lives cleanly inside [EQ] -> Color tab (0..1 Hz per WCAG). */
        if (state.recipe.math && state.recipe.math.mode === 'loop') {
            var ccVal = color.cycleSpeed != null ? color.cycleSpeed : 0.25;
            var ccRow = sliderRow('Color cycle', 0, 1, 0.05, ccVal,
                function (v) { return v.toFixed(2) + ' Hz'; },
                function (v) {
                    color.cycleSpeed = F.clamp(v, 0, 1);
                    schedulePreview();
                    if (typeof updateTabBadges === 'function') updateTabBadges();
                });
            ccRow.input.id = 'colorCycleInput';
            box.appendChild(ccRow.row);
        }
        if (typeof updateTabBadges === 'function') updateTabBadges();
    }

    /* ---------------------------------------------------------------- *
     * IQ Cosine palette controls: preset select, randomizer, Cycles and
     * Phase sliders, live 8-stop swatch preview. Params live on
     * state.recipe.color.cosine; phase on state.recipe.color.phase.
     * ---------------------------------------------------------------- */

    function applyIqPreset(name) {
        var presets = F.IQ_COSINE_PRESETS || [];
        var preset = null;
        for (var i = 0; i < presets.length; i++) {
            if (presets[i].name === name) { preset = presets[i]; break; }
        }
        if (!preset) preset = presets[0];
        if (!preset) return;
        var color = state.recipe.color;
        var prev = color.cosine || {};
        color.cosine = {
            preset: preset.name,
            a: preset.a.slice(0, 3),
            b: preset.b.slice(0, 3),
            c: preset.c.slice(0, 3),
            d: preset.d.slice(0, 3),
            cycles: prev.cycles || 1
        };
        buildPalette();
        schedulePreview();
        toast('Cosine preset \u00B7 ' + preset.label);
    }

    function buildCosineControls(box, color) {
        var c = color.cosine || { preset: 'rainbow', a: [0.5, 0.5, 0.5],
            b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0.00, 0.33, 0.67], cycles: 1 };
        color.cosine = c;

        var opts = [];
        var presets = F.IQ_COSINE_PRESETS || [];
        for (var i = 0; i < presets.length; i++) opts.push([presets[i].name, presets[i].label]);
        if (c.preset === 'custom') opts.push(['custom', 'Custom']);
        box.appendChild(selectRow('Preset', opts, c.preset, function (v) {
            if (v === 'custom') { buildPalette(); } else { applyIqPreset(v); }
        }).row);

        var rollBtn = h('button', {
            class: 'pill',
            text: 'Randomize cosine',
            title: 'Roll new IQ cosine parameters from a random seed'
        });
        rollBtn.addEventListener('click', function () {
            var seed = (Math.random() * 0x100000000) >>> 0;
            var p = F.randomIqCosineParams(F.makeRng(seed));
            c.a = p.a.slice(0, 3);
            c.b = p.b.slice(0, 3);
            c.c = p.c.slice(0, 3);
            c.d = p.d.slice(0, 3);
            c.preset = 'custom';
            buildPalette();
            schedulePreview();
            toast('Cosine randomized');
        });
        box.appendChild(rollBtn);

        var sw = h('div', { class: 'swatches' });
        var swatches = [];
        function refreshSwatches() {
            var hexes = F.iqCosinePalette(c, color.phase, c.cycles, 8);
            for (var i = 0; i < swatches.length; i++) {
                var hex = hexes[i];
                swatches[i].style.background = hex;
                swatches[i].title = 'Copy ' + hex;
                swatches[i].setAttribute('aria-label', 'Copy ' + hex);
                swatches[i].dataset.hex = hex;
            }
        }
        for (var s = 0; s < 8; s++) {
            (function (idx) {
                var el = h('button', { class: 'swatch', type: 'button' });
                el.addEventListener('click', function () { copyHex(el.dataset.hex || '', el); });
                swatches.push(el);
                sw.appendChild(el);
            })(s);
        }
        refreshSwatches();
        box.appendChild(sw);

        var cyclesId = nextId();
        var cyclesRow = h('div', { class: 'row' });
        var cyclesLab = h('label', { text: 'Cycles' });
        cyclesLab.setAttribute('for', cyclesId);
        var cyclesInp = h('input', { id: cyclesId, type: 'range', min: '1', max: '6', step: '1' });
        cyclesInp.value = String(Math.min(6, Math.max(1, Math.round(Number(c.cycles) || 1))));
        var cyclesVal = h('span', { class: 'val', text: cyclesInp.value });
        cyclesInp.addEventListener('input', function () {
            c.cycles = Math.min(6, Math.max(1, Math.round(Number(cyclesInp.value) || 1)));
            cyclesVal.textContent = String(c.cycles);
            refreshSwatches();
            schedulePreview();
        });
        cyclesRow.appendChild(cyclesLab); cyclesRow.appendChild(cyclesInp);
        cyclesRow.appendChild(cyclesVal);
        box.appendChild(cyclesRow);

        var phaseId = nextId();
        var phaseRow = h('div', { class: 'row' });
        var phaseLab = h('label', { text: 'Phase' });
        phaseLab.setAttribute('for', phaseId);
        var phaseInp = h('input', { id: phaseId, class: 'slider-hue', type: 'range', min: '0', max: '1', step: '0.01' });
        var ph = Number(color.phase) || 0;
        ph = Math.min(1, Math.max(0, ph));
        phaseInp.value = String(ph);
        var phaseVal = h('span', { class: 'val', text: ph.toFixed(2) });
        phaseInp.addEventListener('input', function () {
            color.phase = Math.min(1, Math.max(0, Number(phaseInp.value) || 0));
            phaseVal.textContent = color.phase.toFixed(2);
            refreshSwatches();
            schedulePreview();
        });
        phaseRow.appendChild(phaseLab); phaseRow.appendChild(phaseInp);
        phaseRow.appendChild(phaseVal);
        box.appendChild(phaseRow);

        /* Color cycle slider lives cleanly inside [EQ] -> Color tab (0..1 Hz per WCAG). */
        if (state.recipe.math && state.recipe.math.mode === 'loop') {
            var ccVal = color.cycleSpeed != null ? color.cycleSpeed : 0.25;
            var ccRow = sliderRow('Color cycle', 0, 1, 0.05, ccVal,
                function (v) { return v.toFixed(2) + ' Hz'; },
                function (v) {
                    color.cycleSpeed = F.clamp(v, 0, 1);
                    schedulePreview();
                    if (typeof updateTabBadges === 'function') updateTabBadges();
                });
            ccRow.input.id = 'colorCycleInput';
            box.appendChild(ccRow.row);
        }
    }