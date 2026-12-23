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