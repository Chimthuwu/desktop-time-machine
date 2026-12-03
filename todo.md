# SkinsOS — Project Status

# OPEN TASKS (checklist index, 2026-11-29)

- [x] **Wait for cold filesystem results in verify-all** [P2] [size:S] - `test/verify-all.js` used fixed 250 ms delays after opening Amiga Workbench's drawer and BeOS Tracker even though the first `fs.list` can exceed one second. Replace both sleeps with bounded polling.
  Done when: both file-entry assertions wait up to five seconds and `npm test` passes. (Done 2026-11-29: replaced both fixed delays with 100 ms polling, bounded at five seconds.)
  Source: push test gate exposed the known cold `fs.list` latency; handoff notes already recommend polling.

- [x] **Stop the browser dock-sync timer when the browser window is gone** [P2] [size:S] - In `src/components/ShellApps/shell-apps.js` (~:1339) `setInterval(syncBrowserDock, 60)` is never cleared: `dockTimer` keeps running (and calling `wfBridge.dock`) after the browser shell window closes or is never docked. Clear or pause the timer on the no-window/no-dock idle path only — keep the 3 s fullscreen re-assert while docked.
  Done when: the timer is cleared (or idles) when the browser window closes / no dock rect applies, proven by a test or a counter probe in the existing `test/shell-listeners.js` style; `npm test` passes; the matching Inbox item is ticked. (Done 2026-11-27: `syncBrowserDock` parks the loop when the window is gone, `closeWindow` clears dockTimer + the same-class 1.5 s stateTimer, new `test/browser-timers.js` in `npm run verify` — 7/7. Discovery: `buildWaterfoxBrowser` is currently uncalled — the live browser is the webview variant, so the leak was dormant; fix keeps the real-engine path correct for when it is re-wired.)
  Source: Inbox item "Stop the browser dock-sync timer…" (2026-11-26 perf lens); handoff note says start here if the owner promotes one.

- [x] **Quarantine the known-hanging test:media out of the default verify chain** [P2] [size:S] - `package.json` `verify` chains `npm run test:media`, but `test/media-player.js` has a documented pre-existing hang ("Render frame was disposed", 2026-11-25/27 notes) so `npm run verify` can never complete. Keep `test:media` available but out of the default chain.
  Done when: `npm run verify` runs to completion on this machine without test:media (e.g. media behind a `DTM_VERIFY_FULL=1` guard or a separate `verify:full` script); README Commands section documents both paths; no suite itself was edited. (Done 2026-11-27: `verify` no longer chains test:media; new `verify:full` runs verify then test:media; README Commands documents both plus every focused suite. No test file was edited.)
  Source: package.json `verify` script + handoff notes 2026-11-25 ("media suite hangs… not a regression") and 2026-11-27 ("test:media still not run (known hang)").

- [x] **Debounce window-registry collect() on mutations** [P2] [size:M] - In `src/components/WindowTracking/window-registry.js` (~:173, :185) `collect()` fires on every DOM mutation (style/class included) with no coalescing, plus a redundant 700 ms `setInterval(collect)` at ~:200. Coalesce mutation-driven collects (rAF or short-timeout + dirty flag). Behaviour-preserving only: collect() output shape unchanged, direct `watch(v)` collect kept.
  Done when: a regression test asserts repeated synchronous mutations trigger at most one collect per frame/beat; `npm test` passes; the matching Inbox item is ticked.
  Source: Inbox item "Debounce window-registry collect()…" (2026-11-26 perf lens).

- [x] **Keyboard focus visibility across skins: add :focus-visible replacements** [P3] [size:M] - At least 12 CSS rules across `src/index.html` and `src/skins/*/desktop.html` set `outline: none`/`outline: 0` with no `:focus-visible` replacement. Add a visible themed `:focus-visible` style wherever the default outline is suppressed; keep retro styling intact otherwise.
  Done when: every stylesheet suppressing default outlines has a visible themed `:focus-visible` replacement, verified by `test/accessibility.js`; all suites pass; the matching Inbox item is ticked. (Done 2026-11-29: added 2px currentColor outlines with offset in each affected stylesheet and static audit; `npm run test:a11y` passes 8/8.)
  Source: Inbox item "Check keyboard focus visibility across skins" (accessibility lens).

- [x] **Make Win98 Explorer show an error when fs.list stalls** [P3] [size:S] - In `src/skins/windows98/desktop.html` `setupExplorer.loadPath` leaves the grid on "Reading directory…" forever if `DTM.fs.list` never resolves (first call can exceed 1 s — attrib.exe cold spawn). Add a bounded timeout that turns the grid into an error state with a Retry affordance (or one re-issue); behaviour otherwise unchanged.
  Done when: a stalled list produces a visible error + Retry instead of an eternal spinner; `npm run test:keys` and `test/win98-folder-terminal.js` pass; the matching Inbox item is ticked. (Done 2026-11-29: 15 s bounded race with error + Retry; timer cleared on both paths; stall regression in `test/win98-folder-terminal.js` 9/9 twice. Test stubs the `fs` getter instance property — `engine.fs` is a getter returning a fresh object.)
  Source: Inbox item "Make Win98 Explorer show an error when fs.list stalls" (2026-11-27 code-audit lens).

- [x] **Event-drive the Mac OS X Safari shell sync** [P3] [size:M] - In `src/skins/macosx/apps.js` (~:298) `syncSafariWeb` polls every 120 ms while any Safari window is open; the shell already posts `dtm:safari-sync` messages on navigate/tab actions. Trigger syncs from those events with a low-frequency fallback (e.g. 1 s). It is already cleared when the last Safari closes (~:78) — cadence only, not a leak.
  Done when: syncs are event-driven with a fallback beat, visual behaviour unchanged (tab/rect updates still land), `npm test` passes; the matching Inbox item is ticked. (Done 2026-11-29: shell url/title/tab messages and pointer drags/resizes now trigger coalesced syncs; fallback dropped from 120 ms to 1 s; new `test/safari-sync.js` (11/11) wired into `npm run verify`.)
  Source: Inbox item "Event-drive the Mac OS X Safari shell sync" (2026-11-26 perf lens).

- [x] **Update the stale skin list in docs/ARCHITECTURE.md** [P3] [size:S] - The diagram at `docs/ARCHITECTURE.md` ~:40 says "(eight are registered)" and lists seven; nine skins are registered now (Messenger 7 missing). Update the count and the list. (Done 2026-11-29: count now "nine are registered" and Messenger 7 added to the list.)
  Done when: ARCHITECTURE.md names all nine registered skins and matches README's "Available operating systems" list; docs-only change, no code touched.
  Source: README "All nine skins are registered" vs docs/ARCHITECTURE.md:40 (gap found this run).

- [x] **README: document npm run verify, the focused suites, and the Phase 4 report link** [P3] [size:S] - README "Commands" lists only `npm test` / `npm run screenshots` plus four focused suites, but package.json has `verify`, `test:msn`, `test:keys`, `test:a11y`, `test:shell-listeners`, `test:user-fixes`, etc.; and the Documentation section links Phase 2/3 reports but not the existing `PHASE_4_REPORT.md`. (Done 2026-11-29: Commands now lists every focused suite npm script + capture scripts; Documentation links Phase 4 report.)
  Done when: README's Commands section covers `npm run verify` and every focused suite script in package.json, and the Documentation section links PHASE_4_REPORT.md; docs-only change.
  Source: README vs package.json scripts and root file list (gap found this run).

- [x] **Show the Messenger 7 screenshot in README's gallery** [P3] [size:S] - The capture script now includes Messenger 7 and `screenshots/gallery-msnmessenger.png` is committed, but README's gallery table still shows only Windows 95, Windows XP and Mac OS X. Add the Messenger capture with descriptive alt text without changing the existing captures. (Done 2026-11-30: added Messenger 7 to the four-skin gallery with descriptive alt text; all four links verified.)
  Done when: README's gallery includes `screenshots/gallery-msnmessenger.png` with useful alt text, and all four image links resolve.
  Source: README.md gallery table vs `test/capture-gallery.js` and `screenshots/gallery-msnmessenger.png`.
- [x] **Correct the completed-foundations skin count** [P3] [size:S] - The `Completed foundations` list in `todo.md` still says all eight skins are registered and names only the original eight; Messenger 7 is also registered. Update that historical summary to name all nine without altering unrelated checklist entries. (Done 2026-11-30: updated the foundations summary to include Messenger 7 and all nine skins.)
  Done when: the summary lists all nine registered skins, including Messenger 7, and agrees with README's Available operating systems section.
  Source: `todo.md` Completed foundations vs README.md lines 23-33 and `test/phase4-skins.js` manifest count assertion.

- [x] **Gate the ShellApps control-message listener by event.source** [P2] [size:S] - In `src/components/ShellApps/shell-apps.js` (~:1715) the `window.addEventListener('message')` handler accepts `dtm:launch-webapp`, `dtm:webapp-park/focus/close` and the safari messages from ANY frame — guest webview content can reach it via `window.top`. Copy the trusted-source pattern already used in `window-registry.js:178` (`event.source === window || event.source === viewport.contentWindow`); accept only the shell window itself and the skin iframe. (Done 2026-11-29: added the guard; `test/shell-listeners.js` now proves a foreign source is ignored while the skin iframe lands — 10/10 pass.)
  Done when: a test in the `test/shell-listeners.js` style asserts a message from a foreign source is ignored while messages from the shell/iframe still land; `npm run test:shell-listeners` passes.
  Source: code audit 2026-11-29 (window-registry has the guard, ShellApps does not).

- [x] **Gate the remaining unfiltered postMessage control listeners** [P2] [size:S] - Same class as the ShellApps listener: `src/index.html` (~:93) accepts `dtm:open-switcher` from any frame, and `src/components/SharedApps/app-framework.js` (~:284) accepts `dtm:open-app` from any frame. Add the same `event.source` trust check (own window / skin iframe / shell viewport) to both. (Done 2026-11-29: index.html gates on own window/skin viewport; app-framework gates on own window/parent. Behavioural switcher test + static guard checks added to `test/shell-listeners.js`.)
  Done when: both listeners verify `event.source` before acting and a static or behavioural test asserts the guard exists; `npm test` passes.
  Source: code audit 2026-11-29 (window-registry.js has the guard, these two do not).

- [x] **Messenger 7: keyboard access for the contact list, Start menu and taskbar tasks** [P2] [size:M] - In `src/skins/msnmessenger/desktop.html` the `.contact` rows, `#menu div` items and `.task` buttons are plain divs with click handlers — no `role="button"`, no `tabindex`, no Enter/Space handling, so keyboard users cannot open Discord/browser/Switch Era. Add `role="button"`, `tabindex="0"` and Enter/Space keydown handlers (reuse the existing `openApp`); keep the retro styling untouched.
  Done when: every clickable non-button element in the MSN skin is reachable and activatable by keyboard; a static check in `test/accessibility.js` or `test/msn-skin.js` asserts it; `npm run test:msn` and `npm run test:a11y` pass. (Done 2026-11-29: static contacts/menu items got `role="button"` + `tabindex="0"`; dynamic taskbar tasks get both on creation; shared `wireActivation()` handles click and Enter/Space; `test/msn-skin.js` 10/10 and `test:a11y` 9/9.)
  Source: code audit 2026-11-29 (MSN skin is all interactive divs).

- [x] **Regression-test the stale active-skin fallback** [P2] [size:S] - `src/core/skin-manager/skin-manager.js` (~:183-191) validates the remembered `localStorage.dtm_active_skin` and falls back to Windows 95 with a console warning when the stored id is not loadable — no test covers it. Add a check (extend `test/phase4-skins.js` or a small new suite): set a bogus skin id, re-init the SkinManager, assert windows95 loads. (Done 2026-11-29: new `test/skin-fallback.js` (5/5) sets a bogus id + a valid id, re-inits the manager and asserts the fallback/keep; wired as `test:skin-fallback` into `npm run verify`.)
  Done when: a test sets `dtm_active_skin` to a non-registered id and asserts the fallback skin is windows95; the suite is wired into `npm run verify`; green.
  Source: code audit 2026-11-29 (guard exists, untested).

- [x] **Wire or document the test scripts no npm script references** [P2] [size:S] - `test/terminal-pty.js` has a `test:terminal-pty` script but is not in the `verify` chain; `test/capture-visual-audit.js`, `test/five-cycle-switch.js` and `test/test-five-cycles.js` are referenced by no npm script at all. Run each once: green ones go into `verify` (or a `test:legacy` script), hanging/broken ones get a documented guard like `verify:full`'s treatment of `test:media`. (Done 2026-11-29: ran all. Green: `test:mirror-smoke` (added to `verify`), `test:five-cycles` + `test:terminal-pty` (new `verify:legacy`). Flaky: `five-cycle-switch.js` → `test:five-cycle-switch`, documented not-in-verify. Broken: `phase3-win98-deep.js` (5 real-fs checks fail on this host) → `test:win98-deep`, documented. Capture: `capture-visual-audit` script added. README lists all.)
  Done when: every file in `test/` is reachable from a documented npm script, README's Commands section says how to run it, and `npm run verify` still completes on this machine.
  Source: package.json scripts vs `ls test/` (gap found 2026-11-29).

- [x] **Extend the static accessibility audit to accessible names in all skins** [P3] [size:M] - `test/accessibility.js` checks iframes, the startup overlay and Win98 labels only; the other eight skins (~90 buttons, ~30 inputs/selects across them) are unchecked. Add a static check across `src/skins/*/desktop.html`: every `<button>` has non-empty text or an aria-label; every `<input>`/`<select>` has a label/aria-label. Fix violations with `aria-label` only (do not restructure retro markup). (Done 2026-11-29: added a text-scan `controlNameGaps()` (a DOM parse misses controls generated from JS template strings); fixed 22 gaps — 9 Win98 paint colour swatches + Outlook Subject + 6 selects, and 5 Win95 controls (Explorer path, terminal input, wallpaper/screensaver selects, ssWait). `npm run test:a11y` 9/9.)
  Done when: the audit runs over all skins and passes after fixes; `npm run test:a11y` green.
  Source: test/accessibility.js scope vs the skin files (gap found 2026-11-29).

- [x] **Align the fullscreen shortcut docs with the code** [P3] [size:S] - README's Shortcuts table says `Ctrl+F5`, but `src/components/SkinSwitcher/switcher.js` (~:62) binds bare `F5` only (and suppresses page reload). Recommended: accept both `F5` and `Ctrl+F5` in switcher.js so the documented alias works, and note in the README row that bare `F5` also toggles. (Done 2026-11-29: handler already fires on both `F5` and `Ctrl+F5` (no modifier check); comment made explicit and README row now shows both.)
  Done when: F5 and Ctrl+F5 both toggle fullscreen, README's row matches the behaviour, and `npm test` passes.
  Source: README Shortcuts table vs switcher.js:62 (mismatch found 2026-11-29).

- [x] **README: document the repo helper scripts** [P3] [size:S] - README's Setup section never mentions `launch-dtm.bat` (no-console-window launcher) or `create-shortcut.ps1` (creates the real-desktop "Desktop Time Machine" shortcut). Add a short "Windows helpers" subsection under Setup describing both. (Done 2026-11-29: "Windows helpers" subsection added under Setup.)
  Done when: README mentions both scripts with what they do; docs-only change, no code touched.
  Source: root file list vs README Setup section (gap found 2026-11-29).

## Messenger 7 skin (in progress, 2026-11-25)

- [x] A: Shell windows rebuild on live skin switch: Discord/browser windows whose chrome flavour changes are closed (F4 from the 2026-11-22 audit).
- [x] A: `msnmessenger` skin (contact list, taskbar, desktop mirror) registered and discovered.
- [x] A: MSN chrome for the Discord window (`.dtmshell-win.msn`, `chromeFlavor()` in `shell-apps.js`).
- [x] A: `test/msn-skin.js` regression suite (`npm run test:msn`).
- [x] B: optional "Messenger look" accent stylesheet injected into the Discord page (first pass in `shell-apps.js`, needs live check).
- [x] Verify the Discord page recolours with the toggle on, and check the mirrored icons do not sit under the contact window.

## Completed foundations

- [x] Shared filesystem service in the Electron main process with validated IPC: list/stat/read/write/mkdir/rename/copy/move/remove/drives/special folders.
- [x] `engine.fs` namespace plus an in-memory mock for browser development.
- [x] `permissions.js`: device namespace, UNC, short-name, reserved-name, junction and sensitive-path checks; protected-path levels; pinned executable allowlist.
- [x] Real desktop mirror across all registered skins with per-skin icon positions and live filesystem update handling.
- [x] Mac OS X Aqua skin (`desktop.js`, `apps.js`, `finder.js`, `desktop.css`), registered and tested.
- [x] All nine skins registered: Windows 95, Windows 98, Windows XP, Mac OS 8, Mac OS X, Amiga Workbench, BeOS, TempleOS and Messenger 7 (experimental).
- [x] Verification suites: `npm test`, `security-regressions.js`, `phase4-security.js`, `phase4-skins.js`, `mirror-smoke.js`, `capture-gallery.js`.
- [x] Documentation corrected: current OS list, relative links, accurate API and security descriptions.

## Phase 4 focus (reliability and security)

- [x] Least-privilege permission policy; no automatic camera/mic/location/clipboard/display-capture grants; OS picker for screen sharing.
- [x] IPC sender authorization limited to the application's own `file://` origin.
- [x] Terminal commands restricted to an allowlisted, shell-free implementation.
- [x] Browser engine URL validation restricted to http(s).
- [x] Mirror listener cleanup on unmount; startup failure recovery UI.
- [x] Manifest validation improvements and fallback-registry consistency checks.
- [x] Mac OS X Dock brings running apps up inside the container: skin windows now park open shell windows, and real Windows windows with a retro counterpart (Discord, Notepad, Calculator, Paint) open it instead of raising the host window.
- [x] Mac OS X desktop files can be sent to the Trash by dragging them onto the Dock/desktop Trash or by selecting them and pressing Delete.

## Urgent UX bugs — fix ASAP

- [x] **Mac OS X: Discord opens in a Microsoft Windows window.** Clicking Discord in the Mac OS X Dock/ShellApps opens the shell-backed Discord webview using Windows-style chrome and window controls, which breaks the Aqua illusion. The shell window presentation must follow the active skin (Mac OS X should get Aqua chrome). Reproduce: switch to Mac OS X, click Discord in the Dock. See `src/components/ShellApps/shell-apps.js` (`makeButtons`, `browserChrome`, `openWindow`) and the `dtm:skin-changed` handling of `activeSkinId`. **FIXED:** Added `emitInitialSkinChanged()` to SkinManager and call it after `mountActiveSkin()` so shell components receive the correct active skin on cold start.

- [x] **Mac OS X: the little dot next to the clock opens real Windows Settings.** Clicking the small dot beside the time in the Mac OS X menu bar launches the host Windows Settings app, which breaks the skin illusion. Fix: intercept that click inside the Mac OS X skin and show a skinned Mac-style Date & Time / System Preferences panel instead of handing it to Windows. Reported by user 2026-11-23.

## Explicitly out of scope

The product is **one computer, one underlying environment, multiple historical presentations**. These are not roadmap items and must not be introduced:

- Separate virtual disks, per-OS filesystems, duplicated home directories or virtual user accounts.
- A host/virtual storage-mode selector or any second concept of "where the computer's files live".
- Artificial separation of desktop content between skins.

Per-skin *visual* preferences (wallpaper, icon layout, screensaver) are fine; user files and application data remain shared through the real host filesystem.

## Mac OS X Trash behavior (user-reported 2026-11-23)

- [x] **Mac OS X: no Trash icon on the desktop.** Windows shows a Recycle Bin on the desktop, but Mac OS X hard-fixes Trash to the Dock (our taskbar) — so in the Mac OS X skin the Trash icon must NOT render as a desktop icon. It already lives in the Dock.
- [x] **Mac OS X: Dock Trash opens the Recycle Bin, labelled "Trash".** Clicking Trash in the Dock should open the Windows Recycle Bin contents, but the window/title must say "Trash" (keep the Mac illusion). Repro: set skin to Mac OS X, open the Dock Trash — currently broken (see user screenshot, 2026-11-23).

## Deferred engine APIs (planned, not implemented)

- `process`, `windows`, `notify`, `clipboard` and `onSkinUnload` described in `docs/SKIN_API_REFERENCE.md`.

## Architectural decisions

- Filesystem backend is shared by all skins through `engine.fs`; skins keep their own visual language.
- Destructive operations are blocked at service level on drive roots, system directories and profile roots.
- Hidden-file detection uses the pinned `%SystemRoot%\System32\attrib.exe` helper (no shell).
- `engine.fs.list()` returns `{ path, parentPath, items, truncated }` so skins can navigate upward.

## Inbox (agent-proposed)

- [x] **Give every iframe an accessible title** [P2] [accessibility] [size:S]
  Why: Three iframes have no `title`, so screen readers announce only "frame" — the main skin viewport, the Win95 DOOM frame and the Win98 IE frame.
  Done when: A static audit finds no iframe without a `title` in `src/`, and the regression test asserts it.
  Hints: `src/index.html` `#skin-viewport`; `src/skins/windows95/desktop.html` DOOM `body`; `src/skins/windows98/desktop.html` `#ie-frame`.

- [x] **Announce startup failure to screen readers** [P2] [accessibility] [size:S]
  Why: `showStartupFailure()` in `src/index.html` injects an error overlay with no live region, so assistive tech never announces that the desktop failed to start.
  Done when: The failure message is in a `role="alert"` live region and the regression test asserts it.
  Hints: `#dtmStartupFailureDetail`; keep the Retry button's visible text.

- [x] **Label unpaired form controls in Windows 98 apps** [P3] [accessibility] [size:M]
  Why: Several Win98 controls use a sibling `<label>` rather than a wrapping/`for`-linked label (Outlook "To:", display sliders, memory number), leaving them unnamed.
  Done when: Every interactive input in `src/skins/windows98/desktop.html` has an accessible name via `aria-label`, a `for`-linked label, or a wrapping label.
  Hints: Prefer `aria-label` over restructuring the markup so the retro layout is untouched.

- [x] **Add static accessibility regression suite** [P2] [tests] [size:S]
  Why: The accessibility invariants above have no automated check and regress silently when skins are edited.
  Done when: `test/accessibility.js` runs via Electron, checks the invariants above, and is wired into `npm run verify`; all suites pass.
  Hints: Follow `test/msn-skin.js` for the Electron harness and JSON summary format.

- [x] **Check keyboard focus visibility across skins** [P3] [accessibility] [size:M]
  Why: At least 12 CSS rules set `outline: none`/`outline: 0` with no `:focus-visible` replacement, so keyboard users can lose their place.
  Done when: Every interactive control that suppresses the default outline has a visible `:focus-visible` style (or an equivalent themed focus indicator).
  Hints: Done 2026-11-29 (see the OPEN TASKS entry); re-verified with `npm run test:a11y` 9/9 on 2026-11-30. Ticked here to clear the stale duplicate — no new UI change needed.

- [x] **Explore separating era styles from colour variants** [P3] [docs] [size:M]
  Why: A comparable retro-style project keeps one base look per era and applies tiny colour-variant patches at load time, which could make per-skin visual preferences cheaper here.
  Done when: A short design note in `docs/` compares the current per-skin CSS layout with a base-style-plus-variant model and recommends keep/change with reasons.
  Hints: Idea only — do not restructure skins in this run.
  Source: https://github.com/FMXExpress/Cross-Platform-Retro-OS-Styles
  Idea: Treat the era look and its colour variants as two layers instead of duplicating full stylesheets.
  Licence: MIT (per the repository's licence notice in the fetched page).
  Learn: How small variant patches avoid shipping a full stylesheet per colour scheme.

- [x] **Compare multi-environment desktop architecture notes** [P3] [docs] [size:S]
  Why: Another browser-native multi-environment desktop uses a single persistent core with swappable presentations plus a thin Electron wrapper — close to this project's "one computer, many eras" rule, so a short comparison could expose blind spots.
  Done when: A short `docs/` note lists concrete similarities/differences in filesystem, window and native-integration handling, with no code changes.
  Hints: Read-only comparison; respect this project's explicit out-of-scope list.
  Source: https://github.com/Reeyuki/YukiOS
  Idea: Keep one persistent state core and move only presentation and native integration between environments.
  Licence: MIT (per the repository's licence notice in the fetched page).
  Learn: Which capabilities belong in the shared core versus the per-era shell.

- [x] **Debounce window-registry collect() on mutations** [P2] [performance] [size:M]
  Why: `src/components/WindowTracking/window-registry.js:173` and :185 call `collect()` on every DOM mutation (style/class attribute changes included) with no debounce, so a burst of class toggles triggers many full DOM re-collects back to back; there is also a redundant 700 ms `setInterval(collect)` at :200 doing the same work when nothing changed.
  Done when: Mutation-driven collects are coalesced (e.g. requestAnimationFrame or a short timeout with a dirty flag) and a regression test asserts repeated synchronous mutations trigger at most one collect per frame/beat.
  Hints: Behaviour-preserving optimisation only — collect() output shape must not change; watch(v) also calls collect() directly, keep that.

- [x] **Stop the browser dock-sync timer when the browser window is gone** [P2] [performance] [size:S]
  Why: `src/components/ShellApps/shell-apps.js:1339` starts `setInterval(syncBrowserDock, 60)` and nothing ever clears `dockTimer`, so the 60 ms loop keeps running (and keeps calling `wfBridge.dock`) even when the browser window is closed or never docked.
  Done when: The timer is cleared (or paused) when the browser shell window closes / no dock rect applies, verified by a test or a manual probe of the counter. (Done 2026-11-27: see the OPEN TASKS index entry; new `test/browser-timers.js` 7/7. Found: `buildWaterfoxBrowser` is currently uncalled — leak dormant, live webview browser starts no timers.)
  Hints: The loop also does the 3 s fullscreen re-assert; only the no-window/no-dock idle path should stop, not the re-assert while docked.

- [x] **Event-drive the Mac OS X Safari shell sync** [P3] [performance] [size:M]
  Why: `src/skins/macosx/apps.js:298` polls `syncSafariWeb` every 120 ms while any Safari window is open; the shell already posts `dtm:safari-sync` messages on navigate/tab actions, so most beats are wasted work.
  Done when: Syncs are triggered by the existing message/rect-change events with a low-frequency fallback (e.g. 1 s) and the visual behaviour is unchanged.
  Hints: It is already cleared when the last Safari window closes (:78) — the fix is cadence, not a leak.

- [x] **Remove the per-window media-player menu dismiss listener leak** [P2] [bugs] [size:S]
  Why: `setMenu()` in `src/components/ShellApps/shell-apps.js` registered an anonymous document-level `pointerdown` handler per WMP window and `closeWindow` never removed it — one leaked listener per open/close cycle.
  Done when: The handler is stored on the entry, removed in `closeWindow`, and `test/shell-listeners.js` (in `npm run verify`) proves repeated open/close cycles leave zero listeners behind. (Fixed 2026-11-27.)
  Hints: Found via code-audit lens.

- [x] **Make Win98 Explorer show an error when fs.list stalls** [P3] [UX/robustness] [size:S]
  Why: `setupExplorer.loadPath` leaves the grid on "Reading directory..." forever if `DTM.fs.list` never resolves (cold-start latency can exceed a second); there is no timeout, error or retry.
  Done when: A bounded timeout turns the grid into an error state with a Retry affordance (or re-issues the list once); behaviour otherwise unchanged.
  Hints: UI change — left for an interactive session; the underlying cold-start latency was measured during the 2026-11-27 run (attrib.exe first spawn).

- [x] **Deduplicate the exp-* IDs shared by Win98 My Documents and Explorer bodies** [P3] [lint] [size:S]
  Why: `mydocs` and `explorer` in `src/skins/windows98/desktop.html` both render `id="exp-up"`, `exp-path`, `exp-status` etc., so two open windows carry duplicate IDs (invalid HTML; wiring only survives because `setupExplorer` uses scoped `win.querySelector`, and its `win.querySelector('#exp-up')` calls have no null guard).
  Done when: Each body's controls are identified without duplicate DOM IDs (e.g. class-based hooks) and `setupExplorer` guards its lookups; `npm run test:keys` and `win98-folder-terminal.js` still pass. (Done 2026-11-27: My Documents uses `data-exp` hooks, `setupExplorer` resolves both forms and guards its lookups; dup-ID audit across all skins is clean.)
  Hints: Keep the retro markup untouched otherwise; no behaviour change intended.

- [x] **Remove or wire the dead ie* helpers in the Win95 skin** [P3] [lint] [size:S]
  Why: `src/skins/windows95/desktop.html` still defines `window.ieBack/ieForward/ieStop/ieRefresh/ieOpenExternal` referencing `#ie-frame`, but no Win95 IE window with that iframe exists any more (The Internet delegates to the shell browser).
  Done when: The dead helpers are deleted (or the delegation path reuses them); no remaining reference to `#ie-frame` in the Win95 skin; `npm test` passes. (Done 2026-11-27: helpers removed with a note; `npm test` passes.)
  Hints: Pure cleanup; verify-all's Win95 block no longer depends on them.

- [x] **Regression-test webview guest hardening** [P2] [security/tests] [size:S]
  Why: `electron/main/webview-security.js` enforces the remote-guest sandbox (http(s) only, no preload/Node, no popups) but no test covered it, so a future edit could silently weaken it.
  Done when: a suite exercises the URL policy, attach-time preference stripping, guest navigation/redirect guards and the main-window navigation guard; wired into `npm run verify`. (Done 2026-11-30: `test/webview-hardening.js`, 22/22; `npm run verify` green.)
  Hints: EventEmitter fakes are enough — no real webview or network needed. `test/run-electron.js` supplies the harness.
  Source: discovery (security lens), 2026-11-30.
- [ ] **Fix broken Recycle Bin rendering in Windows XP skin** [P3] [size:M] - The Recycle Bin folder in the Windows XP skin reports "The Recycle Bin is empty" even when items exist, and toolbar buttons (Empty Recycle Bin, Refresh) may fail. Debug the DTM.fs.recycleList/recycleEmpty IPC integration in `src/core/desktop-engine/engine.js` (line 101-103) and the PowerShell-based listRecycleBin implementation (desktop-integration.js:562-587). Add console logging or visual indicators for Recycle Bin state.

- [ ] **Show the user's real open host windows inside the Desktop Time Machine taskbar (per-skin era)** [P2] [feature] [size:XL]
  Why: Requested by the user 2026-11-30. Applications the user has open on the real Windows desktop should appear in the Desktop Time Machine's taskbar/dock inside the active skin, and launching one must open it *within the container* styled as that era — not as a bare host window escaping the illusion. Partial precedent exists: the Mac OS X Dock already parks/opens shell windows with retro counterparts (Discord, Notepad, Calculator, Paint — see Phase 4 focus), but this must cover ALL open host windows, in every skin's taskbar.
  Done when: every open host application window is listed in the active skin's taskbar/dock (live: opens, closes and renames are reflected); clicking an entry opens it inside the container with that era's window chrome; other registered skins (Win95/98/XP, Mac OS 8, Amiga, BeOS, TempleOS, MSN) get the same behaviour; a regression test covers the taskbar listing.
  Hints: `src/components/ShellApps/shell-apps.js` (openWindow/chromeFlavor) and `src/components/WindowTracking/window-registry.js` already collect host windows; extend rather than duplicate. Respect the out-of-scope list — no virtual desktops or per-OS filesystems.
  Source: user request 2026-11-30 ("windows show inside the Desktop Time Machine in the task bar… they'll open within the container of that era").

- [ ] **Validate URLs in the browser-mode `openExternalUrl` mock** [P3] [security] [size:S]
  Why: `src/core/desktop-engine/engine.js:589` calls `window.open(url, '_blank')` with no scheme check, unlike the Electron preload path which rejects `file:`/`javascript:`/`data:` URLs. Browser-development mode can therefore open arbitrary schemes from a skin.
  Done when: the mock rejects non-http(s) URLs with a clear error and a regression test asserts both accepted and rejected schemes.
  Hints: mirror `electron/security/permissions.js#isSafeExternalUrl`; keep the mock's return shape when accepted.

- [ ] **Gate skin-side `postMessage` state listeners by `event.source`** [P3] [security] [size:M]
  Why: top-level listeners in `index.html`, `window-registry.js` and `shell-apps.js` check `event.source`, but skin listeners such as `src/skins/windows95/desktop.html:246` accept `dtm:windows-state` / `dtm:webapp-state` from any frame and render it into taskbar UI.
  Done when: every skin message listener handling shell state verifies the source is the parent shell; a static audit asserts no unguarded listener remains.
  Hints: shell/iframe forwarding already exists — restrict, don't add new channels; keep the retro UI unchanged.

- [ ] **Escape error text in skin Explorer/Finder error paths** [P3] [security/tests] [size:S]
  Why: Win95 (`desktop.html:589`), Win98 (`desktop.html` Explorer) and Mac OS 8 (`desktop.html:821`) build error UI with `innerHTML` + `err.message`; filesystem error strings can include user-controlled path text.
  Done when: error paths use `textContent` or an escape helper, and a static regression check covers all skin error UI.
  Hints: `src/core/desktop-mirror/desktop-mirror.js` already has an `escapeHtml` pattern to copy.

- [ ] **Escape skin-switcher card metadata** [P3] [security] [size:S]
  Why: `src/components/SkinSwitcher/switcher.js:119-132` interpolates manifest fields (`name`, `description`, `era`, `version`, capabilities) into `innerHTML`; a third-party manifest could inject markup.
  Done when: text fields are escaped before interpolation and a static or unit check asserts the helper is applied.
  Hints: low severity (skins already execute JS), so keep it behaviour-preserving; leave trusted preview URLs and theme colours intact.

- [ ] **Map the app's defenses to the Electron security checklist** [P3] [docs] [size:S]
  Why: The app already isolates remote guests, validates IPC senders and sets per-skin CSPs, but there is no single place showing which checklist items are satisfied and which are deliberate deviations (e.g. http(s) guest URLs and `'unsafe-inline'` in retro skins).
  Done when: a short `docs/` note maps each relevant checklist item to its code path and records the accepted deviations with reasons; docs-only change.
  Hints: Keep it descriptive, not a new policy. `electron/main/webview-security.js`, `electron/main/main.js` and the skin CSP meta tags are the main sources.
  Source: https://www.electronjs.org/docs/latest/tutorial/security
  Idea: Use a published checklist as an audit lens, then document the project's concrete deviations instead of silently drifting from the guidance.
  Licence: MIT (Electron project documentation).
  Learn: Which hardening rules are already covered by the guest sandbox and IPC guards, and where a written exception is more honest than a risky refactor.

## Decisions made (review me)

- 2026-11-27: Win95 'The Internet' stale test vs Phase-4 architecture — updated the test to assert the `dtm:launch-webapp(app:browser)` delegation instead of an in-skin `#ie-frame` window (option 1). The delegation is deliberate shipped behaviour; restoring an inline iframe would duplicate the real browser. Checkpoint SHA fd613cd.
- 2026-11-29: Chose per-control themed `:focus-visible` outlines using `currentColor` with an offset over a fixed global color or browser defaults. Reason: preserve each skin's palette while adding a visible keyboard-only indicator. Checkpoint SHA be16abb.

