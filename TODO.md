# Bugs

Reviewed against upstream `master` @ v0.11.0 after merging the new
two-world (`world: "MAIN"`) architecture into the Firefox branch.

## High

- [ ] **`restore_defaults()` crashes in error handler — `status` scoping bug**
      `src/ui/options/options.js`: `const status` is declared inside the `try` block (~line 856)
      but referenced in the `catch` block. Since `const` is block-scoped, if the
      `try` body throws, the `catch` block hits `ReferenceError: status is not defined`, hiding
      the original error and leaving the options page in a broken state.
      _Still present upstream._

## Medium

- [ ] **No Firefox E2E coverage**
      The Playwright-based Firefox E2E harness added in `af7f8dc` was reverted in
      `3a778fb`. The `test:e2e:firefox` script and the `playwright` devDependency
      were removed during the v0.11.0 merge because the script fell through to
      `run-e2e.js`'s default branch and silently ran the **entire Chrome suite**
      against `dist/chrome` while reporting as a Firefox run. Firefox is currently
      verified only by unit tests and manual loading. Re-add a real harness before
      claiming Firefox E2E parity.

      This matters most for the compartment boundary: `toPageDetail()` in
      `entries/content-bridge.js` is unit-tested with a stubbed `cloneInto`, but
      no test has ever run against Gecko's real content-script/page isolation.
      That boundary silently disabled the whole extension once already.

- [ ] **`build:release` scripts use POSIX env syntax — broken on Windows**
      `package.json`: `"build:release": "RELEASE=1 node scripts/build.mjs ..."` — the
      `RELEASE=1` prefix is POSIX-only. On Windows (cmd/PowerShell), this fails with
      `'RELEASE=1' is not recognized`. Needs `cross-env` or a `--release` CLI flag.
      _Still present upstream._

- [ ] **Popup `sendMessage` calls have no `.catch()` — unhandled rejections**
      `src/ui/popup/popup.js`: `setSpeed()` and `adjustSpeed()` call
      `browser.tabs.sendMessage()` without `.catch()`. On internal pages (`chrome://`,
      `about:`) or when the content script isn't injected, this produces unhandled Promise
      rejections. Also, on Chrome, returning `undefined` from `onMessage` listeners causes
      the polyfill to reject with "message port closed" on every message.

## Low

- [ ] **`StorageManager.get()` missing `chrome.runtime.lastError` check**
      `src/core/storage-manager.js`: the callback (Chrome) path for `get()` doesn't
      check `chrome.runtime.lastError`, unlike `set()`, `remove()`, and `clear()` which all do.
      The promise (Firefox) path is unaffected — the polyfill/native API rejects.
      _Still present upstream._

- [ ] **Stale comment in `styles/controller-css-defaults.js`**
      The header says non-matching domain rules get a `[data-vsc-never]` selector.
      `inject.js` `preprocessDomainCSS()` actually deletes the whole rule.
      _Upstream comment drift; harmless but misleading._

# Resolved

Fixed or made moot by the v0.11.0 merge:

- ~~`injection-bridge.test.js` polyfill wraps sync throws in Promises~~ — the file was
  replaced by `entries/content-bridge.js`. The same hazard reappeared during the
  polyfill port and was fixed there: `handleWriteError` now handles both the
  synchronous throw and the promise rejection. `content-bridge.test.js` stubs were
  switched to callback style because the polyfill drives `chrome.*` with callbacks.
- ~~`get-status` promise never resolves~~ — no `get-status` handler exists in the new bridge.
- ~~`setupDocumentCSS` always 404s on iframe CSS injection~~ — removed; CSS now goes through
  `adoptedStyleSheets`.
- ~~`validate-extension.js` checks for nonexistent `shadow.css`~~ — fixed, along with the
  stale `dist/content.js` paths, during the merge.
- ~~Wrong polyfill URL in `CONTRIBUTING.md`~~ — corrected to `mozilla/webextension-polyfill`.
