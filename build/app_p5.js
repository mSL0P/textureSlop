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