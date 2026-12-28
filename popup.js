function normalizeHost(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw.trim().toLowerCase().replace(/^www\./, "");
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

function hostMatches(host, disabledHost) {
  const h = normalizeHost(host);
  const d = normalizeHost(disabledHost);
  if (!h || !d) return false;
  return h === d || h.endsWith("." + d);
}

const statusPill = document.getElementById("status-pill");
const siteHostEl = document.getElementById("site-host");
const siteDescEl = document.getElementById("site-desc");
const toggleBtn = document.getElementById("toggle-btn");
const allowlistSection = document.getElementById("allowlist-section");
const allowlistEl = document.getElementById("allowlist");
const extVersionEl = document.getElementById("ext-version");
const updateStatusEl = document.getElementById("update-status");
const updateMetaEl = document.getElementById("update-meta");
const updateBtn = document.getElementById("update-btn");
const updateActionsEl = document.getElementById("update-actions");
const applyNativeUpdateBtn = document.getElementById("apply-native-update-btn");
const downloadCrxLink = document.getElementById("download-crx-link");
const updateHintEl = document.getElementById("update-hint");

let activeTab = null;
let currentHost = "";

function formatCheckedAt(ts) {
  if (!ts) return "";
  try {
    return "Last checked " + new Date(ts).toLocaleString();
  } catch {
    return "";
  }
}

function renderUpdateState(updateState, localVaftVersion, extensionVersion) {
  if (extensionVersion) {
    extVersionEl.textContent = "v" + extensionVersion;
  }

  const localVer =
    (updateState && updateState.localVaftVersion) || localVaftVersion || "unknown";

  updateStatusEl.className = "update-status";
  updateActionsEl.classList.add("hidden");
  applyNativeUpdateBtn.classList.add("hidden");
  downloadCrxLink.classList.add("hidden");
  updateHintEl.textContent = "";

  if (!updateState) {
    updateStatusEl.textContent =
      localVer === "unknown"
        ? "Extension needs reload in helium://extensions"
        : `vaft v${localVer} installed`;
    if (localVer === "unknown") {
      updateStatusEl.classList.add("warn");
    }
    updateMetaEl.textContent = "Not checked yet.";
    return;
  }

  updateMetaEl.textContent = formatCheckedAt(updateState.checkedAt);

  if (updateState.nativeUpdateStatus === "update_available") {
    applyNativeUpdateBtn.textContent = updateState.nativeUpdateVersion
      ? `Restart to apply v${updateState.nativeUpdateVersion}`
      : "Restart to apply update";
    applyNativeUpdateBtn.classList.remove("hidden");
    updateActionsEl.classList.remove("hidden");
  }
  if (updateState.extUpdateAvailable && updateState.crxDownloadUrl) {
    downloadCrxLink.href = updateState.crxDownloadUrl;
    downloadCrxLink.classList.remove("hidden");
    updateActionsEl.classList.remove("hidden");
  }

  if (updateState.extUpdateAvailable && updateState.vaftUpdateAvailable) {
    updateStatusEl.textContent = `Updates available: ext v${updateState.remoteExtVersion}, vaft v${updateState.remoteVaftVersion}`;
    updateStatusEl.classList.add("warn");
    updateHintEl.textContent =
      "Helium auto-updates packed .crx installs from update_url (or click Update in helium://extensions).";
  } else if (updateState.extUpdateAvailable) {
    updateStatusEl.textContent = `Extension update available: v${updateState.localExtVersion || extensionVersion} → v${updateState.remoteExtVersion}`;
    updateStatusEl.classList.add("warn");
    updateHintEl.textContent =
      "Helium auto-updates packed .crx installs from update_url (or click Update in helium://extensions).";
  } else if (updateState.vaftUpdateAvailable) {
    updateStatusEl.textContent = `vaft update available: v${localVer} → v${updateState.remoteVaftVersion}`;
    updateStatusEl.classList.add("warn");
    updateHintEl.textContent =
      "A new .crx release builds automatically daily; Helium will update once published.";
    updateActionsEl.classList.remove("hidden");
  } else if (updateState.error) {
    updateStatusEl.textContent = `Check failed: ${updateState.error}`;
    updateStatusEl.classList.add("err");
  } else {
    const extNote = updateState.remoteExtVersion
      ? `ext v${updateState.remoteExtVersion}, `
      : "";
    updateStatusEl.textContent = `Up to date (${extNote}vaft v${updateState.remoteVaftVersion || localVer})`;
    updateStatusEl.classList.add("ok");
  }
}

function render(disabledHosts) {
  if (!currentHost) {
    statusPill.textContent = "N/A";
    statusPill.className = "pill pill-na";
    siteHostEl.textContent = "No website";
    siteDescEl.textContent = "Open an http/https page to toggle per-site blocking.";
    toggleBtn.textContent = "Unavailable";
    toggleBtn.disabled = true;
    toggleBtn.className = "btn";
  } else {
    const isDisabled = disabledHosts.some((d) => hostMatches(currentHost, d));
    siteHostEl.textContent = currentHost;
    toggleBtn.disabled = false;
    if (isDisabled) {
      statusPill.textContent = "OFF";
      statusPill.className = "pill pill-off";
      siteDescEl.textContent = "Ad blocking is paused on this site.";
      toggleBtn.textContent = "Enable on this site";
      toggleBtn.className = "btn btn-enable";
    } else {
      statusPill.textContent = "ON";
      statusPill.className = "pill pill-on";
      siteDescEl.textContent = "Blocking ads, trackers, and promos.";
      toggleBtn.textContent = "Pause on this site";
      toggleBtn.className = "btn btn-pause";
    }
  }

  allowlistEl.innerHTML = "";
  if (disabledHosts.length === 0) {
    allowlistSection.classList.add("hidden");
  } else {
    allowlistSection.classList.remove("hidden");
    for (const host of disabledHosts) {
      const li = document.createElement("li");
      const span = document.createElement("span");
      span.textContent = host;
      const btn = document.createElement("button");
      btn.className = "remove-btn";
      btn.title = `Re-enable on ${host}`;
      btn.textContent = "×";
      btn.addEventListener("click", async () => {
        const res = await chrome.runtime.sendMessage({ type: "removeHost", host });
        if (res && res.ok) {
          render(res.disabledHosts);
          if (activeTab && activeTab.id && hostMatches(currentHost, host)) {
            chrome.tabs.reload(activeTab.id);
          }
        }
      });
      li.appendChild(span);
      li.appendChild(btn);
      allowlistEl.appendChild(li);
    }
  }
}

toggleBtn.addEventListener("click", async () => {
  if (!currentHost) return;
  toggleBtn.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: "toggleHost", host: currentHost });
  if (res && res.ok) {
    render(res.disabledHosts);
    if (activeTab && activeTab.id) {
      chrome.tabs.reload(activeTab.id);
    }
  } else {
    toggleBtn.disabled = false;
  }
});

function sendMessageWithTimeout(msg, timeoutMs = 15000) {
  return Promise.race([
    chrome.runtime.sendMessage(msg),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), timeoutMs)
    )
  ]);
}

updateBtn.addEventListener("click", async () => {
  updateBtn.disabled = true;
  updateBtn.textContent = "Checking…";
  updateStatusEl.className = "update-status";
  updateStatusEl.textContent = "Checking for updates…";
  try {
    const res = await sendMessageWithTimeout({ type: "checkUpdates" }, 15000);
    if (res && res.updateState) {
      renderUpdateState(res.updateState, "", res.extensionVersion);
    } else {
      updateStatusEl.textContent =
        (res && res.error) || "Check failed: no response.";
      updateStatusEl.classList.add("err");
    }
  } catch (err) {
    updateStatusEl.textContent =
      err && err.message === "timeout"
        ? "Timed out — click Reload on this extension in helium://extensions."
        : "Check failed: extension error.";
    updateStatusEl.classList.add("err");
  } finally {
    updateBtn.disabled = false;
    updateBtn.textContent = "Check for updates";
  }
});

applyNativeUpdateBtn.addEventListener("click", () => {
  chrome.runtime.reload();
});

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;
  currentHost = activeTab ? extractHost(activeTab.url || "") : "";
  const res = await chrome.runtime.sendMessage({ type: "getState" });
  render((res && res.disabledHosts) || []);
  renderUpdateState(
    res && res.updateState,
    res && res.localVaftVersion,
    res && res.extensionVersion
  );
})();
