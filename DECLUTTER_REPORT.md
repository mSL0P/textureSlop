# FractDith Milestone 3.5 — Studio UI Declutter Final Report

Date: 2026-12-23
Worker Session: `ses_d61127f11ffdu9TvuQ8pxDAbb8` (port `28894`, `qwen4-35b-a3b-gsq-rco-iq3_xxs`)
Baseline `engine.js` SHA-256: `958D605B7EF38B9291721E5C1F53B68DE7829A19AB5AA15D2E1F5A82902D0A87` (`152,491 B`)
Final `engine.js` SHA-256: `958D605B7EF38B9291721E5C1F53B68DE7829A19AB5AA15D2E1F5A82902D0A87` (**byte-identical — zero engine changes**)

> Prior to `D1`, the verified backup of `tools\public-shell.html` (`14,895 B`) was restored after Qwen4 finished its lingering superseded `T4.1a` turn (`tools\build-public.py` SHA-256 matched backup `8D6CE2D1...`).

## 1. Pass/Fail Scorecard (`D1–D6b`)

| Ticket | Tag | Status | Files Touched | Retries | Notes |
|---|---|---|---|---|---|
| D1 | `[UI]` | **PASS** | `index.html` | 0 | 3-zone grid (`flex: 1; min-height: 0;`), slim `46px` topbar, `Static / Loop` seg toggle, `History (0)` / `Export` / `?` popovers, single `.primary` Randomize + secondary Surprise, `312px` right inspector, `<900px` stack. |
| D2 | `[UI]` | **PASS after retry** | `index.html`, `build\app_p3.js` | 1 | Accessible ARIA 3-tab right inspector (`Math` / `Color` / `Effects`, roving `tabindex`, Arrow Left/Right/Home/End, `localStorage('fd_active_tab')`, `#tabColorDot` + `#tabFxBadge`). Fixed camelCase ID lookup bug (`'panel' + k.toLowerCase()` → `'panel' + k` at `app_p3.js:357`) and scoped `#tabColorDot` `cycleSpeed` to loop mode. |
| D3 | `[UI]` | **PASS** | `index.html`, `build\app_p2.js` | 0 | Single-row horizontal `#loopStrip` (`min-height:44px`, `flex-wrap:wrap`, `.loop-phase`/`.loop-res`, `accent2` pressed state, `<=1 Hz` cap intact); Color cycle handler updates `#tabColorDot`. |
| D4a | `[UI]` | **PASS** | `build\app_p2.js` | 0 | Math tab unified to 1 grouped `Source` `<select>` (`Static Generators` / `Infinite Loops` `<optgroup>`s, friendly labels), active item params only, `Seamless` + Upload/Clear inside collapsed `<details class="fx-tone">Advanced</details>`. Duplicate `Loop type` select removed. |
| D4b | `[UI]` | **PASS** | `build\app_p2.js` | 0 | Color tab decluttered to 3-way segmented switch (`Palette` / `Harmony` / `Cosine`, `aria-pressed`) showing only active mode controls + shared copy-hex `<button class="swatch">` row; Fix `#6` `.bad`/`aria-invalid` validation preserved. |
| D5 | `[UI]` | **PASS** | `build\app_p3.js`, `index.html` | 0 | Recovered after transient PolyStrata RAM pressure pause. Replaced 17-checkbox wall with `+ Add effect...` `<optgroup>` `<select>` (omitting added IDs) + stage-sorted collapsible `<details class="fx-card">` cards w/ `Optics`/`Pattern`/`Finish` badge, Enable checkbox (`_savedMix` / `mix=0`, zero engine edits), `Mix` slider, and `Remove ×` button (pair mode only). Dead `.fx-chks`/`.fx-group`/`.fx-chk` CSS removed (`DEAD_FX_CSS=0`). |
| D6a | `[UI]` | **PASS** | `build\app_p4.js`, `build\app_p6.js` | 0 | Live `History (N)` count in `renderHistory()`, `syncModeToggle()` (`aria-pressed`) in `restoreHistory()` & `boot()`, busy-guarded `switchMode()` wired to `#modeStaticBtn`/`#modeLoopBtn`. |
| D6b | `[UI]` | **PASS** | `index.html`, `build\app_p6.js` | 0 | Moved popover controller out of inline `index.html` `<script>` into `initPopovers()` inside `app_p6.js` (one-open-at-a-time, `aria-expanded`, `Esc` closes + returns focus to trigger, outside-click close). Removed dead `#seedInput{width:110px}`, normalized `9px`/`18px`/`7px`/`6px` to `4/8px` grid, tightened `#toast` transition to `.18s`. |

## 2. Before / After Control Visibility Map

| Control Group | Before (Pre-M3.5) | After (`D1–D6b`) |
|---|---|---|
| Mode (`Static / Loop`), `Generator` / `Loop type` | 2 separate selects in sidebar | Topbar `.seg` toggle (`aria-pressed`) + 1 grouped `Source` `<select>` in `Math` tab |
| `Seed`, dice, `Lock` | Top bar | Moved into `Math` tab directly above `#srcControls` |
| `Seamless`, `Upload image…`, `Clear` | Always visible in sidebar | Collapsed `<details>Advanced</details>` inside `Math` tab (static only) |
| `Resolution`, `Full render`, `Save/Load/PNG/JPEG/PBR` | Top bar | Hidden `#exportPopover` triggered by topbar `Export` button |
| `History` pills | Always visible beneath statusbar | Hidden `#historyPopover` triggered by topbar `History (N)` button (live count) |
| Help / Hotkeys (`Space`, `P`, `Esc`) | Inline hints | Hidden `#helpPopover` triggered by topbar `?` button |
| `Color` controls | `Color Mode` select + stacked `Type`/`Harmony`/`Colors`/`Palette`/`Hex` | 3-way segmented switch (`Palette` / `Harmony` / `Cosine`); active mode only + shared copy-hex swatches |
| `Effects` tab | 17-checkbox wall in Pair mode | Single `<optgroup>` `<select>` or Pair `+ Add effect...` picker + active-only stage-badged `<details>` cards (mute via `Enable`, `Mix`, `Remove ×`) |
| `Loop` playback strip | Multi-row wrapping bar | Sleek single-row horizontal bar docked beneath canvas (`hidden` in Static) |
| `PBR maps` & `View` | Expanded sidebar panels | Collapsed `<details class="panel">` folds below inspector tabs |

## 3. Exact Final Verification Outputs

```text
built engine.js: 10 parts, 152491 bytes
built app.js: 6 parts, 99712 bytes
BUILD_EXIT=0
CHECK_ENGINE=0
CHECK_APP=0

FractDith engine tests: 499 passed, 0 failed
ALL TESTS PASSED
ENGINE_SHA256=958D605B7EF38B9291721E5C1F53B68DE7829A19AB5AA15D2E1F5A82902D0A87
ENGINE_SIZE=152491
APP_SIZE=99712
INDEX_SIZE=16934
TOTAL_IDS=55 DUP_IDS=
INLINE_PRIMARIES=1
INLINE_SCRIPTS=2
DEAD_SEED_CSS=0
DEAD_FX_CSS=0
IXDF_LINT_BYTES=0
IXDF_EXIT=0
```

- `tools\ixdf-lint.ps1` is **`0 B` empty** (exits `0` without running automated rules). Every `[UI]` ticket was manually audited against the IxDF Gate in `PM_BOARD.md`.
- **Open non-blocking notes:**
  - Pre-existing `--line:#2a3140` border contrast (`<3:1` against `#0e1014`/`#161a21`) flagged for browser spot-check.
  - `doSurprise()` / `loadRecipeFile()` do not explicitly call `syncModeToggle()` directly (low impact; `restoreHistory()`, `boot()`, `switchMode()`, and `Source` `<select>` change all sync it).

## 4. Browser Visual Verification Checklist

1. **Top bar & single CTA:** Slim `46px` topbar fits cleanly; only `Randomize` uses `.primary` orange.
2. **Static vs. Loop bar:** Switching topbar `Static / Loop` toggle shows/hides the single-row `#loopStrip` beneath the canvas; `P` plays/pauses, `prefers-reduced-motion: reduce` boots paused.
3. **Right inspector tabs:** Click `Math` / `Color` / `Effects`, test `ArrowLeft`/`ArrowRight`/`Home`/`End`, reload page to confirm `localStorage` persistence, verify `#tabColorDot` and `#tabFxBadge` count updates.
4. **`Math` & `Color` tabs:** Grouped `Source` `<select>` switches between Static and Loop; `Advanced` collapses `Seamless`/Upload; `Color` 3-way switch shows only active controls with copy-hex swatches in every mode.
5. **`Effects` Pair mode:** Check `Allow multiple / pair effects` → pick items from `+ Add effect...` (confirm added IDs disappear from dropdown) → test `Optics`/`Pattern`/`Finish` chips, `Enable` mute/unmute, `Mix`, and `Remove ×`.
6. **Popovers & focus:** Open `History (N)`, `Export`, `?` — confirm one-open-at-a-time, outside-click closes, and `Esc` closes + returns focus to the trigger button. Confirm `History (N)` count increments on render/randomize.
7. **Responsive & contrast:** Resize window under `900px` to verify stage stacks above inspector cleanly; visually spot-check `--line:#2a3140` border visibility.
