# Terminal-Browse AdBlock for Helium / Chromium (MV3)

Standalone Manifest V3 extension for **Helium** (and other Chromium-based browsers) with:

- **Network blocking (`rules.json`)** — `declarativeNetRequest` rules blocking common ad/tracker domains, YouTube ad endpoints, and Twitch ad hosts (`edge.ads.twitch.tv`, `ads.twitch.tv`, `video-effects.twitch.tv`). Leaves `*.ttvnw.net` playlists untouched so `vaft` can detect `#EXT-X-DATERANGE` SSAI ad markers.
- **Twitch ad blocking (`twitch-vaft.js`)** — full `vaft` userscript (`xBandaku/TwitchAdSolutions` v68.5.66), injected at `document_start` in `world: "MAIN"` on `*://*.twitch.tv/*`.
- **YouTube ad blocking (`youtube-json-prune.js`)** — recursive JSON pruner (`ytInitialData`, `ytInitialPlayerResponse`, `JSON.parse`, `Response.prototype.json`) + live ad-skipper, injected at `document_start` in `world: "MAIN"` on `*://*.youtube.com/*`.
- **Cosmetic hiding (`cosmetic-global.css`, `cosmetic-youtube.css`)** — hides common ad containers and YouTube ad/promo slots.
- **Per-site toggle button (`popup.html`, `background.js`)** — click the extension icon in the toolbar to pause/resume blocking for the current website (disables network rules, cosmetic CSS, and userscripts on that domain and reloads the tab). Paused sites show an `OFF` badge and can be managed from the popup.
- **Update checker (`popup.html`, `background.js`, `update.ps1`)** — click **Check for updates** in the popup to check whether a newer `vaft.user.js` is available on GitHub (`xBandaku/TwitchAdSolutions`). Because Chrome MV3 extensions cannot overwrite their own packaged JS or execute remotely downloaded scripts, use `update.ps1` (or the download link) to apply the update, then reload the extension.

## Install

1. Unzip this folder somewhere permanent (don't delete it after loading).
2. Open `helium://extensions` (or `chrome://extensions`).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked**.
5. Select the extracted folder containing `manifest.json`.

## Self-Hosted Remote Updater (`.crx` + `update_url`)

This extension is configured with a self-hosted CRX3 auto-updater:

- **`manifest.json`** sets `"update_url"` to `https://raw.githubusercontent.com/duoprog4/slop/main/updates.xml` (update this URL if you host `updates.xml` somewhere else).
- **`pack-crx.py`** builds a signed **CRX3** package (`dist/terminal-browse-adblock.crx`) and a matching Google Update v2 manifest (`dist/updates.xml`), using only Python stdlib + `openssl`. It generates a persistent RSA-2048 key at `../helium-adblock-key.pem` (outside the extension folder so it stays private and keeps the Extension ID stable across releases).
- **`release.ps1`** wraps the release flow:

```powershell
# Pack the current version into dist/
powershell -ExecutionPolicy Bypass -File .\release.ps1

# Pull latest vaft, bump patch version, and pack a new .crx + updates.xml
powershell -ExecutionPolicy Bypass -File .\release.ps1 -UpdateVaft -Bump patch
```

To publish an update manually:
1. Upload `dist/terminal-browse-adblock.crx` to the matching GitHub Release tag (e.g. `v1.2.1`) at the `codebase` URL in `dist/updates.xml`.
2. Commit and push `updates.xml` (automatically synced from `dist/updates.xml` by `release.ps1`).
3. Chromium/Helium checks `update_url` periodically and installs the newer `.crx` when permitted (and clicking **Check for updates** in the popup calls `chrome.runtime.requestUpdateCheck()` and checks both `updates.xml` and `vaft.user.js` immediately).

### Automated Daily Releases (GitHub Actions)

`.github/workflows/auto-release.yml` runs daily at 06:00 UTC (and can be triggered manually via **workflow_dispatch**). When a newer `vaft.user.js` is detected:
1. Updates `twitch-vaft.js` and bumps the patch version in `manifest.json`.
2. Signs a new CRX3 using the `CRX_SIGNING_KEY` repository secret.
3. Commits `twitch-vaft.js`, `manifest.json`, and `updates.xml` to `main`.
4. Publishes a new GitHub Release with `terminal-browse-adblock.crx`.

> **Important:** Chromium/Helium **never** auto-updates extensions loaded via **Load unpacked**. To get native auto-updates, remove the unpacked install in `helium://extensions` and install the signed `.crx` (`dist/terminal-browse-adblock.crx`).

> **Keep `helium-adblock-key.pem` private and backed up.** Losing it changes your Extension ID, which breaks automatic updates for existing installs.

## Notes

- On Twitch, avoid running a second Twitch adblocker alongside `vaft` — competing blockers can interfere when swapping backup streams.
- To update Twitch ad blocking later, click **Check for updates** in the popup, or run `powershell -ExecutionPolicy Bypass -File .\update.ps1` (add `-SyncLocal` to also sync `youtube-json-prune.js` from `terminal-browse`), then click **Reload** on the extension card.
