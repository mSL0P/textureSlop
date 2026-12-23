# FractDith XP × ASCII Player UI Report (Milestone 3.5)

**Date:** 2026-12-23  
**Workspace:** `C:\Projects\fractdith-html`  
**Result:** **PASS (`P1`, `X1`–`X6` complete)** — Zero engine edits (`engine.js` byte-identical).

---

## 1. Scorecard

| Ticket | Tag | Status | Files Touched | Retries / Owner | Notes |
| --- | --- | --- | --- | --- | --- |
| `P1` | `[UI]` | PASS | `build\app_p6.js` | Qwen4 | 12 curated `FRACTDITH_PRESETS` (3 Print, 3 Optics, 3 Psychedelic, 3 Loops), `cosineColor()`, `presetRecipe()` |
| `X1` | `[UI]` | PASS | `index.html`, `build\app_p6.js` | Qwen4 | `#000000` void backdrop, centered `#shell` (`min(94vw, 920px)` / theater `min(96vw, 1180px)`), XP bevels, `:focus-visible` `#66E83D`, `#winTheaterBtn` |
| `X2a` | `[UI]` | PASS | `index.html`, `build\app_p1.js` | Qwen4 | `#vizBar` (`<`/`>`/title/`[EQ]`), recessed `#05070B` canvas well, `#000000` LCD strip, `#transportDeck` markup + `updateStatus()` |
| `X2b` | `[UI]` | PASS | `build\app_p4.js`, `build\app_p6.js` | Qwen4 | Wired `#vizPrevBtn`/`#vizNextBtn`, `#deckPlayBtn`, `#deckStopBtn`, `#histPrevBtn`/`#histNextBtn`, `#seekBar`, `#deckSpeed`, `syncDeckChrome()` |
| `X3` | `[UI]` | PASS | `index.html`, `build\app_p6.js` | Qwen4 | Removed legacy `#sidebar`; collapsible `#eqTray` (`#05070B`, `hidden` by default) between `#statusbar` & `#transportDeck` + WMP rainbow Hue/Sat tracks + `Reset`/`×` |
| `X4` | `[UI]` | PASS | `index.html`, `build\app_p3.js` | Qwen4 | WMP 9/10 metallic chrome: slate `#vizBar`, inset `#viewportWrap`, `#000000` LCD, full-width silver-blue `#transportDeck`, lime seek groove + pill thumb, glossy round XP orbs (`42px`/`32px`), `[OPTICS]`/`[PATTERN]`/`[FINISH]` ASCII tags |
| `X5` | `[UI]` | PASS | `index.html`, `build\app_p6.js` | PM-side (after Qwen4 2-compaction Circuit Breaker) | Fixed `})(i)` → `})(FRACTDITH_PRESETS[i])` bug, added `.pl-mark` `▶` active marker, `syncWingHistoryOption()` (`History (N)`), `previewTriggerEl` focus restore on `revertPreview(true)`, `preSnapshot` `pushHistory()` in `commitPreview()`, `renderWing()` in `boot()`; smoke-tested all 12 presets + preview/revert/commit lifecycle |
| `X6` | `[UI]` | PASS | `index.html`, `build\app_p6.js` | PM-side | Combined Row 1 XP Luna cobalt `#titlebar` (`File`/`View`/`Mode`/`?` \| `_`/`□`/`[≡]`), `#viewPopover` + `#exportPopover` + `#helpPopover` (`Esc`, outside-click, focus return), `#winCollapseBtn` → `setTrayOpen(false)`, expanded `Space` guard, `#deckSpeed` lime groove + metallic pill thumb, active latch styling on `#eqToggleBtn`/`#listToggleBtn`, dead legacy CSS removed |

> **Worker Handoff Note:** Qwen4 (`ses_d61127f11ffdu9TvuQ8pxDAbb8`, port `28894`) hit the 2-compaction Circuit Breaker on `X5` (`56.3K → 12.9K`, `54.3K → 18.5K` with zero edits after its partial `X5` write). Per user instruction (`1`), `X5` and `X6` were completed directly PM-side with zero further prompts sent to OpenCode.

---

## 2. Verification Outputs

### Build, Syntax & Tests
```text
node build.js
  built engine.js: 10 parts, 153769 bytes
  built app.js: 6 parts, 128292 bytes

node --check engine.js   -> exit 0
node --check app.js      -> exit 0

node test_engine.js
  FractDith engine tests: 499 passed, 0 failed
  ALL TESTS PASSED
```

### Engine Integrity (Byte-Identical Guarantee)
```text
Algorithm : SHA256
Hash      : D71043995EC6CF50AD0E6438BB501CC09AA88B5D21ED9F9ADD21AD475C6E4FD6
Path      : C:\Projects\fractdith-html\engine.js
Size      : 153,769 bytes (unchanged; includes Feigenbaum mandelbrot_loop upgrade)
```

### UI / IxDF / Hygiene Audit
```text
TOTAL_IDS=97
DUP_IDS=0
INLINE_PRIMARIES=1          (#randomizeBtn only)
HTML_ODD_PX=0               (strict 4px/8px grid)
APP_ODD_PX=0                (strict 4px/8px grid)
BORDER_RADIUS=0, 999px, 50% (sharp deck frames; pill thumbs & round orbs only on transport)
BUTTONS_TOTAL=41 MISSING_TYPE=0
REF_IDS_TOTAL=73 MISSING_STATIC_OR_DYN=0
HAS_PRESETS_I=true
HAS_SYNC_WING_HIST=true
HAS_WIN_COLLAPSE_FALSE=true
HAS_RESTORE_FOCUS=true
HAS_PL_MARK=true
HAS_COMMIT_PRE_SNAPSHOT=true
HAS_RENDER_WING_IN_BOOT=true
HAS_ZERO_CALC_VH=true
HAS_REDUCED_MOTION=true
HAS_FOCUS_VISIBLE=true      (2px solid #66E83D)
HAS_TABULAR_NUMS=true
HAS_TOAST_LIVE=true         (role="status" aria-live="polite")
DEAD_LEGACY_CSS=            (0 matches)
INDEX_BYTES=29,327
```

### Remaining `})(i);` Check
- `build\app_p6.js:373` — inside the `wingView === 'history'` loop (intentional index `i`). Zero remaining index bugs in the presets loop (`FRACTDITH_PRESETS[i]` verified).

### Preset & Wing Lifecycle Smoke Test (`smoke_x5.js`)
```text
PRESETS_OK=12 CATS={"Print":3,"Optics":3,"Psychedelic":3,"Loops":3}
WING_LIFECYCLE_OK=true HISTORY_COUNT=2 TOAST=["Applied Feigenbaum Zoom","Applied Xerox Noir"]
```
Verified:
1. All 12 presets pass `presetRecipe()` → `migrateRecipe()`, reference valid `LOOP_REGISTRY` / `EFFECT_REGISTRY` keys, and keep boolean `stackMode`.
2. First click previews without pushing history, updates `#previewText` (`PREVIEWING <NAME> · CLICK AGAIN TO APPLY`), shows `#previewBar`, and renders the actual preset recipe.
3. `revertPreview(true)` hides `#previewBar`, restores original recipe with 0 history entries, and restores focus to the triggering row button.
4. Second click and `commitPreview()` both push `preSnapshot` to history, apply the committed preset, trigger `fullRender()`, update `#wingSelect` to `History (N)`, and fire `"Applied <Name>"`.

### Automated Linter Note
- `C:\Projects\fractdith-html\tools\ixdf-lint.ps1` is **`0` bytes (empty)** — exits `0` without performing checks. All IxDF checks above were run via direct script inspection and manual review.

---

## 3. Browser Visual Verification Checklist

Open `C:\Projects\fractdith-html\index.html` in a browser and spot-check:
1. **Void Centering & Row 1 Combined Bar:** Deck floats centered in `#000000` radial void (`920px`, `□` widens to `1180px`). Single XP Luna cobalt `#titlebar` shows `[●] FractDith Player`, `File`, `View`, `Static/Loop`, `?` on left; `_`, `□`, `≡` on right.
2. **Row 2 & Row 3 Main Split:** Brushed slate `#vizBar` with `<` / `>` source switcher, friendly label, `[EQ]`. Recessed `#05070B` canvas well on left; `240px` `#0B162C` playlist wing open by default on right (`>= 960px`) with `Presets ▾` dropdown (`Presets` / `Catalog` / `History (N)`).
3. **Row 4 LCD Strip:** Single-line `#000000` monospace strip with green status left and `SEED` / `dims` / `PH` (`tabular-nums`) right.
4. **Row 5 Collapsible `[EQ]` Tray:** Hidden by default; opens cleanly between LCD and Transport with `Math` | `Color` | `Effects` tabs, `Reset`, `[×]`, and WMP rainbow track on `#panelColor` range sliders.
5. **Row 6 Full-Width WMP Transport Deck:** Spans full width under both canvas and right wing. Brushed silver-blue metallic chrome, lime-green seek groove + metallic pill thumb, glossy round XP orbs (`42px` Play, `32px` Stop/Hist), single cobalt `.primary` `[ RANDOMIZE ]` (`Space`), beveled `[EQ]`/`[LIST]` latches, lime `#deckSpeed` slider.
6. **Preset Two-Step Preview & Revert:** Click a preset once → `#previewBar` appears, canvas previews without adding history, `▶` marker highlights row. Press `Esc` (or `[Esc]`) → reverts cleanly and returns focus to row. Click twice (or `[Apply]`) → commits to history, updates `History (N)`, toasts `"Applied <Name>"`.
7. **Popovers, `_` Compact & Keyboard:** Test `File`, `View`, `?` popovers (`Esc` / outside-click close + focus return), `_` collapsing drawers cleanly, `Space` inside focused buttons/inputs/rows NOT triggering global Randomize, `P` toggling Play/Pause in Loop mode.
8. **Responsive `< 960px`:** Resize window below `960px` and confirm `#playlistWing` stacks cleanly underneath the stage with `max-height: 200px`.
9. **Contrast Spot-Check:** Verify readability of `#E8F2FF` / `#8FB0DF` on `#05070B` / `#0B162C`, `#091426` dark ink on brushed silver-blue `#transportDeck`, and `#66E83D` `:focus-visible` outlines.

> **Note:** `public\index.html` (Milestone 4 bundle) was intentionally left untouched during Milestones 3.5; re-run `python tools\build-public.py` later whenever you want to refresh the public bundle with the Feigenbaum `mandelbrot_loop` upgrade.
