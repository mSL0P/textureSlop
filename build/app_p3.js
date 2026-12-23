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