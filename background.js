const STORAGE_KEY = "disabledHosts";
const UPDATE_STORAGE_KEY = "updateState";
const ALLOW_RULE_ID_BASE = 10000;
const VAFT_UPDATE_URL =
  "https://raw.githubusercontent.com/xBandaku/TwitchAdSolutions/master/vaft/vaft.user.js";

function normalizeHost(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw.trim().toLowerCase().replace(/^www\./, "");
}

function hostMatches(host, disabledHost) {
  const h = normalizeHost(host);
  const d = normalizeHost(disabledHost);
  if (!h || !d) return false;
  return h === d || h.endsWith("." + d);
}

async function getDisabledHosts() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const list = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
  return [...new Set(list.map(normalizeHost).filter(Boolean))].sort();
}

async function setDisabledHosts(hosts) {
  const clean = [...new Set(hosts.map(normalizeHost).filter(Boolean))].sort();
  await chrome.storage.local.set({ [STORAGE_KEY]: clean });
  await applyRules(clean);
  await updateActiveTabBadges(clean);
  return clean;
}

async function applyAllowRules(disabledHosts) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing
    .filter((r) => r.id >= ALLOW_RULE_ID_BASE)
    .map((r) => r.id);

  const addRules = disabledHosts.map((host, idx) => ({
    id: ALLOW_RULE_ID_BASE + idx,
    priority: 2,
    action: { type: "allow" },
    condition: {
      initiatorDomains: [host]
    }
  }));

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules
  });
}

async function applyContentScripts(disabledHosts) {
  const existing = await chrome.scripting.getRegisteredContentScripts();
  if (existing.length > 0) {
    await chrome.scripting.unregisterContentScripts({
      ids: existing.map((s) => s.id)
    });
  }

  const excludeMatches = disabledHosts.flatMap((host) => [
    `*://${host}/*`,
    `*://*.${host}/*`
  ]);

  const scripts = [
    {
      id: "tb-twitch-vaft",
      matches: ["*://*.twitch.tv/*"],
      excludeMatches,
      js: ["twitch-vaft.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: false
    },
    {
      id: "tb-youtube-prune",
      matches: ["*://*.youtube.com/*"],
      excludeMatches,
      js: ["youtube-json-prune.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: false
    },
    {
      id: "tb-cosmetic-global",
      matches: ["<all_urls>"],
      excludeMatches,
      css: ["cosmetic-global.css"],
      runAt: "document_start"
    },
    {
      id: "tb-cosmetic-youtube",
      matches: ["*://*.youtube.com/*"],
      excludeMatches,
      css: ["cosmetic-youtube.css"],
      runAt: "document_start"
    }
  ];

  await chrome.scripting.registerContentScripts(scripts);
}

let applyChain = Promise.resolve();
function applyRules(disabledHosts) {
  applyChain = applyChain
    .catch(() => {})
    .then(async () => {
      await applyAllowRules(disabledHosts);
      await applyContentScripts(disabledHosts);
    });
  return applyChain;
}

function extractHost(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return normalizeHost(u.hostname);
  } catch {
    return "";
  }
}

async function updateBadgeForTab(tab, disabledHosts) {
  if (!tab || !tab.id) return;
  const host = extractHost(tab.url || "");
  if (!host) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: "" });
    return;
  }
  const list = disabledHosts || (await getDisabledHosts());
  const isDisabled = list.some((d) => hostMatches(host, d));
  await chrome.action.setBadgeText({
    tabId: tab.id,
    text: isDisabled ? "OFF" : ""
  });
  await chrome.action.setBadgeBackgroundColor({
    tabId: tab.id,
    color: "#5c6370"
  });
}

async function updateActiveTabBadges(disabledHosts) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    updateBadgeForTab(tab, disabledHosts).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const hosts = await getDisabledHosts();
  await applyRules(hosts);
  await updateActiveTabBadges(hosts);
});

chrome.runtime.onStartup.addListener(async () => {
  const hosts = await getDisabledHosts();
  await applyRules(hosts);
  await updateActiveTabBadges(hosts);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === "loading") {
    updateBadgeForTab(tab).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await updateBadgeForTab(tab);
  } catch {}
});

function parseUserscriptVersion(text) {
  if (!text || typeof text !== "string") return "";
  const m = text.slice(0, 4096).match(/\/\/\s*@version\s+(\S+)/);
  return m ? m[1].trim() : "";
}

function compareVersions(a, b) {
  const pa = String(a || "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

async function getLocalVaftVersion() {
  try {
    const res = await fetch(chrome.runtime.getURL("twitch-vaft.js"));
    if (!res.ok) return "";
    return parseUserscriptVersion(await res.text());
  } catch {
    return "";
  }
}

function requestNativeUpdateCheck() {
  return new Promise((resolve) => {
    try {
      if (typeof chrome.runtime.requestUpdateCheck !== "function") {
        resolve({ status: "", version: "" });
        return;
      }
      const maybePromise = chrome.runtime.requestUpdateCheck((status, details) => {
        if (chrome.runtime.lastError) {
          resolve({ status: "", version: "" });
          return;
        }
        resolve({
          status: status || "",
          version: (details && details.version) || ""
        });
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise
          .then((res) => {
            if (res && typeof res === "object") {
              resolve({
                status: res.status || "",
                version: res.version || ""
              });
            }
          })
          .catch(() => resolve({ status: "", version: "" }));
      }
    } catch {
      resolve({ status: "", version: "" });
    }
  });
}

async function getUpdateState() {
  const data = await chrome.storage.local.get(UPDATE_STORAGE_KEY);
  return data[UPDATE_STORAGE_KEY] || null;
}

function parseUpdateXml(xmlText) {
  if (!xmlText || typeof xmlText !== "string") return null;
  const tagMatch = xmlText.match(/<updatecheck\b[^>]*>/i);
  if (!tagMatch) return null;
  const tag = tagMatch[0];
  const verMatch = tag.match(/\bversion=["']([^"']+)["']/i);
  const urlMatch = tag.match(/\bcodebase=["']([^"']+)["']/i);
  if (!verMatch) return null;
  return {
    version: verMatch[1].trim(),
    codebase: urlMatch ? urlMatch[1].trim() : ""
  };
}

async function checkForUpdates() {
  const manifest = chrome.runtime.getManifest();
  const localExtVersion = manifest.version || "";
  const updateUrl = manifest.update_url || "";
  const localVaftVersion = await getLocalVaftVersion();
  const state = {
    checkedAt: Date.now(),
    localExtVersion,
    remoteExtVersion: "",
    extUpdateAvailable: false,
    crxDownloadUrl: "",
    extError: "",
    localVaftVersion,
    remoteVaftVersion: "",
    vaftUpdateAvailable: false,
    nativeUpdateStatus: "",
    nativeUpdateVersion: "",
    error: ""
  };

  const errors = [];

  const nativeCheck = await requestNativeUpdateCheck();
  state.nativeUpdateStatus = nativeCheck.status;
  state.nativeUpdateVersion = nativeCheck.version;

  if (updateUrl) {
    try {
      const res = await fetch(updateUrl, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const parsed = parseUpdateXml(await res.text());
      if (!parsed) {
        throw new Error("Invalid updates.xml");
      }
      state.remoteExtVersion = parsed.version;
      state.crxDownloadUrl = parsed.codebase;
      state.extUpdateAvailable = compareVersions(localExtVersion, parsed.version) < 0;
    } catch (err) {
      state.extError = err && err.message ? err.message : "Network error";
    }
  }

  try {
    const res = await fetch(VAFT_UPDATE_URL, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    const remoteVersion = parseUserscriptVersion(text);
    if (!remoteVersion) {
      throw new Error("Could not read remote vaft version");
    }
    state.remoteVaftVersion = remoteVersion;
    state.vaftUpdateAvailable = localVaftVersion
      ? compareVersions(localVaftVersion, remoteVersion) < 0
      : true;
  } catch (err) {
    errors.push(`vaft: ${err && err.message ? err.message : "Network error"}`);
  }

  if (errors.length > 0 && state.extError) {
    state.error = `CRX (${state.extError}); ${errors.join("; ")}`;
  } else if (errors.length > 0) {
    state.error = errors.join("; ");
  } else if (state.extError) {
    state.error = `CRX (${state.extError})`;
  }

  await chrome.storage.local.set({ [UPDATE_STORAGE_KEY]: state });
  return state;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "getState") {
        const [hosts, updateState, localVaftVersion] = await Promise.all([
          getDisabledHosts(),
          getUpdateState(),
          getLocalVaftVersion()
        ]);
        sendResponse({
          disabledHosts: hosts,
          updateState,
          localVaftVersion,
          extensionVersion: chrome.runtime.getManifest().version
        });
      } else if (msg.type === "checkUpdates") {
        const updateState = await checkForUpdates();
        sendResponse({
          ok: !updateState.error,
          updateState,
          extensionVersion: chrome.runtime.getManifest().version
        });
      } else if (msg.type === "toggleHost") {
        const target = normalizeHost(msg.host);
        if (!target) {
          sendResponse({ ok: false });
          return;
        }
        const hosts = await getDisabledHosts();
        const idx = hosts.indexOf(target);
        if (idx >= 0) hosts.splice(idx, 1);
        else hosts.push(target);
        const updated = await setDisabledHosts(hosts);
        sendResponse({
          ok: true,
          disabled: updated.includes(target),
          disabledHosts: updated
        });
      } else if (msg.type === "removeHost") {
        const target = normalizeHost(msg.host);
        const hosts = (await getDisabledHosts()).filter((h) => h !== target);
        const updated = await setDisabledHosts(hosts);
        sendResponse({ ok: true, disabledHosts: updated });
      } else {
        sendResponse({ ok: false, error: `Unknown message type: ${msg && msg.type}` });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err && err.message ? err.message : "Background error"
      });
    }
  })();
  return true;
});
