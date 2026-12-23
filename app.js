/*
 * FractDith HTML5 Studio — app.js (UI layer).
 * Requires engine.js to load first (global lexical binding `FractDith`).
 * No ES modules, no external deps; runs from file:// in Chrome/Edge.
 */
(function () {
    'use strict';

    var F = FractDith;

    /* ---------------------------------------------------------------- *
     * DOM + misc helpers
     * ---------------------------------------------------------------- */
    function $(id) { return document.getElementById(id); }

    function h(tag, attrs, children) {
        var e = document.createElement(tag);
        /* Buttons default to type=button: never submit, never steal the
           Space keybind for randomize. */
        if (tag === 'button') e.type = 'button';
        if (attrs) {
            for (var k in attrs) {
                if (k === 'class') e.className = attrs[k];
                else if (k === 'text') e.textContent = attrs[k];
                else if (k === 'style') e.setAttribute('style', attrs[k]);
                else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
                else e.setAttribute(k, attrs[k]);
            }
        }
        if (children) {
            for (var i = 0; i < children.length; i++) {
                var c = children[i];
                e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
            }
        }
        return e;
    }

    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    /* Unique DOM ids so every <label for> pairs with exactly one control. */
    var uidSeq = 0;
    function nextId() { uidSeq += 1; return 'fd' + uidSeq; }

    var state = {
        recipe: F.migrateRecipe(clone(F.DEFAULT_RECIPE)),
        pbrOpts: { normalStrength: 2, roughLo: 0.35, roughHi: 0.95, aoRadius: 3, aoStrength: 1 },
        viewport: 'albedo',
        result: null,
        pbr: null,
        renderTimeMs: 0,
        history: [],
        historyActive: -1,
        previewTimer: null,
        busy: false,
        customImage: null,
        seamCheck: false
    };

    var toastTimer = null;
    function toast(msg) {
        var t = $('toast');
        t.textContent = msg;
        t.classList.add('show');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1900);
    }

    function downloadBlob(blob, filename) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }

    function currentRes() { return parseInt($('resSelect').value, 10); }

    /* Busy indicator in the statusbar. Deliberately NON-blocking: the
       sidebar stays enabled so keyboard focus is never stolen or lost; we
       just report state. Pass a label to show, null/undefined to clear. */
    function setBusy(label) {
        var wrap = $('stBusyWrap');
        if (!wrap) return;
        if (label) {
            $('stBusyLabel').textContent = label;
            wrap.hidden = false;
        } else {
            wrap.hidden = true;
        }
    }

    function updateStatus() {
        $('stMode').textContent = state.viewport;
        $('stTiles').textContent = String(state.recipe.math.tiles);
        $('stSeed').textContent = String(state.recipe.math.seed >>> 0);
        $('stDims').textContent = currentRes() + '\u00B2';
        $('renderTime').textContent =
            state.renderTimeMs > 0 ? state.renderTimeMs.toFixed(0) + ' ms' : '';
        /* X2a: viz header + LCD strip. Guarded — elements may be absent. */
        var isLoop = state.recipe.math.mode === 'loop';
        var loop = state.recipe.math.loop || {};
        var vt = $('vizTitle');
        if (vt) {
            if (isLoop) {
                var le = F.LOOP_REGISTRY[loop.type];
                vt.textContent = (le && le.label) || 'Loop';
            } else {
                var gm = GEN_META[state.recipe.math.generator.type];
                vt.textContent = (gm && gm.label) || 'FractDith';
            }
        }
        if ($('lcdState')) {
            $('lcdState').textContent = isLoop ? '\u25B6 LOOP' : '\u25A0 STATIC';
        }
        if ($('lcdDims')) $('lcdDims').textContent = currentRes() + 'px';
        if ($('lcdPhase')) {
            $('lcdPhase').textContent = isLoop
                ? 'PH ' + ((loop.t != null ? loop.t : 0)).toFixed(2)
                : 'PH --';
        }
        if ($('seekBar')) $('seekBar').disabled = !isLoop;
    }

    /* ---------------------------------------------------------------- *
     * Generator metadata: param ranges [min,max,step,default] + defaults
     * ---------------------------------------------------------------- */
    var GEN_META = {
        fbm: {
            label: 'fBM terrain',
            params: { octaves: [1, 8, 1, 5], gain: [0.1, 0.9, 0.01, 0.5] }
        },
        domainwarp: {
            label: 'Domain warp',
            params: { warp: [0, 3, 0.05, 0.9], octaves: [1, 8, 1, 5], gain: [0.1, 0.9, 0.01, 0.5] }
        },
        voronoi: {
            label: 'Voronoi cells',
            params: { jitter: [0, 1, 0.01, 0.7] }
        },
        marble: {
            label: 'Marble bands',
            params: { frequency: [1, 16, 1, 5], angle: [0, 180, 1, 30], warp: [0, 3, 0.05, 1.2], octaves: [1, 8, 1, 4], gain: [0.1, 0.9, 0.01, 0.5], grain: [0, 1, 0.01, 0] }
        },
        bricks: {
            label: 'Brickwork',
            params: { courses: [2, 24, 2, 8], mortar: [0.02, 0.4, 0.01, 0.12], variation: [0, 1, 0.01, 0.6], grain: [0, 1, 0.01, 0.2] }
        },
        reaction: {
            label: 'Reaction (Gray-Scott)',
            params: { steps: [50, 1500, 10, 400], disks: [8, 14, 1, 10] }
        },
        waves: {
            label: 'Wave ribbons',
            params: { waves: [1, 16, 1, 9], angle: [0, 180, 15, 0], warp: [0, 3, 0.05, 1.1], sharp: [0, 1, 0.01, 0.6], octaves: [1, 8, 1, 4], gain: [0.1, 0.9, 0.01, 0.5] }
        },
        caustics: {
            label: 'Caustics',
            params: { rays: [3, 16, 1, 9], wobble: [0, 3, 0.05, 0.9], sharp: [1, 24, 0.5, 6] }
        },
        paper: {
            label: 'Scratched paper',
            params: { grain: [0, 1, 0.01, 0.5], scratches: [0, 1, 0.01, 0.55], blotch: [0, 1, 0.01, 0.6] }
        },
        foil: {
            label: 'Crinkled foil',
            params: { jitter: [0, 1, 0.01, 0.85], crease: [0, 1, 0.01, 0.7], wrinkle: [0, 1, 0.01, 0.5], facet: [0, 1, 0.01, 0.6] }
        },
        mandelbrot: {
            label: 'Mandelbrot',
            params: {
                zoom: [0.1, 4, 0.05, 1.75],
                centerX: [-2.5, 1.5, 0.05, -0.75],
                centerY: [-2, 2, 0.05, 0],
                iterations: [64, 512, 16, 256]
            }
        },
        julia: {
            label: 'Julia set',
            params: {
                cRe: [-1, 1, 0.005, -0.7],
                cIm: [-1, 1, 0.005, 0.27],
                zoom: [0.1, 4, 0.05, 1.6],
                iterations: [64, 512, 16, 256]
            }
        },
        custom: { label: 'Custom image', params: {} }
    };

    var PRETTY = {
        octaves: 'Octaves', gain: 'Gain', warp: 'Warp', jitter: 'Jitter',
        frequency: 'Frequency', angle: 'Angle', courses: 'Courses',
        mortar: 'Mortar', variation: 'Variation', grain: 'Grain',
        steps: 'Steps', disks: 'Disks',
        waves: 'Waves', rays: 'Rays', wobble: 'Wobble', sharp: 'Sharpness',
        scratches: 'Scratches', blotch: 'Blotch',
        crease: 'Crease', wrinkle: 'Wrinkle', facet: 'Facet',
        zoom: 'Zoom', centerX: 'Center X', centerY: 'Center Y',
        cRe: 'c real', cIm: 'c imag', iterations: 'Iterations'
    };

    /* One-line formula summaries for the Surprise toast, keyed by generator
       type. Non-ASCII symbols use \u escapes (rest of file is ASCII). */
    var FORMULA = {
        fbm: 'octaved periodic noise \u00D7 gain\u207F',
        domainwarp: 'fbm warped by fbm offsets',
        voronoi: '0.8\u00B7dome + 0.2\u00B7ridge',
        marble: '0.5+0.5\u00B7sin(2\u03C0 f\u00B7d + warp\u00B7turb)',
        bricks: 'running-bond courses + variation',
        reaction: 'Gray\u2013Scott A,B reaction\u2013diffusion',
        waves: 'lattice sine + smoothstep',
        caustics: 'plane-wave sum, zero-cross filaments',
        paper: 'ridged scratches + fbm stains + grain',
        foil: 'facets + crease ridges + wrinkles',
        mandelbrot: 'z \u2190 z\u00B2+c, smooth escape',
        julia: 'z \u2190 z\u00B2+c, c fixed',
        custom: 'luma 0.2126R+0.7152G+0.0722B (linear)'
    };

    function formulaFor(type) {
        return FORMULA[type] || '';
    }

    function defaultGenerator(type) {
        var g = { type: type };
        var meta = GEN_META[type];
        if (meta && meta.params) {
            for (var k in meta.params) g[k] = meta.params[k][3];
        }
        if (type === 'reaction') g.preset = 'coral';
        return g;
    }

    /* Control-row builders ------------------------------------------------ */
    function sliderRow(labelText, min, max, step, value, fmt, oninput) {
        var row = h('div', { class: 'row' });
        var lab = h('label', { text: labelText });
        var input = h('input', { type: 'range', min: min, max: max, step: step });
        if (labelText) {
            var lid = nextId();
            lab.setAttribute('for', lid);
            input.setAttribute('id', lid);
        }
        input.value = value;
        var val = h('span', { class: 'val' });
        function show() {
            var v = parseFloat(input.value);
            val.textContent = fmt ? fmt(v) : String(v);
        }
        input.addEventListener('input', function () { show(); oninput(parseFloat(input.value)); });
        show();
        row.appendChild(lab); row.appendChild(input); row.appendChild(val);
        return { row: row, input: input };
    }

    function selectRow(labelText, options, value, onchange) {
        var row = h('div', { class: 'row' });
        var lab = h('label', { text: labelText });
        var sel = h('select', {});
        if (labelText) {
            var lid = nextId();
            lab.setAttribute('for', lid);
            sel.setAttribute('id', lid);
        }
        for (var i = 0; i < options.length; i++) {
            sel.appendChild(h('option', { value: options[i][0], text: options[i][1] }));
        }
        sel.value = value;
        sel.addEventListener('change', function () { onchange(sel.value); });
        row.appendChild(lab); row.appendChild(sel);
        return { row: row, sel: sel };
    }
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
    /* ---------------------------------------------------------------- *
     * Effects controls (fixed pipeline order: emboss -> gamma ->
     * contrast -> saturation -> posterize)
     * ---------------------------------------------------------------- */
    var EFFECT_ORDER = ['emboss', 'gamma', 'contrast', 'saturation', 'posterize'];

    var EFFECT_META = {
        emboss: { label: 'Emboss', min: 0, max: 2, step: 0.05 },
        gamma: { label: 'Gamma', min: 0.2, max: 3, step: 0.05 },
        contrast: { label: 'Contrast', min: 0.5, max: 2, step: 0.05 },
        saturation: { label: 'Saturation', min: 0, max: 2, step: 0.05 },
        posterize: { label: 'Levels', min: 2, max: 32, step: 1 }
    };

    /* Friendly ranges/labels for stacked-effect params (keyed by param name;
       `options` turns a param into a <select>, `toggle` into a checkbox).
       FX_PARAM_OVERRIDES adjusts a shared name per effect id. */
    var FX_PARAM_META = {
        ratio: { label: 'Ratio', min: 2, max: 64, step: 1 },
        queue: { label: 'Queue', min: 8, max: 32, step: 1 },
        strength: { label: 'Strength', min: 0, max: 2, step: 0.05 },
        freq: { label: 'Frequency', min: 1, max: 40, step: 1 },
        amp: { label: 'Amplitude', min: 0, max: 32, step: 1 },
        angle: { label: 'Angle', min: 0, max: 180, step: 1 },
        wave: { label: 'Wave', min: 0, max: 1, step: 0.05 },
        sheen: { label: 'Sheen', min: 0, max: 1, step: 0.05 },
        scale: { label: 'Dot size', min: 2, max: 16, step: 1 },
        mode: { label: 'Dot mode', options: [['0', 'Round'], ['1', 'Line'], ['2', 'Square']] },
        contrast: { label: 'Contrast', min: 0.5, max: 3, step: 0.05 },
        thresh: { label: 'Threshold', min: 0, max: 1, step: 0.05 },
        grit: { label: 'Grit', min: 0, max: 1, step: 0.05 },
        streaks: { label: 'Streaks', min: 0, max: 1, step: 0.05 },
        radius: { label: 'Radius', min: 1, max: 16, step: 1 },
        amount: { label: 'Amount', min: 0, max: 1, step: 0.05 },
        spray: { label: 'Spray', min: 0, max: 1, step: 0.05 },
        invert: { label: 'Invert', toggle: true },
        cell: { label: 'Cell size', min: 2, max: 24, step: 1 },
        size: { label: 'Size', min: 0.1, max: 1, step: 0.05 },
        jitter: { label: 'Jitter', min: 0, max: 12, step: 1 },
        warp: { label: 'Warp', min: 0, max: 20, step: 0.5 },
        shift: { label: 'Shift', min: 0, max: 24, step: 1 },
        tint: { label: 'Tint', min: 0, max: 1, step: 0.05 },
        spread: { label: 'Spread', min: 0, max: 1, step: 0.05 },
        fold: { label: 'Fold', min: 0, max: 2, step: 0.05 },
        radial: { label: 'Radial', min: 0, max: 1, step: 0.05 },
        blocks: { label: 'Blocks', min: 1, max: 16, step: 1 },
        maxShift: { label: 'Max shift', min: 0, max: 32, step: 1 },
        prob: { label: 'Probability', min: 0, max: 1, step: 0.05 },
        grid: { label: 'Grid', min: 2, max: 8, step: 1 },
        scan: { label: 'Scanlines', min: 0, max: 1, step: 0.05 },
        leaks: { label: 'Leaks', min: 1, max: 6, step: 1 },
        flicker: { label: 'Flicker', min: 0, max: 1, step: 0.05 }
    };

    /* Per-effect range overrides for shared param names. */
    var FX_PARAM_OVERRIDES = {
        glass_mass: { freq: { label: 'Frequency', min: 0.02, max: 0.25, step: 0.01 } },
        iridescent_chrome: { freq: { label: 'Frequency', min: 1, max: 12, step: 0.25 } },
        risograph_grain: { scale: { label: 'Grain scale', min: 0.1, max: 3, step: 0.05 } },
        stencil_offset: { jitter: { label: 'Porous jitter', min: 0, max: 1, step: 0.05 } }
    };

    /* Category display order for the effect pickers. */
    var FX_CATEGORY_ORDER = ['Dither', 'Glass & Chrome', 'Halftone & Print',
        'Photocopy & Grit', 'CRT, Glitch & Glow'];

    /* Stage chip labels for pair-mode cards (registry `stage` 1/2/3). */
    var FX_STAGE_LABELS = { 1: '[OPTICS]', 2: '[PATTERN]', 3: '[FINISH]' };

    function fxCategories() {
        var reg = (typeof F !== 'undefined' && F.EFFECT_REGISTRY) || {};
        var seen = [], out = [];
        for (var k in reg) {
            if (!Object.prototype.hasOwnProperty.call(reg, k)) continue;
            var cat = reg[k].category || 'Other';
            if (seen.indexOf(cat) < 0) { seen.push(cat); out.push(cat); }
        }
        out.sort(function (a, b) {
            var ia = FX_CATEGORY_ORDER.indexOf(a), ib = FX_CATEGORY_ORDER.indexOf(b);
            if (ia < 0) ia = 1e9;
            if (ib < 0) ib = 1e9;
            return ia - ib;
        });
        return out;
    }

    function fxEntryItems(cat) {
        var reg = (typeof F !== 'undefined' && F.EFFECT_REGISTRY) || {};
        var out = [];
        for (var k in reg) {
            if (!Object.prototype.hasOwnProperty.call(reg, k)) continue;
            if ((reg[k].category || 'Other') === cat) out.push([k, reg[k]]);
        }
        return out;
    }

    /* Mix + param controls for one active stack item, inside a compact
       <details open> card. `pair` adds the stage chip and Remove button. */
    function buildFxItemCard(item, entry, pair) {
        var muted = item.mix === 0;
        var det = h('details', { class: 'fx-card' + (muted ? ' muted' : '') });
        det.open = true;
        var sum = h('summary');
        if (pair) {
            sum.appendChild(h('span', {
                class: 'fx-stage',
                text: FX_STAGE_LABELS[(entry && entry.stage) || 2] || 'Pattern'
            }));
        }
        sum.appendChild(document.createTextNode((entry && entry.label) || item.id));
        if (muted) sum.appendChild(document.createTextNode(' (muted)'));
        det.appendChild(sum);

        /* Compact action row: Enable toggle (+ Remove in pair mode).
           UI-only: toggling just swaps item.mix; engine untouched. */
        var actions = h('div', { class: 'fx-card-actions' });
        var enId = nextId();
        var en = h('input', { type: 'checkbox', id: enId });
        en.checked = !muted;
        en.addEventListener('change', function () {
            if (en.checked) {
                item.mix = item._savedMix !== undefined ? item._savedMix : 1;
            } else {
                if (item.mix !== 0) item._savedMix = item.mix;
                item.mix = 0;
            }
            buildEffects();
            schedulePreview();
        });
        actions.appendChild(en);
        actions.appendChild(h('label', { for: enId, text: 'Enable', style: 'flex:1' }));
        if (pair) {
            var rm = h('button', {
                class: 'fx-rm',
                'aria-label': 'Remove ' + ((entry && entry.label) || item.id),
                text: 'Remove \u00D7'
            });
            rm.addEventListener('click', function () {
                var arr = state.recipe.effects.items || [];
                var idx = arr.indexOf(item);
                if (idx >= 0) arr.splice(idx, 1);
                buildEffects();
                schedulePreview();
            });
            actions.appendChild(rm);
        }
        det.appendChild(actions);

        det.appendChild(sliderRow('Mix', 0, 1, 0.05,
            item.mix !== undefined ? item.mix : 1,
            function (v) { return v.toFixed(2); },
            function (v) { item.mix = v; schedulePreview(); }).row);

        var defaults = (entry && entry.defaults) || {};
        var params = item.params || (item.params = {});
        for (var key in defaults) {
            if (!Object.prototype.hasOwnProperty.call(defaults, key)) continue;
            appendFxParam(det, params, defaults, key, item.id);
        }
        return det;
    }

    function appendFxParam(det, params, defaults, key, fxId) {
        var ov = FX_PARAM_OVERRIDES[fxId];
        var meta = (ov && ov[key]) || FX_PARAM_META[key] || {
            label: key,
            min: 0,
            max: Number.isInteger(defaults[key]) ? Math.max(2, defaults[key] * 4) : 1,
            step: Number.isInteger(defaults[key]) ? 1 : 0.05
        };
        if (meta.toggle) {
            var cbId = nextId();
            var cb = h('input', { type: 'checkbox', id: cbId });
            cb.checked = !!(params[key] !== undefined ? params[key] : defaults[key]);
            cb.addEventListener('change', function () {
                params[key] = cb.checked ? 1 : 0;
                schedulePreview();
            });
            var row = h('div', { class: 'row' });
            row.appendChild(cb);
            row.appendChild(h('label', { for: cbId, text: meta.label, style: 'flex:1' }));
            det.appendChild(row);
            return;
        }
        if (meta.options) {
            det.appendChild(selectRow(meta.label, meta.options,
                String(params[key] !== undefined ? params[key] : defaults[key]),
                function (v) { params[key] = Number(v); schedulePreview(); }).row);
        } else {
            var fmt = meta.step >= 1
                ? function (v) { return String(Math.round(v)); }
                : function (v) { return v.toFixed(2); };
            det.appendChild(sliderRow(meta.label, meta.min, meta.max, meta.step,
                params[key] !== undefined ? params[key] : defaults[key], fmt,
                function (v) { params[key] = v; schedulePreview(); }).row);
        }
    }

    function buildEffects() {
        var box = $('fxControls');
        box.innerHTML = '';
        var e = state.recipe.effects;
        var items = e.items || (e.items = []);

        /* Stack mode: one effect at a time vs. multiple / pair effects */
        var smId = nextId();
        var smRow = h('div', { class: 'row' });
        var sm = h('input', { type: 'checkbox', id: smId });
        sm.checked = !!e.stackMode;
        sm.addEventListener('change', function () {
            e.stackMode = sm.checked;
            if (!sm.checked) e.items = items.slice(-1);
            buildEffects();
            schedulePreview();
        });
        smRow.appendChild(sm);
        smRow.appendChild(h('label', { for: smId, text: 'Allow multiple / pair effects', style: 'flex:1' }));
        box.appendChild(smRow);

        var cats = fxCategories();
        if (!e.stackMode) {
            /* Single: one grouped <select>, None first */
            var selId = nextId();
            var sel = h('select', { id: selId });
            sel.appendChild(h('option', { value: '', text: 'None' }));
            for (var c = 0; c < cats.length; c++) {
                var og = h('optgroup', { label: cats[c] });
                var list = fxEntryItems(cats[c]);
                for (var k = 0; k < list.length; k++) {
                    og.appendChild(h('option', { value: list[k][0], text: list[k][1].label || list[k][0] }));
                }
                sel.appendChild(og);
            }
            sel.value = items.length ? items[items.length - 1].id : '';
            sel.addEventListener('change', function () {
                if (!sel.value) {
                    e.items = [];
                } else {
                    var entry = F.EFFECT_REGISTRY[sel.value];
                    e.items = [{ id: sel.value, mix: 1, params: Object.assign({}, entry.defaults) }];
                }
                buildEffects();
                schedulePreview();
            });
            var srow = h('div', { class: 'row' });
            srow.appendChild(h('label', { for: selId, text: 'Effects' }));
            srow.appendChild(sel);
            box.appendChild(srow);
        } else {
            /* Multiple / pair: one grouped <select>; already-added ids omitted */
            var addId = nextId();
            var add = h('select', { id: addId });
            add.appendChild(h('option', { value: '', text: '+ Add effect...' }));
            for (var c = 0; c < cats.length; c++) {
                var og = h('optgroup', { label: cats[c] });
                var list = fxEntryItems(cats[c]);
                for (var k = 0; k < list.length; k++) {
                    if (items.some(function (it) { return it.id === list[k][0]; })) continue;
                    og.appendChild(h('option', { value: list[k][0], text: list[k][1].label || list[k][0] }));
                }
                if (og.childNodes.length) add.appendChild(og);
            }
            add.addEventListener('change', function () {
                if (!add.value) return;
                var entry = F.EFFECT_REGISTRY[add.value];
                items.push({ id: add.value, mix: 1, params: Object.assign({}, entry.defaults) });
                buildEffects();
                schedulePreview();
            });
            var arow = h('div', { class: 'row' });
            arow.appendChild(h('label', { for: addId, text: 'Effects' }));
            arow.appendChild(add);
            box.appendChild(arow);
        }

        /* Active items: display sorted by stage (UI-only; engine sorts too) */
        var reg = F.EFFECT_REGISTRY || {};
        var ordered = items.slice().sort(function (a, b) {
            var sa = (reg[a.id] && reg[a.id].stage) || 2;
            var sb = (reg[b.id] && reg[b.id].stage) || 2;
            return sa - sb;
        });
        for (var i = 0; i < ordered.length; i++) {
            (function (item) {
                box.appendChild(buildFxItemCard(item, reg[item.id], !!e.stackMode));
            })(ordered[i]);
        }

        /* Legacy tone flags stay, collapsed into one details block */
        var tone = h('details', { class: 'fx-tone' });
        tone.appendChild(h('summary', { text: 'Tone adjustments' }));
        var toneBody = h('div', { class: 'fx-tone-body' });
        tone.appendChild(toneBody);

        toneBody.appendChild(h('div', { class: 'hint',
            text: 'Pipeline order: ' + EFFECT_ORDER.join(' \u2192 ') }));

        for (var i = 0; i < EFFECT_ORDER.length; i++) {
            (function (name) {
                var meta = EFFECT_META[name];
                var cfg = e[name] || (e[name] = { on: false, value: 1 });
                var head = h('div', { class: 'row' });
                var lid = nextId();
                var on = h('input', { type: 'checkbox', id: lid });
                on.checked = !!cfg.on;
                on.addEventListener('change', function () {
                    cfg.on = on.checked;
                    buildEffects();
                    schedulePreview();
                });
                head.appendChild(on);
                head.appendChild(h('label', { for: lid, text: meta.label, style: 'flex:1' }));
                toneBody.appendChild(head);

                var fmt = meta.step >= 1
                    ? function (v) { return String(Math.round(v)); }
                    : function (v) { return v.toFixed(2); };
                var s = sliderRow('', meta.min, meta.max, meta.step, cfg.value, fmt,
                    function (v) { cfg.value = v; schedulePreview(); });
                if (name === 'saturation') s.input.classList.add('slider-sat');
                s.input.setAttribute('aria-label', meta.label + ' value');
                s.input.disabled = !cfg.on;
                if (!cfg.on) s.row.style.opacity = '0.45';
                toneBody.appendChild(s.row);
            })(EFFECT_ORDER[i]);
        }
        box.appendChild(tone);
        updateTabBadges();
    }

    /* ---------------------------------------------------------------- *
     * PBR controls
     * ---------------------------------------------------------------- */
    function buildPbr() {
        var box = $('pbrControls');
        box.innerHTML = '';
        var p = state.pbrOpts;
        box.appendChild(sliderRow('Normal str', 0, 8, 0.1, p.normalStrength,
            function (v) { return v.toFixed(1); },
            function (v) { p.normalStrength = v; schedulePreview(); }).row);
        box.appendChild(sliderRow('Rough lo', 0, 1, 0.01, p.roughLo,
            function (v) { return v.toFixed(2); },
            function (v) { p.roughLo = v; schedulePreview(); }).row);
        box.appendChild(sliderRow('Rough hi', 0, 1, 0.01, p.roughHi,
            function (v) { return v.toFixed(2); },
            function (v) { p.roughHi = v; schedulePreview(); }).row);
        box.appendChild(sliderRow('AO radius', 0, 16, 1, p.aoRadius,
            function (v) { return String(Math.round(v)); },
            function (v) { p.aoRadius = Math.round(v); schedulePreview(); }).row);
        box.appendChild(sliderRow('AO strength', 0, 3, 0.05, p.aoStrength,
            function (v) { return v.toFixed(2); },
            function (v) { p.aoStrength = v; schedulePreview(); }).row);
    }

    /* ---------------------------------------------------------------- *
     * Viewport controls
     * ---------------------------------------------------------------- */
    var VIEW_MODES = ['albedo', 'height', 'normal', 'roughness', 'ao'];

    function buildView() {
        var box = $('viewControls');
        box.innerHTML = '';
        var seg = h('div', { class: 'seg' });
        for (var i = 0; i < VIEW_MODES.length; i++) {
            (function (m) {
                var b = h('button', { text: m, class: state.viewport === m ? 'on' : '' });
                b.addEventListener('click', function () {
                    state.viewport = m;
                    buildView();
                    updateStatus();
                    drawResult();
                });
                seg.appendChild(b);
            })(VIEW_MODES[i]);
        }
        box.appendChild(seg);
        box.appendChild(h('div', { class: 'hint',
            text: 'albedo = dithered render; others derived from the height field. ' +
                  'PBR export writes all five maps.' }));

        var seam = h('div', { class: 'row' });
        var lid = nextId();
        var chk = h('input', { type: 'checkbox', id: lid });
        chk.checked = !!state.seamCheck;
        var lab = h('label', { style: 'flex:1', text: 'Seam check (wrap edges)', for: lid });
        chk.addEventListener('change', function () {
            state.seamCheck = chk.checked;
            drawResult();
        });
        seam.appendChild(lab); seam.appendChild(chk);
        box.appendChild(seam);
    }

    /* ---------------------------------------------------------------- *
     * Inspector tabs (Math / Color / Effects)
     * ---------------------------------------------------------------- */
    var INSPECTOR_TABS = ['Math', 'Color', 'Effects'];
    var inspectorTabsWired = false;

    function selectInspectorTab(key, moveFocus) {
        if (INSPECTOR_TABS.indexOf(key) === -1) key = 'Math';
        for (var i = 0; i < INSPECTOR_TABS.length; i++) {
            var k = INSPECTOR_TABS[i];
            var tab = $('tab' + k);
            var panel = $('panel' + k);
            if (!tab || !panel) continue;
            var on = (k === key);
            tab.setAttribute('aria-selected', on ? 'true' : 'false');
            tab.tabIndex = on ? 0 : -1;
            panel.hidden = !on;
        }
        try { localStorage.setItem('fd_active_tab', key); } catch (err) { /* private mode */ }
        if (moveFocus) {
            var t = $('tab' + key);
            if (t) t.focus();
        }
    }

    function updateTabBadges() {
        var color = state.recipe.color || {};
        var dot = $('tabColorDot');
        if (dot) {
            var show = color.mode === 'cosine' ||
                (state.recipe.math && state.recipe.math.mode === 'loop' && (color.cycleSpeed || 0) > 0);
            dot.hidden = !show;
        }
        var badge = $('tabFxBadge');
        if (badge) {
            var items = (state.recipe.effects && state.recipe.effects.items) || [];
            badge.textContent = String(items.length);
            badge.hidden = items.length === 0;
        }
    }

    function initInspectorTabs() {
        if (inspectorTabsWired) return;
        inspectorTabsWired = true;
        var tabs = [];
        for (var i = 0; i < INSPECTOR_TABS.length; i++) {
            (function (key) {
                var tab = $('tab' + key);
                if (!tab) return;
                tabs.push(tab);
                tab.addEventListener('click', function () {
                    selectInspectorTab(key, false);
                });
            })(INSPECTOR_TABS[i]);
        }
        var list = document.querySelector('.tabs[role="tablist"]');
        if (list) {
            list.addEventListener('keydown', function (e) {
                var idx = tabs.indexOf(document.activeElement);
                if (idx === -1) return;
                var next = null;
                if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
                else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
                else if (e.key === 'Home') next = 0;
                else if (e.key === 'End') next = tabs.length - 1;
                if (next !== null) {
                    e.preventDefault();
                    selectInspectorTab(INSPECTOR_TABS[next], true);
                }
            });
        }
        var saved = null;
        try { saved = localStorage.getItem('fd_active_tab'); } catch (err) { /* ignore */ }
        selectInspectorTab(saved && INSPECTOR_TABS.indexOf(saved) !== -1 ? saved : 'Math', false);
    }

    function buildAllUI() {
        buildSource();
        buildPalette();
        buildEffects();
        buildPbr();
        buildView();
        initInspectorTabs();
        updateTabBadges();
        updateStatus();
    }
    /* ---------------------------------------------------------------- *
     * Rendering pipeline
     * ---------------------------------------------------------------- */
    var PREVIEW_MAX = 256;   /* live preview resolution cap */
    var FULL_MAX = 1024;     /* sanity cap for full renders */

    /* Get the custom image as an ImageData downscaled so its long side
       is <= maxSide (used to keep live previews cheap). */
    function scaledCustom(maxSide) {
        var ci = state.customImage;
        var W = ci.width, H = ci.height;
        if (Math.max(W, H) <= maxSide) return ci.imageData;
        var s = maxSide / Math.max(W, H);
        var w = Math.max(1, Math.round(W * s));
        var h = Math.max(1, Math.round(H * s));
        var src = document.createElement('canvas');
        src.width = W; src.height = H;
        src.getContext('2d').putImageData(ci.imageData, 0, 0);
        var dst = document.createElement('canvas');
        dst.width = w; dst.height = h;
        var dctx = dst.getContext('2d');
        dctx.imageSmoothingEnabled = true;
        dctx.drawImage(src, 0, 0, w, h);
        return dctx.getImageData(0, 0, w, h);
    }

    function previewRecipe() {
        var r = clone(state.recipe);
        r.__preview = true;
        if (r.math.mode === 'loop' && r.math.loop) {
            /* Loop previews render at loopRes (192-384), NOT capped by
               PREVIEW_MAX so the 320/384 options stay crisp. */
            var lr = Math.min(384, Math.max(64, r.math.loop.loopRes || 256));
            if (state.loopPlaying) {
                /* R2: elastic chassis — while animating, keep the canvas's
                   current aspect ratio: loopRes becomes the longest edge
                   and the short edge scales proportionally (w/h). */
                var cw = (state.result && state.result.width) || currentRes();
                var ch = (state.result && state.result.height) || currentRes();
                if (cw >= ch) {
                    r.width = lr;
                    r.height = Math.max(1, Math.round(lr * ch / cw));
                } else {
                    r.height = lr;
                    r.width = Math.max(1, Math.round(lr * cw / ch));
                }
            } else {
                r.width = lr;
                r.height = lr;
            }
        } else {
            var res = Math.min(PREVIEW_MAX, currentRes());
            r.width = res;
            r.height = res;
        }
        return r;
    }

    function renderNow(recipe) {
        var r = recipe;
        if (r.math.generator && r.math.generator.type === 'custom') {
            if (!state.customImage) {
                /* No image loaded yet: fall back to fBM so previews still work */
                r.math.generator = { type: 'fbm', tiles: r.math.tiles || 3, octaves: 5, gain: 0.5 };
            } else {
                var maxSide = r.__preview ? PREVIEW_MAX : 4096;
                var img = scaledCustom(maxSide);
                var g = {};
                for (var k in r.math.generator) g[k] = r.math.generator[k];
                g.imageData = { rgba: img.data, width: img.width, height: img.height };
                r.math.generator = g;
            }
        }
        var t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        var res = F.renderRecipe(r);
        var t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        state.result = res;
        state.renderTimeMs = t1 - t0;
        state.pbr = F.buildPbrSet(res, state.pbrOpts);
        return res;
    }

    function schedulePreview() {
        if (state.previewTimer) clearTimeout(state.previewTimer);
        state.previewTimer = setTimeout(function () {
            state.previewTimer = null;
            /* Show the busy indicator, then yield once so the statusbar
               actually paints before the synchronous render blocks it. */
            setBusy('preview');
            setTimeout(function () {
                try {
                    renderNow(previewRecipe());
                    drawResult();
                    updateStatus();
                } catch (err) {
                    console.error(err);
                    toast('Render error: ' + err.message);
                } finally {
                    setBusy(null);
                }
            }, 0);
        }, 140);
    }

    function fullRender() {
        if (state.busy) return;
        state.busy = true;
        $('fullRenderBtn').disabled = true;
        $('renderTime').textContent = 'rendering\u2026';
        setBusy('full render');
        setTimeout(function () {
            try {
                var r = clone(state.recipe);
                var res = currentRes();
                if (r.math.generator.type === 'custom' && state.customImage) {
                    r.width = state.customImage.width;
                    r.height = state.customImage.height;
                } else {
                    r.width = Math.min(FULL_MAX, res);
                    r.height = Math.min(FULL_MAX, res);
                }
                renderNow(r);
                pushHistory();
                drawResult();
                updateStatus();
            } catch (err) {
                console.error(err);
                toast('Render error: ' + err.message);
            } finally {
                state.busy = false;
                $('fullRenderBtn').disabled = false;
                setBusy(null);
            }
        }, 30);
    }

    /* ---------------------------------------------------------------- *
     * Loop playback controller (requestAnimationFrame)
     * ---------------------------------------------------------------- */
    var loopRafId = 0;
    var loopLastFrame = 0;
    var loopModeAtSync = null;

    function prefersReducedMotion() {
        try {
            return !!(window.matchMedia &&
                window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (err) {
            return false;
        }
    }

    function syncDeckChrome() {
        /* X2b: keep the LCD strip + transport deck in step with loop
           playback. Every write is guarded — deck elements may be absent. */
        var isLoop = state.recipe.math.mode === 'loop';
        var playing = !!state.loopPlaying && isLoop;
        var lp = state.recipe.math.loop || {};
        if ($('lcdState')) {
            $('lcdState').textContent = !isLoop ? '\u25A0 STATIC'
                : (playing ? '\u25B6 LOOP' : '\u275A\u275A LOOP');
        }
        if ($('lcdPhase')) {
            $('lcdPhase').textContent = isLoop
                ? 'PH ' + ((lp.t != null ? lp.t : 0)).toFixed(2)
                : 'PH --';
        }
        var seek = $('seekBar');
        if (seek) {
            seek.disabled = !isLoop;
            if (isLoop) seek.value = String(lp.t != null ? lp.t : 0);
        }
        var pb = $('deckPlayBtn');
        if (pb) {
            /* Action glyph: \u275A\u275A while playing (press = pause), \u25B6 otherwise. */
            pb.setAttribute('aria-pressed', String(playing));
            pb.textContent = playing ? '\u275A\u275A' : '\u25B6';
        }
        var spd = $('deckSpeed');
        if (spd && isLoop) {
            spd.value = String(isFinite(lp.speed) ? lp.speed : 0);
        }
    }

    function refreshLoopStrip() {
        /* Strip refs only exist after buildLoopControls(); guard the call. */
        if (typeof updateLoopStripValues === 'function' && $('loopPlayBtn')) {
            updateLoopStripValues();
        }
        syncDeckChrome();
    }

    function stopLoopFrames() {
        if (loopRafId) { cancelAnimationFrame(loopRafId); loopRafId = 0; }
        loopLastFrame = 0;
    }

    function startLoopFrames() {
        if (!loopRafId) {
            loopLastFrame = 0;
            loopRafId = requestAnimationFrame(loopFrame);
        }
    }

    function syncLoopPlayback() {
        var mode = state.recipe.math.mode;
        var enteringLoop = mode === 'loop' && loopModeAtSync !== 'loop';
        loopModeAtSync = mode;
        if (mode !== 'loop') {
            state.loopPlaying = false;
        } else if (enteringLoop) {
            /* Switching into 'loop': auto-play unless the OS prefers reduced
               motion, in which case start paused (Play is still available). */
            state.loopPlaying = !prefersReducedMotion();
        }
        /* Already in 'loop' and not entering: keep loopPlaying as-is so an
           explicit Pause is never overridden by an unrelated sync call. */
        if (state.loopPlaying && mode === 'loop') startLoopFrames();
        else stopLoopFrames();   /* 0% idle CPU while not animating */
        refreshLoopStrip();
    }

    function toggleLoopPlayback() {
        if (state.recipe.math.mode !== 'loop') return;
        /* Explicit user intent overrides the reduced-motion preference. */
        state.loopPlaying = !state.loopPlaying;
        if (state.loopPlaying) startLoopFrames();
        else stopLoopFrames();
        if (!state.loopPlaying) {
            /* R2: Pause snaps the elastic canvas back to the selected
               square w x h and re-renders at full quality. */
            onCanvasSizeChange(currentRes());
        }
        refreshLoopStrip();
    }

    function loopFrame(now) {
        var lp = state.recipe.math.loop;
        if (!lp || !state.loopPlaying || state.recipe.math.mode !== 'loop') {
            stopLoopFrames();
            return;
        }
        if (!loopLastFrame) loopLastFrame = now;
        var dt = (now - loopLastFrame) / 1000;
        loopLastFrame = now;
        if (dt > 0.25) dt = 0.25;   /* clamp gaps (hidden tab, GC pause) */
        var speed = isFinite(lp.speed) ? lp.speed : 0;
        lp.t = F.wrap(lp.t + dt * speed, 1);
        syncDeckChrome();   /* X2b: per-frame seek bar / LCD / deck sync */
        var color = state.recipe.color;
        if (color && color.cycleSpeed > 0) {
            color.phase = F.wrap((color.phase || 0) + dt * Math.min(1, color.cycleSpeed), 1);
        }
        try {
            renderNow(previewRecipe());
            drawResult();
        } catch (err) {
            console.error(err);
            state.loopPlaying = false;
            stopLoopFrames();
            refreshLoopStrip();
            return;
        }
        refreshLoopStrip();
        loopRafId = requestAnimationFrame(loopFrame);
    }

    /* ---------------------------------------------------------------- *
     * Drawing to the viewport canvas
     * ---------------------------------------------------------------- */
    function putData(canvas, rgba, width, height) {
        /* Validate BEFORE mutating the canvas so a bad frame can never
           collapse the viewport (e.g. canvas.height = 0 -> single-line box). */
        if (!(width > 0) || !(height > 0)) {
            throw new Error('putData: invalid canvas size ' + width + 'x' + height);
        }
        if (!rgba || rgba.length !== width * height * 4) {
            throw new Error('putData: rgba length ' + (rgba ? rgba.length : 'null') +
                ' does not match ' + width + 'x' + height +
                ' (expected ' + (width * height * 4) + ' bytes)');
        }
        canvas.width = width;
        canvas.height = height;
        var ctx = canvas.getContext('2d');
        var img = ctx.createImageData(width, height);
        img.data.set(rgba);
        ctx.putImageData(img, 0, 0);
    }

    /* R2: elastic chassis — the display box is owned by the CSS custom
       properties on :root (--canvas-w, --canvas-ratio) via the #view
       stylesheet, so fitView must NOT lock inline pixel sizes measured
       from #viewportWrap. Clear any leftover inline sizing so the elastic
       CSS wins for every render resolution / aspect ratio. */
    function fitView(canvas, w, h) {
        if (canvas && canvas.style) {
            canvas.style.width = '';
            canvas.style.height = '';
        }
    }

    /* R2: elastic canvas sizing. Drives #stage width (--stage-w) and the
       #view box (--canvas-w / --canvas-ratio); mirrors the live bitmap
       size in the LCD strip. Both resolution selects stay in sync when
       the canvas is square and the option exists. */
    function applyElasticCanvasSize(w, h) {
        w = Math.max(1, Math.round(w) || 1);
        h = Math.max(1, Math.round(h) || 1);
        var rs = document.documentElement.style;
        rs.setProperty('--canvas-w', w + 'px');
        rs.setProperty('--stage-w', Math.max(460, w) + 'px');
        rs.setProperty('--canvas-ratio', w + ' / ' + h);
        if (w === h) {
            syncResSelect($('resSelect'), w);
            syncResSelect($('vizResSelect'), w);
        }
        if ($('lcdDims')) $('lcdDims').textContent = w + '\u00D7' + h;
    }

    /* Pick a <select> value only when that option actually exists. */
    function syncResSelect(sel, w) {
        if (!sel || !sel.options) return;
        var v = String(w);
        for (var i = 0; i < sel.options.length; i++) {
            if (sel.options[i].value === v) { sel.value = v; return; }
        }
    }

    /* R2: shared change handler for #resSelect and #vizResSelect.
       Static or paused Loop -> non-blocking fullRender (state.busy
       guarded). Playing Loop -> rAF frames resize proportionally from
       loopRes; Pause snaps back to square w x h in toggleLoopPlayback. */
    function onCanvasSizeChange(val) {
        var v = parseInt(val, 10);
        if (!isFinite(v) || v <= 0) return;
        applyElasticCanvasSize(v, v);
        var loopPlaying = state.recipe.math.mode === 'loop' && state.loopPlaying;
        if (!loopPlaying && !state.busy) fullRender();
    }

    function drawResult() {
        if (!state.result || !state.pbr) return;
        var canvas = $('view');
        var w = state.result.width, h = state.result.height;
        var data;
        if (state.viewport === 'albedo') data = state.result.rgba;
        else if (state.viewport === 'height') data = state.pbr.heightMap;
        else if (state.viewport === 'normal') data = state.pbr.normal;
        else if (state.viewport === 'roughness') data = state.pbr.roughness;
        else data = state.pbr.ao;

        if (state.seamCheck) {
            /* Mark the wrap boundaries (image edges) with thin accent lines:
               when the texture tiles seamlessly the edges continue smoothly,
               so any discontinuity along these lines is a visible seam. */
            putData(canvas, data, w, h);
            var ctx = canvas.getContext('2d');
            ctx.save();
            ctx.strokeStyle = 'rgba(232,168,76,0.9)';
            ctx.lineWidth = Math.max(1, Math.round(w / 256));
            ctx.beginPath();
            ctx.moveTo(0.5, 0); ctx.lineTo(0.5, h);
            ctx.moveTo(w - 0.5, 0); ctx.lineTo(w - 0.5, h);
            ctx.moveTo(0, 0.5); ctx.lineTo(w, 0.5);
            ctx.moveTo(0, h - 0.5); ctx.lineTo(w, h - 0.5);
            ctx.stroke();
            ctx.restore();
        } else {
            putData(canvas, data, w, h);
        }
        /* Keep the on-screen box constant regardless of bitmap resolution,
           so cheap previews never make the image shrink. */
        fitView(canvas, w, h);
    }

    /* ---------------------------------------------------------------- *
     * History pills
     * ---------------------------------------------------------------- */
    var HISTORY_MAX = 12;

    function pushHistory() {
        var snap = {
            recipe: clone(state.recipe),
            seed: state.recipe.math.seed >>> 0,
            time: new Date()
        };
        /* de-dup identical recipes */
        for (var i = 0; i < state.history.length; i++) {
            if (JSON.stringify(state.history[i].recipe) === JSON.stringify(snap.recipe)) {
                state.historyActive = i;
                renderHistory();
                return;
            }
        }
        /* Non-destructive: always prepend at the newest end and move the
           active pill there. Never splice mid-history — the previously
           active recipe stays restorable, so Randomize / Surprise cannot
           destroy it. Trim the oldest when full, and say so. */
        state.history.unshift(snap);
        if (state.history.length > HISTORY_MAX) {
            state.history.pop();
            toast('History full \u2014 trimmed the oldest recipe (kept ' +
                HISTORY_MAX + ')');
        }
        state.historyActive = 0;
        renderHistory();
    }

    function renderHistory() {
        var box = $('history');
        box.innerHTML = '';
        for (var i = 0; i < state.history.length; i++) {
            (function (idx) {
                var item = state.history[idx];
                var active = idx === state.historyActive;
                /* Real buttons: keyboard-reachable, aria-pressed exposes the
                   selected state without relying on color alone. */
                var pill = h('button', {
                    class: 'pill' + (active ? ' active' : ''),
                    type: 'button',
                    'aria-pressed': active ? 'true' : 'false'
                });
                var pal = item.recipe.color.palette; /* palette captured with this history item */
                /* Fix #8: cosine histories show their true IQ gradient, and
                   loop histories name the loop type, not a static generator. */
                var hexList = item.recipe.color.mode === 'cosine'
                    ? F.iqCosinePalette(item.recipe.color.cosine, item.recipe.color.phase,
                        item.recipe.color.cosine.cycles, 4)
                    : paletteSpecList(pal);
                var dot = h('span', { class: 'dot',
                    style: 'background:linear-gradient(90deg,' +
                        hexList.slice(0, 3).join(',') + ')' });
                pill.appendChild(dot);
                var mathLabel;
                if (item.recipe.math.mode === 'loop') {
                    var lp = item.recipe.math.loop || {};
                    var entry = F.LOOP_REGISTRY[lp.type];
                    mathLabel = entry ? entry.label : 'Loop';
                } else {
                    var gtype = item.recipe.math.generator.type;
                    mathLabel = GEN_META[gtype] ? GEN_META[gtype].label : gtype;
                }
                pill.appendChild(document.createTextNode('#' + item.seed + ' \u00B7 ' + mathLabel));
                pill.title = new Date(item.time).toLocaleTimeString();
                pill.addEventListener('click', function () {
                    restoreHistory(idx);
                });
                box.appendChild(pill);
            })(i);
        }
        var hBtn = $('historyToggleBtn');
        if (hBtn) hBtn.textContent = 'History (' + state.history.length + ')';
    }

    function restoreHistory(idx) {
        /* Fix #7: restoring mid-render would stomp the running job. */
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        var item = state.history[idx];
        if (!item) return;
        state.recipe = F.migrateRecipe(clone(item.recipe));
        state.historyActive = idx;
        renderHistory();
        buildAllUI();
        syncModeToggle();
        syncLoopPlayback();   /* static<->loop history swaps start/stop rAF */
        applyElasticCanvasSize(currentRes(), currentRes());   /* R2: elastic vars + LCD sync */
        fullRender();
    }
    /* ---------------------------------------------------------------- *
     * Custom image upload + palette extraction
     * ---------------------------------------------------------------- */
    function handleImageFile(file) {
        if (!file) return;
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
            var W = img.naturalWidth, H = img.naturalHeight;
            var cap = 1024;
            if (W > cap || H > cap) {
                var s = cap / Math.max(W, H);
                W = Math.max(1, Math.round(W * s));
                H = Math.max(1, Math.round(H * s));
            }
            var cv = document.createElement('canvas');
            cv.width = W; cv.height = H;
            var ctx = cv.getContext('2d');
            ctx.drawImage(img, 0, 0, W, H);
            var rgba = ctx.getImageData(0, 0, W, H);

            /* sRGB bytes -> linear RGB Float32Array */
            var lin = new Float32Array(W * H * 3);
            for (var p = 0; p < W * H; p++) {
                lin[p * 3] = F.srgbToLinear(rgba.data[p * 4] / 255);
                lin[p * 3 + 1] = F.srgbToLinear(rgba.data[p * 4 + 1] / 255);
                lin[p * 3 + 2] = F.srgbToLinear(rgba.data[p * 4 + 2] / 255);
            }
            var pal = F.extractPaletteOklab(lin, W, H, 8, state.recipe.math.seed >>> 0);
            state.customImage = {
                imageData: rgba,
                rgba: rgba.data,
                width: W, height: H,
                linear: lin,
                palette: pal
            };
            state.recipe.color.palette = { kind: 'custom',
                hexes: pal.map(function (e) { return e.hex; }) };
            state.recipe.math.generator = { type: 'custom' };
            URL.revokeObjectURL(url);
            buildSource(); buildPalette();
            toast('Image loaded \u2014 palette extracted (' + pal.length + ' colors)');
            schedulePreview();
        };
        img.onerror = function () {
            URL.revokeObjectURL(url);
            toast('Could not read that image.');
        };
        img.src = url;
    }

    /* ---------------------------------------------------------------- *
     * Recipe save / load
     * ---------------------------------------------------------------- */
    function recipeToJson(recipe) {
        var copy = clone(recipe);
        if (copy.math && copy.math.generator && copy.math.generator.imageData) {
            copy.math.generator.imageData = {
                width: copy.math.generator.imageData.width,
                height: copy.math.generator.imageData.height,
                note: 'image bytes not stored; re-upload the image'
            };
        }
        return JSON.stringify(copy, null, 2);
    }

    function applyLoadedRecipe(obj) {
        if (!obj || typeof obj !== 'object') throw new Error('not a recipe object');
        /* The engine normalizer understands every shape: current
           {math,color,effects} recipes and all legacy flat recipes. */
        state.recipe = F.migrateRecipe(obj);
        buildAllUI();
        if (typeof syncLoopPlayback === 'function') syncLoopPlayback();
        fullRender();
    }

    function saveRecipe() {
        var blob = new Blob([recipeToJson(state.recipe)], { type: 'application/json' });
        downloadBlob(blob, 'fractdith_recipe_' + (state.recipe.math.seed >>> 0) + '.json');
        toast('Recipe saved');
    }

    function loadRecipeFile(file) {
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
            try {
                applyLoadedRecipe(JSON.parse(String(reader.result)));
                toast('Recipe loaded');
            } catch (err) {
                toast('Invalid recipe file: ' + err.message);
            }
        };
        reader.readAsText(file);
    }

    /* ---------------------------------------------------------------- *
     * PNG / PBR export
     * ---------------------------------------------------------------- */
    function canvasFromRgba(rgba, width, height) {
        var cv = document.createElement('canvas');
        cv.width = width; cv.height = height;
        var ctx = cv.getContext('2d');
        var img = ctx.createImageData(width, height);
        img.data.set(rgba);
        ctx.putImageData(img, 0, 0);
        return cv;
    }

    function downloadPng(canvas, filename) {
        canvas.toBlob(function (blob) {
            if (!blob) { toast('PNG encode failed'); return; }
            downloadBlob(blob, filename);
        }, 'image/png');
    }

    /* Shared offscreen export: renders a fresh frame at the export size
       WITHOUT touching state.result/state.pbr or stopping live loop playback. */
    function exportImage(mime, ext) {
        if (!state.result) { toast('Nothing rendered yet'); return; }
        var w, h;
        if (state.recipe.math.mode === 'loop') {
            /* HD loop export: 512, or 1024 when the viewport res is 1024+.
               generateLoop is deterministic, so this freezes the exact
               current type/t/params offscreen. */
            w = h = Math.max(512, Math.min(1024, currentRes() >= 1024 ? 1024 : 512));
        } else if (state.recipe.math.generator.type === 'custom' && state.customImage) {
            w = Math.min(4096, state.customImage.width);
            h = Math.min(4096, state.customImage.height);
        } else {
            w = h = currentRes();
        }
        var r = clone(state.recipe);
        r.width = w;
        r.height = h;
        if (r.math.generator && r.math.generator.type === 'custom') {
            if (!state.customImage) {
                /* No image loaded yet: mirror the preview fallback (fBM). */
                r.math.generator = { type: 'fbm', tiles: r.math.tiles || 3, octaves: 5, gain: 0.5 };
            } else {
                var img = scaledCustom(4096);
                var g = {};
                for (var k in r.math.generator) g[k] = r.math.generator[k];
                g.imageData = { rgba: img.data, width: img.width, height: img.height };
                r.math.generator = g;
            }
        }
        setBusy('export');
        var res;
        try {
            res = F.renderRecipe(r);   /* offscreen render; state.result untouched */
        } catch (err) {
            console.error(err);
            setBusy(null);
            toast('Export failed: ' + err.message);
            return;
        }
        setBusy(null);
        var cv = canvasFromRgba(res.rgba, res.width, res.height);
        var filename = 'fractdith_' + (state.recipe.math.seed >>> 0) + '.' + ext;
        function finish(blob) {
            if (!blob) { toast(ext.toUpperCase() + ' encode failed'); return; }
            downloadBlob(blob, filename);
            toast(ext.toUpperCase() + ' exported (' + res.width + '\u00d7' + res.height + ')');
        }
        if (mime === 'image/jpeg') {
            /* JPEG has no alpha: composite onto the opaque app background. */
            var bg = document.createElement('canvas');
            bg.width = res.width; bg.height = res.height;
            var bctx = bg.getContext('2d');
            bctx.fillStyle = '#0e1014';
            bctx.fillRect(0, 0, res.width, res.height);
            bctx.drawImage(cv, 0, 0);
            bg.toBlob(function (blob) { finish(blob); }, 'image/jpeg', 0.92);
        } else {
            cv.toBlob(function (blob) { finish(blob); }, 'image/png');
        }
    }

    function exportPng() { exportImage('image/png', 'png'); }

    function exportJpg() { exportImage('image/jpeg', 'jpg'); }

    function exportPbr() {
        if (!state.result || !state.pbr) { toast('Nothing rendered yet'); return; }
        var seed = state.recipe.math.seed >>> 0;
        var w = state.result.width, h = state.result.height;
        var maps = [
            ['albedo', state.pbr.albedo],
            ['height', state.pbr.heightMap],
            ['normal', state.pbr.normal],
            ['roughness', state.pbr.roughness],
            ['ao', state.pbr.ao]
        ];
        for (var i = 0; i < maps.length; i++) {
            (function (name, data, idx) {
                setTimeout(function () {
                    var cv = canvasFromRgba(data, w, h);
                    downloadPng(cv, 'fractdith_' + seed + '_' + name + '.png');
                    if (idx === maps.length - 1) {
                        var blob = new Blob([recipeToJson(state.recipe)],
                            { type: 'application/json' });
                        downloadBlob(blob, 'fractdith_' + seed + '_recipe.json');
                        toast('PBR set exported (' + maps.length + ' maps + recipe)');
                    }
                }, idx * 180);
            })(maps[i][0], maps[i][1], i);
        }
    }

    /* ---------------------------------------------------------------- *
     * Randomize
     * ---------------------------------------------------------------- */
    function doRandomize() {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        if ($('lockSeed').checked) {
            toast('Seed locked \u2014 unlock to randomize');
            return;
        }
        var newSeed = (Math.floor(Math.random() * 0x100000000)) >>> 0;
        $('seedInput').value = newSeed;
        /* Seed only: the whole recipe (generator, palette, dither, effects)
           stays exactly as it is; the new seed just re-rolls the texture. */
        state.recipe.math.seed = newSeed;
        updateStatus();
        fullRender();
        toast('New seed ' + newSeed);
    }

    /* Surprise: fully random recipe (generator + palette + dither + effects).
       Honors the seed lock like Randomize does. */
    function doSurprise() {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        if ($('lockSeed').checked) {
            toast('Seed locked \u2014 unlock to surprise');
            return;
        }
        var seed = (Math.floor(Math.random() * 0x100000000)) >>> 0;
        state.recipe = F.randomizeRecipe(seed);
        /* Render at the currently selected resolution, not the recipe's own. */
        var res = currentRes();
        state.recipe.width = res;
        state.recipe.height = res;
        $('seedInput').value = seed;
        buildAllUI();
        updateStatus();
        fullRender();
        var gtype = state.recipe.math.generator.type;
        var formula = formulaFor(gtype);
        toast('Surprise! ' + (GEN_META[gtype] ? GEN_META[gtype].label : gtype) +
            ' \u00B7 seed ' + seed + (formula ? ' \u00B7 ' + formula : ''));
    }

    /* ---------------------------------------------------------------- *
     * Sidebar randomizers — each touches ONLY its own recipe category
     * ---------------------------------------------------------------- */
    function randomizeMath() {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        if (state.recipe.math.mode === 'loop') {
            /* Loops: roll a random registry entry with fresh default params.
               buildSource() rebuilds the loop controls (type select + sliders). */
            var keys = Object.keys(F.LOOP_REGISTRY);
            var key = keys[(Math.random() * keys.length) | 0];
            var entry = F.LOOP_REGISTRY[key];
            var lp = state.recipe.math.loop;
            lp.type = key;
            lp.params = clone(entry.defaults);
            buildSource();
            schedulePreview();
            toast('Loop randomized \u2014 ' + entry.label);
            return;
        }
        /* Roll type AND params together via the engine's randomizer
           (it never picks 'custom', which would need an uploaded image). */
        state.recipe.math.generator =
            F.randomizeRecipe((Math.random() * 0x100000000) >>> 0).math.generator;
        buildSource();
        fullRender();
        var gtype = state.recipe.math.generator.type;
        toast('Math randomized \u2014 ' + (GEN_META[gtype] ? GEN_META[gtype].label : gtype));
    }

    function randomizeColor() {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        var color = state.recipe.color;
        if (color.mode === 'cosine') {
            /* Deterministic roll: same seed -> same cosine params, cycles, phase. */
            var seed = (Math.random() * 0x100000000) >>> 0;
            var rng = F.makeRng(seed);
            var p = F.randomIqCosineParams(rng);
            color.cosine = {
                preset: 'custom',
                a: p.a.slice(0, 3),
                b: p.b.slice(0, 3),
                c: p.c.slice(0, 3),
                d: p.d.slice(0, 3),
                cycles: 1 + Math.floor(rng() * 4)
            };
            color.phase = rng();
            buildPalette();
            fullRender();
            toast('Color randomized \u2014 IQ Cosine');
        } else {
            var names = F.paletteNames();
            var name = names[Math.floor(Math.random() * names.length)];
            color.palette = { kind: 'builtin', name: name };
            if (!color.mode) color.mode = 'stops';
            buildPalette();
            fullRender();
            toast('Color randomized \u2014 ' + name);
        }
    }

    function randomizeEffects() {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        state.recipe.effects.seed = (Math.random() * 0x100000000) >>> 0;
        var reg = F.EFFECT_REGISTRY || {};
        var keys = Object.keys(reg);
        if (!keys.length) {
            toast('No effects registered \u2014 nothing to randomize');
            return;
        }
        if (!state.recipe.effects.stackMode) {
            /* Single: one random effect from the whole registry. */
            var key = keys[Math.floor(Math.random() * keys.length)];
            state.recipe.effects.items = [{
                id: key, mix: 1, params: Object.assign({}, reg[key].defaults)
            }];
        } else {
            /* Pair: 2 effects (30% chance 3) from distinct pipeline stages. */
            var groups = {};
            for (var i = 0; i < keys.length; i++) {
                var st = String(reg[keys[i]].stage);
                if (!groups[st]) groups[st] = [];
                groups[st].push(keys[i]);
            }
            var stages = Object.keys(groups);
            for (var j = stages.length - 1; j > 0; j--) {
                var r = Math.floor(Math.random() * (j + 1));
                var tmp = stages[j]; stages[j] = stages[r]; stages[r] = tmp;
            }
            var want = Math.min(Math.random() < 0.3 ? 3 : 2, stages.length);
            var picked = [];
            for (var s = 0; s < want; s++) {
                var list = groups[stages[s]];
                var pick = list[Math.floor(Math.random() * list.length)];
                picked.push({
                    id: pick, mix: 1, params: Object.assign({}, reg[pick].defaults)
                });
            }
            state.recipe.effects.items = picked;
        }
        buildEffects();
        fullRender();
        var names = state.recipe.effects.items.map(function (it) {
            var entry = reg[it.id];
            return (entry && entry.label) || it.id;
        });
        toast('Effects randomized \u2014 ' + names.join(' + '));
    }
    /* ---------------------------------------------------------------- *
     * Event wiring
     * ---------------------------------------------------------------- */
    function applySeedFromInput() {
        /* Fix #7: mid-render the canvas still shows the committed seed —
           revert the field so input/status never desync. */
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            $('seedInput').value = state.recipe.math.seed;
            return;
        }
        var v = parseInt($('seedInput').value, 10);
        if (!isFinite(v)) v = 0;
        v = v >>> 0;
        $('seedInput').value = v;
        state.recipe.math.seed = v;
        updateStatus();
        schedulePreview();
    }

    function syncModeToggle() {
        /* D6a: mirror the math mode onto the Static/Loop segmented toggle;
           aria-pressed exposes the active state without relying on color. */
        var isLoop = state.recipe.math.mode === 'loop';
        var sb = $('modeStaticBtn');
        if (sb) sb.setAttribute('aria-pressed', String(!isLoop));
        var lb = $('modeLoopBtn');
        if (lb) lb.setAttribute('aria-pressed', String(isLoop));
    }

    function switchMode(mode) {
        /* D6a: Static<->Loop switch. No-op when already active; blocked
           mid-render so the running job is never stomped (Fix #7 rule). */
        if (mode === state.recipe.math.mode) return;
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        state.recipe.math.mode = mode;
        syncModeToggle();
        syncLoopPlayback();
        updateTabBadges();
        buildSource();
        updateLoopStripValues();
        schedulePreview();
    }

    function stepSource(dir) {
        /* X2b: viz header < / > cycle the active source. Static mode skips
           'custom' (it needs a loaded image); loop mode cycles the registry.
           Defaults are reset for the new source, like the Source <select>. */
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        var isLoop = state.recipe.math.mode === 'loop';
        var keys = Object.keys(isLoop ? F.LOOP_REGISTRY : GEN_META);
        var pool = [];
        for (var i = 0; i < keys.length; i++) {
            if (!isLoop && keys[i] === 'custom') continue;
            pool.push(keys[i]);
        }
        if (!pool.length) return;
        var current = isLoop
            ? (state.recipe.math.loop ? state.recipe.math.loop.type : '')
            : state.recipe.math.generator.type;
        var idx = pool.indexOf(current);
        if (idx < 0) idx = pool.length - 1;   /* unknown source: step from the edge */
        var next = pool[((idx + dir) % pool.length + pool.length) % pool.length];
        if (isLoop) {
            var lp = state.recipe.math.loop || (state.recipe.math.loop = {});
            lp.type = next;
            lp.params = clone(F.LOOP_REGISTRY[next].defaults);
        } else {
            state.recipe.math.generator = defaultGenerator(next);
        }
        buildSource();
        updateStatus();
        schedulePreview();
    }

    function stepHistory(dir) {
        /* X2b: |< / >| history stepping. History is newest-first (index 0),
           so prev goes older (+1) and next goes newer (-1). */
        var idx = state.historyActive + dir;
        if (idx < 0 || idx >= state.history.length) return;
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        restoreHistory(idx);
    }

    /* ---------------------------------------------------------------- *
     * Preset catalog (P1): curated one-tap recipes. Entries are partial;
     * presetRecipe() normalizes them via F.migrateRecipe. stackMode true =
     * paired FX blend, false = single FX. Effect items: { id, mix, params }.
     * ---------------------------------------------------------------- */
    var FRACTDITH_PRESETS = [
        {
            id: 'riso-zine', name: 'Riso Zine', category: 'Print', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'domainwarp', warp: 1.2, octaves: 5, gain: 0.5 } },
                color: { palette: { kind: 'builtin', name: 'risograph' }, mode: 'stops' },
                effects: { stackMode: true, items: [
                    { id: 'halftoner', mix: 1, params: {} },
                    { id: 'risograph_grain', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'xerox-noir', name: 'Xerox Noir', category: 'Print', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'paper', grain: 0.4, scratches: 0.3, blotch: 0.5 } },
                color: { palette: { kind: 'builtin', name: 'noir' }, mode: 'stops' },
                effects: { stackMode: true, items: [
                    { id: 'photocopy', mix: 1, params: {} },
                    { id: 'off_register', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'etched-plate', name: 'Etched Plate', category: 'Print', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'marble', frequency: 6, angle: 30, warp: 1.2,
                        octaves: 4, gain: 0.5, grain: 0.3 } },
                color: { palette: { kind: 'builtin', name: 'indigo_paper' }, mode: 'stops' },
                effects: { stackMode: true, items: [
                    { id: 'engrave_hatch', mix: 1, params: {} },
                    { id: 'ink_smudge', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'refrakt-wave', name: 'Refrakt Wave', category: 'Optics', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'waves', waves: 9, angle: 45, warp: 0.9,
                        sharp: 0.4, octaves: 3, gain: 0.5 } },
                color: { palette: { kind: 'builtin', name: 'phosphor' }, mode: 'stops' },
                effects: { stackMode: true, items: [
                    { id: 'refrakt_glass', mix: 1, params: {} },
                    { id: 'glow_fx', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'liquid-glass', name: 'Liquid Glass', category: 'Optics', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'caustics', rays: 7, wobble: 0.8, sharp: 6 } },
                color: { palette: { kind: 'builtin', name: 'thermal' }, mode: 'stops' },
                effects: { stackMode: true, items: [
                    { id: 'glass_mass', mix: 1, params: {} },
                    { id: 'chromatic_aberration', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'chrome-foil', name: 'Chrome Foil', category: 'Optics', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'foil', jitter: 0.7, crease: 0.5,
                        wrinkle: 0.4, facet: 0.5 } },
                color: { palette: { kind: 'builtin', name: 'noir' }, mode: 'stops' },
                effects: { stackMode: false, items: [
                    { id: 'iridescent_chrome', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'candy-warp', name: 'Candy Warp', category: 'Psychedelic', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'domainwarp', warp: 1.4, octaves: 5, gain: 0.5 } },
                color: { palette: { kind: 'builtin', name: 'cyber_acid' }, mode: 'cosine',
                    cosine: cosineColor('candy', 2) },
                effects: { stackMode: false, items: [
                    { id: 'bayer', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'acid-crt', name: 'Acid CRT', category: 'Psychedelic', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'voronoi', jitter: 0.6 } },
                color: { palette: { kind: 'builtin', name: 'phosphor' }, mode: 'cosine',
                    cosine: cosineColor('rainbow', 2) },
                effects: { stackMode: true, items: [
                    { id: 'liquid_glitch', mix: 1, params: {} },
                    { id: 'lcd_static', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'sunset-coral', name: 'Sunset Coral', category: 'Psychedelic', isLoop: false,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'static',
                    generator: { type: 'reaction', preset: 'coral', steps: 450, disks: 10 } },
                color: { palette: { kind: 'builtin', name: 'terracotta' }, mode: 'cosine',
                    cosine: cosineColor('sunset', 1) },
                effects: { stackMode: true, items: [
                    { id: 'glow_fx', mix: 1, params: {} },
                    { id: 'film_burn', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'feigenbaum-zoom', name: 'Feigenbaum Zoom', category: 'Loops', isLoop: true,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'loop',
                    generator: { type: 'domainwarp', warp: 0.9, octaves: 5, gain: 0.5 },
                    loop: { type: 'mandelbrot_loop', t: 0.22, params: {} } },
                color: { palette: { kind: 'builtin', name: 'noir' }, mode: 'cosine',
                    cosine: cosineColor('ocean', 2) },
                effects: { stackMode: false, items: [
                    { id: 'glow_fx', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'droste-vortex', name: 'Droste Vortex', category: 'Loops', isLoop: true,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'loop',
                    generator: { type: 'domainwarp', warp: 0.9, octaves: 5, gain: 0.5 },
                    loop: { type: 'droste_spiral', t: 0.28, params: {} } },
                color: { palette: { kind: 'builtin', name: 'thermal' }, mode: 'cosine',
                    cosine: cosineColor('aqua', 2) },
                effects: { stackMode: false, items: [
                    { id: 'chromatic_aberration', mix: 1, params: {} }
                ] }
            }
        },
        {
            id: 'julia-prism', name: 'Julia Prism', category: 'Loops', isLoop: true,
            recipe: {
                width: 512, height: 512,
                math: { tiles: 1, mode: 'loop',
                    generator: { type: 'domainwarp', warp: 0.9, octaves: 5, gain: 0.5 },
                    loop: { type: 'julia_loop', t: 0.2, params: {} } },
                color: { palette: { kind: 'builtin', name: 'cyber_acid' }, mode: 'cosine',
                    cosine: cosineColor('rainbow', 1) },
                effects: { stackMode: false, items: [
                    { id: 'iridescent_chrome', mix: 1, params: {} }
                ] }
            }
        }
    ];

    /* IQ cosine block for a named palette: array lookup by .name (mirrors
        migrateRecipe's resolution); unknown names fall back to the first. */
    function cosineColor(name, cycles) {
        var list = F.IQ_COSINE_PRESETS || [];
        var found = null;
        for (var i = 0; i < list.length; i++) {
            if (list[i].name === name) { found = list[i]; break; }
        }
        if (!found) found = list[0] || { name: 'rainbow',
            a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0, 0.33, 0.67] };
        return {
            preset: found.name,
            a: found.a.slice(), b: found.b.slice(),
            c: found.c.slice(), d: found.d.slice(),
            cycles: Math.max(1, Math.round(Number(cycles) || 1))
        };
    }

    /* Deep-copy a catalog recipe and normalize it through the engine. */
    function presetRecipe(preset) {
        return F.migrateRecipe(clone(preset.recipe));
    }

    /* ---------------------------------------------------------------- *
     * X5: Playlist wing (right column of the deck) + 2-step preset
     * preview. First click snapshots the current recipe and previews the
     * preset (no history entry); a second click / [Apply] commits it via
     * pushHistory(). [Esc] / [Esc button] / closing the wing revert cleanly.
     * ---------------------------------------------------------------- */
    var wingView = 'presets';        /* 'presets' | 'catalog' | 'history' */
    var previewId = null;            /* id of the previewed preset, if any */
    var previewSnapshot = null;      /* recipe cloned before the preview began */
    var previewTriggerEl = null;     /* preset row button to restore focus on Esc */

    var PRESET_TAGS = {
        Print: 'PRINT', Optics: 'OPTICS', Psychedelic: 'PSYCH', Loops: 'LOOP'
    };

    /* One wing row: real button, active marker + name + right-aligned tag;
       the cobalt .active fill marks the selection, aria-pressed mirrors it. */
    function plRow(name, tag, active, onClick) {
        var row = h('button', {
            class: 'pl-row' + (active ? ' active' : ''),
            type: 'button',
            'aria-pressed': active ? 'true' : 'false'
        });
        row.appendChild(h('span', { class: 'pl-mark', 'aria-hidden': 'true',
            text: active ? '\u25B6' : '' }));
        row.appendChild(h('span', { class: 'pl-name', text: name }));
        if (tag) row.appendChild(h('span', { class: 'pl-tag', text: tag }));
        row.addEventListener('click', onClick);
        return row;
    }

    function isCurrentSource(kind, key) {
        var math = state.recipe.math || {};
        if (kind === 'loop') {
            var lp = math.loop || {};
            return math.mode === 'loop' && lp.type === key;
        }
        return math.mode !== 'loop' && math.generator && math.generator.type === key;
    }

    /* Display name of a recipe's source (loop label or generator label). */
    function sourceLabel(recipe) {
        var math = recipe.math || {};
        if (math.mode === 'loop') {
            var lp = math.loop || {};
            var entry = F.LOOP_REGISTRY[lp.type];
            return entry ? entry.label : 'Loop';
        }
        var gtype = math.generator && math.generator.type;
        return GEN_META[gtype] ? GEN_META[gtype].label : (gtype || 'Static');
    }

    function syncWingTabs() {
        var head = $('wingHead');
        var list = $('wingList');
        if (!head) return;
        var tabs = head.querySelectorAll('[role="tab"]');
        for (var i = 0; i < tabs.length; i++) {
            var active = tabs[i].getAttribute('data-wing') === wingView;
            tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
            tabs[i].setAttribute('tabindex', active ? '0' : '-1');
            if (active && list && tabs[i].id) {
                list.setAttribute('aria-labelledby', tabs[i].id);
            }
        }
    }

    function switchWingView(view) {
        if (view !== 'presets' && view !== 'catalog' && view !== 'history') return;
        if (view !== 'presets' && previewSnapshot) revertPreview(false);
        wingView = view;
        renderWing();
    }

    function renderWing() {
        var list = $('wingList');
        if (!list) return;
        syncWingTabs();
        list.innerHTML = '';
        var i;
        if (wingView === 'catalog') {
            list.appendChild(h('div', { class: 'pl-group', text: '\u2500\u2500 STATIC \u2500\u2500' }));
            for (var key in GEN_META) {
                if (key === 'custom') continue;
                list.appendChild(plRow(GEN_META[key].label, 'STATIC',
                    isCurrentSource('static', key),
                    (function (k) {
                        return function () { applyCatalogSource('static', k); };
                    })(key)));
            }
            list.appendChild(h('div', { class: 'pl-group', text: '\u2500\u2500 LOOPS \u2500\u2500' }));
            for (var lkey in F.LOOP_REGISTRY) {
                list.appendChild(plRow(F.LOOP_REGISTRY[lkey].label, 'LOOP',
                    isCurrentSource('loop', lkey),
                    (function (k) {
                        return function () { applyCatalogSource('loop', k); };
                    })(lkey)));
            }
            syncWingHistoryOption();
            return;
        }
        if (wingView === 'history') {
            for (i = 0; i < state.history.length; i++) {
                (function (idx) {
                    var item = state.history[idx];
                    var isLoop = item.recipe.math.mode === 'loop';
                    list.appendChild(plRow('#' + item.seed + ' \u00B7 ' +
                        sourceLabel(item.recipe),
                        isLoop ? 'LOOP' : 'STATIC',
                        idx === state.historyActive,
                        function () { applyHistoryIndex(idx); }));
                })(i);
            }
            syncWingHistoryOption();
            return;
        }
        /* presets (default view) */
        for (i = 0; i < FRACTDITH_PRESETS.length; i++) {
            (function (preset) {
                var row = plRow(preset.name,
                    PRESET_TAGS[preset.category] || 'PRESET',
                    previewId === preset.id,
                    function (ev) { presetRowClick(preset, ev.currentTarget); });
                list.appendChild(row);
            })(FRACTDITH_PRESETS[i]);
        }
        syncWingHistoryOption();
    }

    function syncWingHistoryOption() {
        var histTab = $('wingTabHistory');
        if (!histTab) return;
        histTab.textContent = 'Hist (' + state.history.length + ')';
    }

    /* ---- preview lifecycle ---- */

    function presetRowClick(preset, triggerEl) {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        if (previewSnapshot && previewId === preset.id) {
            commitPreview();
            return;
        }
        /* 1st click snapshots the current recipe (no history entry); swapping
           to a different preset keeps that pre-preview snapshot untouched. */
        if (!previewSnapshot) previewSnapshot = clone(state.recipe);
        previewId = preset.id;
        previewTriggerEl = triggerEl || null;
        state.recipe = presetRecipe(preset);
        $('seedInput').value = state.recipe.math.seed;
        buildAllUI();
        syncModeToggle();
        updateTabBadges();
        syncLoopPlayback();
        updateStatus();
        $('previewText').textContent = 'PREVIEWING ' + preset.name.toUpperCase() +
            ' \u00B7 CLICK AGAIN TO APPLY';
        if ($('statusbar')) $('statusbar').hidden = true;
        $('previewBar').hidden = false;
        renderWing();
        schedulePreview();   /* history-free 256px render */
    }

    function commitPreview() {
        if (!previewSnapshot) return;
        var name = 'preset';
        for (var i = 0; i < FRACTDITH_PRESETS.length; i++) {
            if (FRACTDITH_PRESETS[i].id === previewId) {
                name = FRACTDITH_PRESETS[i].name;
                break;
            }
        }
        var committed = state.recipe;
        var preSnapshot = previewSnapshot;
        previewSnapshot = null;
        previewId = null;
        previewTriggerEl = null;
        $('previewBar').hidden = true;
        if ($('statusbar')) $('statusbar').hidden = false;
        /* Preserve pre-preview recipe in history before committing the preset. */
        state.recipe = preSnapshot;
        pushHistory();
        state.recipe = committed;
        $('seedInput').value = state.recipe.math.seed;
        buildAllUI();
        syncModeToggle();
        updateTabBadges();
        syncLoopPlayback();
        updateStatus();
        renderWing();        /* clear the active-row highlight immediately */
        fullRender();        /* full-quality re-render of the committed recipe */
        toast('Applied ' + name);
    }

    function revertPreview(restoreFocus) {
        if (!previewSnapshot) return;
        var trig = previewTriggerEl;
        state.recipe = previewSnapshot;
        previewSnapshot = null;
        previewId = null;
        previewTriggerEl = null;
        $('previewBar').hidden = true;
        if ($('statusbar')) $('statusbar').hidden = false;
        $('seedInput').value = state.recipe.math.seed;
        buildAllUI();
        syncModeToggle();
        updateTabBadges();
        syncLoopPlayback();
        updateStatus();
        renderWing();
        schedulePreview();   /* history-free: zero entries added */
        if (restoreFocus && trig && typeof trig.focus === 'function') {
            trig.focus();
        }
    }

    /* Catalog rows mirror the Source <select> handler in buildSource(). */
    function applyCatalogSource(kind, key) {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        if (previewSnapshot) revertPreview();
        if (kind === 'loop' && F.LOOP_REGISTRY[key]) {
            state.recipe.math.mode = 'loop';
            var lp = state.recipe.math.loop || (state.recipe.math.loop = {});
            lp.type = key;
            lp.params = clone(F.LOOP_REGISTRY[key].defaults);
        } else {
            state.recipe.math.mode = 'static';
            state.recipe.math.generator = defaultGenerator(key);
        }
        syncLoopPlayback();
        syncModeToggle();
        updateTabBadges();
        buildSource();
        updateLoopStripValues();
        updateStatus();
        renderWing();
        schedulePreview();
    }

    function applyHistoryIndex(idx) {
        if (state.busy) {
            toast('Busy \u2014 wait for the current render to finish');
            return;
        }
        if (previewSnapshot) revertPreview();
        restoreHistory(idx);
    }

    /* Wing open/close: both triggers stay in sync; closing discards previews. */
    function setWingOpen(open) {
        var wing = $('playlistWing');
        if (!wing) return;
        wing.hidden = !open;
        $('winListBtn').setAttribute('aria-expanded', String(open));
        $('listToggleBtn').setAttribute('aria-expanded', String(open));
        if (!open) revertPreview();
        if (state.result) fitView($('view'), state.result.width, state.result.height);
    }

    function toggleWing() {
        setWingOpen($('playlistWing').hidden);
    }

    /* Keep the wing's History view fresh everywhere: pushHistory() and
       restoreHistory() call renderHistory(), so wrap the shared binding once. */
    var _baseRenderHistory = renderHistory;
    renderHistory = function () {
        _baseRenderHistory();
        syncWingHistoryOption();
        renderWing();
    };


    /* ---------------------------------------------------------------- *
     * Popovers (D6b/X6: combined Row 1 File / View / ? menus)
     * ---------------------------------------------------------------- */
    function initPopovers() {
        var pairs = [
            ['exportToggleBtn', 'exportPopover'],
            ['viewToggleBtn', 'viewPopover'],
            ['skinToggleBtn', 'skinPopover'],
            ['helpToggleBtn', 'helpPopover']
        ];
        var openBtn = null, openPop = null;   /* the open pair, if any */

        function closeOpen() {
            if (!openPop) return;
            var btn = openBtn, pop = openPop;
            openBtn = null; openPop = null;
            pop.hidden = true;
            btn.setAttribute('aria-expanded', 'false');
        }

        pairs.forEach(function (p) {
            var btn = $(p[0]), pop = $(p[1]);
            if (!btn || !pop) return;
            btn.addEventListener('click', function () {
                if (openPop === pop) { closeOpen(); return; }  /* toggle */
                closeOpen();   /* one open popover at a time */
                pop.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
                openBtn = btn; openPop = pop;
            });
        });

        /* Escape closes the open popover and returns focus to its trigger. */
        document.addEventListener('keydown', function (ev) {
            if (ev.key !== 'Escape' || !openPop) return;
            var btn = openBtn;
            closeOpen();
            if (btn) btn.focus();
        });

        /* Outside click closes — unless the click was inside the open popover
           or on its trigger (the trigger's own handler toggled it above). */
        document.addEventListener('click', function (ev) {
            if (!openPop) return;
            var t = ev.target;
            if (openPop.contains(t) || t === openBtn) return;
            closeOpen();
        });
    }

    /* ---------------------------------------------------------------- *
     * S2: Skins — WMP-style theme picker. Seven CSS token skins live on
     * html[data-theme] in index.html; the selection persists via
     * localStorage and is applied before the first render. Each row shows
     * a two-color swatch chip (surface + accent) + a human-readable name.
     * ---------------------------------------------------------------- */
    var THEME_KEY = 'fractdith_theme';
    var SKINS = [
        { id: 'ascii-xp', label: 'XP \u00D7 ASCII', surface: '#000000', accent: '#66E83D' },
        { id: 'wmp9-silver', label: '9 Series Silver', surface: '#D8DFE8', accent: '#1B5CC8' },
        { id: 'classic-98', label: 'Classic Grey', surface: '#C0C0C0', accent: '#000080' },
        { id: 'reactor-green', label: 'Reactor Phosphor', surface: '#041008', accent: '#58FF78' },
        { id: 'deck-amber', label: 'Hi-Fi Amber', surface: '#120C06', accent: '#FFC062' },
        { id: 'quicksilver', label: 'Quicksilver Ice', surface: '#0F1620', accent: '#5CC8FF' },
        { id: 'media-center', label: 'Media Center Night', surface: '#07122B', accent: '#45C7FF' }
    ];

    function skinById(id) {
        for (var i = 0; i < SKINS.length; i++) {
            if (SKINS[i].id === id) return SKINS[i];
        }
        return null;
    }

    /* Apply a skin: validate against SKINS (fallback 'ascii-xp'), flip the
       token sheet, mirror aria-pressed onto every row, persist best-effort. */
    function applyTheme(id, silent) {
        if (!skinById(id)) id = 'ascii-xp';
        document.documentElement.dataset.theme = id;
        var rows = document.querySelectorAll('.skin-row');
        for (var i = 0; i < rows.length; i++) {
            rows[i].setAttribute('aria-pressed',
                rows[i].getAttribute('data-theme-id') === id ? 'true' : 'false');
        }
        try { localStorage.setItem(THEME_KEY, id); } catch (e) { /* private mode */ }
        if (!silent) toast('Theme: ' + skinById(id).label);
    }

    /* Populate #skinList with native row buttons: swatch chip + name. */
    function initSkins() {
        var list = $('skinList');
        if (!list) return;
        list.innerHTML = '';
        for (var i = 0; i < SKINS.length; i++) {
            (function (skin) {
                var row = h('button', {
                    class: 'skin-row', 'data-theme-id': skin.id, 'aria-pressed': 'false'
                });
                var chip = h('span', { class: 'skin-swatch', 'aria-hidden': 'true' });
                chip.appendChild(h('i', { style: 'background:' + skin.surface }));
                chip.appendChild(h('i', { style: 'background:' + skin.accent }));
                row.appendChild(chip);
                row.appendChild(h('span', { text: skin.label }));
                row.addEventListener('click', function () { applyTheme(skin.id, false); });
                list.appendChild(row);
            })(SKINS[i]);
        }
    }

    /* X3: Enhancements tray — collapsible pitch-black drawer docked in #stage
       between the status bar and the transport deck. All toggles sync
       aria-expanded on both [EQ] buttons and refit the canvas. */
    function setTrayOpen(open) {
        var tray = $('eqTray');
        if (!tray) return;
        tray.hidden = !open;
        $('vizEqBtn').setAttribute('aria-expanded', String(open));
        $('eqToggleBtn').setAttribute('aria-expanded', String(open));
        /* The tray steals viewport height when open; refit the canvas box. */
        if (state.result) fitView($('view'), state.result.width, state.result.height);
    }

    function toggleTray() {
        setTrayOpen($('eqTray').hidden);
    }

    function wire() {
        $('seedInput').addEventListener('change', applySeedFromInput);
        $('seedDice').addEventListener('click', function () {
            if (state.busy) {
                toast('Busy \u2014 wait for the current render to finish');
                $('seedInput').value = state.recipe.math.seed;
                return;
            }
            $('seedInput').value = (Math.floor(Math.random() * 0x100000000)) >>> 0;
            applySeedFromInput();
        });
        $('modeStaticBtn').addEventListener('click', function () { switchMode('static'); });
        $('modeLoopBtn').addEventListener('click', function () { switchMode('loop'); });
        /* X2b: viz header source stepping + transport deck wiring. */
        $('vizPrevBtn').addEventListener('click', function () { stepSource(-1); });
        $('vizNextBtn').addEventListener('click', function () { stepSource(1); });
        $('deckPlayBtn').addEventListener('click', function () {
            if (state.recipe.math.mode !== 'loop') {
                switchMode('loop');   /* entering loop auto-plays (unless reduced-motion) */
            } else {
                toggleLoopPlayback();
                updateLoopStripValues();
            }
        });
        $('deckStopBtn').addEventListener('click', function () { switchMode('static'); });
        $('histPrevBtn').addEventListener('click', function () { stepHistory(1); });
        $('histNextBtn').addEventListener('click', function () { stepHistory(-1); });
        $('seekBar').addEventListener('input', function () {
            var lp = state.recipe.math.loop;
            if (!lp) return;
            var v = parseFloat(this.value);
            if (isFinite(v)) lp.t = F.wrap(v, 1);
            if ($('lcdPhase')) {
                $('lcdPhase').textContent = 'PH ' + lp.t.toFixed(2);
            }
            schedulePreview();
        });
        $('deckSpeed').addEventListener('input', function () {
            var lp = state.recipe.math.loop;
            if (!lp) return;
            var v = parseFloat(this.value);
            if (isFinite(v)) lp.speed = v;
            updateLoopStripValues();
        });
        /* X3: enhancements tray toggles + full recipe reset. */
        $('vizEqBtn').addEventListener('click', toggleTray);
        $('eqToggleBtn').addEventListener('click', toggleTray);
        $('eqCloseBtn').addEventListener('click', function () { setTrayOpen(false); });
        $('winCollapseBtn').addEventListener('click', function () {
            setTrayOpen(false);
            setWingOpen(false);
        });
        /* X6: View menu popover actions */
        if ($('vpEqBtn')) $('vpEqBtn').addEventListener('click', toggleTray);
        if ($('vpListBtn')) $('vpListBtn').addEventListener('click', toggleWing);
        if ($('vpTheaterBtn')) $('vpTheaterBtn').addEventListener('click', function () {
            $('winTheaterBtn').click();
        });
        if ($('vpCollapseBtn')) $('vpCollapseBtn').addEventListener('click', function () {
            $('winCollapseBtn').click();
        });
        /* X5: playlist wing toggles (titlebar + deck stay in sync) and the
           two-step preview bar buttons. */
        $('winListBtn').addEventListener('click', toggleWing);
        $('listToggleBtn').addEventListener('click', toggleWing);
        var wingHead = $('wingHead');
        if (wingHead) {
            var wingTabs = wingHead.querySelectorAll('[role="tab"]');
            for (var wt = 0; wt < wingTabs.length; wt++) {
                (function (tab, idx) {
                    tab.addEventListener('click', function () {
                        switchWingView(tab.getAttribute('data-wing'));
                    });
                    tab.addEventListener('keydown', function (ev) {
                        var next = -1;
                        if (ev.key === 'ArrowRight') next = (idx + 1) % wingTabs.length;
                        else if (ev.key === 'ArrowLeft') next = (idx + wingTabs.length - 1) % wingTabs.length;
                        else if (ev.key === 'Home') next = 0;
                        else if (ev.key === 'End') next = wingTabs.length - 1;
                        if (next < 0) return;
                        ev.preventDefault();
                        var target = wingTabs[next];
                        switchWingView(target.getAttribute('data-wing'));
                        target.focus();
                    });
                })(wingTabs[wt], wt);
            }
        }
        $('previewApplyBtn').addEventListener('click', commitPreview);
        $('previewCancelBtn').addEventListener('click', function () { revertPreview(true); });
        $('eqResetBtn').addEventListener('click', function () {
            if (state.busy) {
                toast('Busy \u2014 wait for the current render to finish');
                return;
            }
            state.recipe = F.migrateRecipe(clone(F.DEFAULT_RECIPE));
            $('seedInput').value = state.recipe.math.seed;
            buildAllUI();
            syncModeToggle();
            syncLoopPlayback();
            updateStatus();
            schedulePreview();
            toast('Recipe reset');
        });
        /* X1: theater width — widen the deck shell and refit the canvas. */
        $('winTheaterBtn').addEventListener('click', function () {
            var shell = $('shell');
            var on = !shell.classList.contains('theater');
            shell.classList.toggle('theater', on);
            this.setAttribute('aria-pressed', String(on));
            if (state.result) fitView($('view'), state.result.width, state.result.height);
        });
        /* R2: both resolution selects share one elastic size handler. */
        $('resSelect').addEventListener('change', function () {
            onCanvasSizeChange(this.value);
        });
        if ($('vizResSelect')) {
            $('vizResSelect').addEventListener('change', function () {
                onCanvasSizeChange(this.value);
            });
        }
        $('fullRenderBtn').addEventListener('click', fullRender);
        $('randomizeBtn').addEventListener('click', doRandomize);
        $('surpriseBtn').addEventListener('click', doSurprise);
        $('randMathBtn').addEventListener('click', randomizeMath);
        $('randColorBtn').addEventListener('click', randomizeColor);
        $('randFxBtn').addEventListener('click', randomizeEffects);
        $('saveBtn').addEventListener('click', saveRecipe);
        $('loadBtn').addEventListener('click', function () { $('fileRecipe').click(); });
        $('exportPngBtn').addEventListener('click', exportPng);
        $('exportJpgBtn').addEventListener('click', exportJpg);
        $('exportPbrBtn').addEventListener('click', exportPbr);
        $('fileImage').addEventListener('change', function () {
            handleImageFile(this.files && this.files[0]);
            this.value = '';
        });
        $('fileRecipe').addEventListener('change', function () {
            loadRecipeFile(this.files && this.files[0]);
            this.value = '';
        });
        initPopovers();   /* D6b: popover behavior moved out of index.html */
        window.addEventListener('resize', function () {
            /* Refit the viewport box when the window changes size so the
               canvas keeps filling the stage at any render resolution. */
            if (state.result) fitView($('view'), state.result.width, state.result.height);
        });
        /* X5: Escape reverts an active preset preview. Capture phase so this
           runs before initPopovers()' bubble handler; if a popover is open,
           Escape closes only the popover (one keypress = one action). */
        document.addEventListener('keydown', function (ev) {
            if (ev.repeat || ev.key !== 'Escape' || !previewSnapshot) return;
            if (document.querySelector('.popover:not([hidden])')) return;
            revertPreview(true);
        }, true);
        document.addEventListener('keydown', function (ev) {
            if (ev.repeat) return;
            var el = ev.target;
            var tag = el && el.tagName ? el.tagName.toLowerCase() : '';
            if (ev.code === 'Space' || ev.key === ' ') {
                if (tag === 'input' || tag === 'select' || tag === 'textarea' ||
                    tag === 'button' || tag === 'summary' ||
                    (el && el.getAttribute && el.getAttribute('role') === 'tab') ||
                    (el && el.closest && el.closest('#playlistWing'))) return;
                ev.preventDefault();
                doRandomize();
                return;
            }
            /* P: play/pause the loop animation (loop mode only). */
            if (ev.key === 'p' || ev.key === 'P') {
                if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
                if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
                if (state.recipe.math.mode !== 'loop') return;
                ev.preventDefault();
                toggleLoopPlayback();
                updateLoopStripValues();
            }
        });
    }

    /* ---------------------------------------------------------------- *
     * Boot
     * ---------------------------------------------------------------- */
    function boot() {
        $('seedInput').value = state.recipe.math.seed;
        wire();
        buildAllUI();
        syncModeToggle();
        renderWing();
        syncLoopPlayback();   /* default mode 'static': paused, no rAF */
        applyElasticCanvasSize(currentRes(), currentRes());   /* R2: initial elastic vars + LCD sync */
        /* S2: restore the saved skin (validated by applyTheme) before the
           first render so the token sheet never flashes the wrong theme. */
        var savedTheme = 'ascii-xp';
        try { savedTheme = localStorage.getItem(THEME_KEY) || 'ascii-xp'; } catch (e) { /* private mode */ }
        initSkins();
        applyTheme(savedTheme, true);
        fullRender();   /* initial render + first history pill */
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
