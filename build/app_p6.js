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