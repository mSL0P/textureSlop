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