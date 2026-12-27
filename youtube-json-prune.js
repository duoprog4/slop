// @name YouTube ad blocking (recursive JSON prune + live ad-skipper)
// @match youtube.com
// @run-at document-start
// uBlock Origin-style ad blocking for YouTube:
//  1. Recursively prune ad-placement keys from ytInitialData /
//     ytInitialPlayerResponse before the player parses them (edit-object-on-setter).
//  2. Hook JSON.parse + Response.prototype.json so dynamically-fetched player
//     responses (SPA /watch navigations, nested renderers) are pruned too.
//  3. Fallback live ad-skipper: if an ad is still showing, mute it, fast-forward
//     to the end, click the skip button, and restore state once it clears.
(function () {
    "use strict";
    if (window.__tbYtAdBlock) return;      // idempotency: never re-hook on re-injection
    window.__tbYtAdBlock = true;

    var KEYS = [
        "adPlacements", "playerAds", "adSlots", "adSlotRenderer",
        "adBreakHeartbeatParams", "adBreakParams", "adThrottlingConfig",
        "playerLegacyDesktopWatchAdsRenderer"
    ];
    var KEYSET = {};
    for (var i = 0; i < KEYS.length; i++) KEYSET[KEYS[i]] = true;

    var MAX_DEPTH = 24;                    // recursion safety
    var visited = new WeakSet();           // cycle safety

    function prune(obj, depth) {
        if (!obj || typeof obj !== "object" || depth > MAX_DEPTH) return obj;
        if (visited.has(obj)) return obj;
        visited.add(obj);
        if (Array.isArray(obj)) {
            for (var i = 0; i < obj.length; i++) prune(obj[i], depth + 1);
        } else {
            for (var k in obj) {
                if (Object.prototype.hasOwnProperty.call(obj, k)) {
                    if (KEYSET[k]) { delete obj[k]; continue; }
                    prune(obj[k], depth + 1);
                }
            }
        }
        return obj;
    }
    function pruneSafe(obj) { try { return prune(obj, 0); } catch (e) { return obj; } }

    // Hook a window global so ad keys are pruned on assignment.
    function hook(name) {
        var stored;
        try {
            Object.defineProperty(window, name, {
                configurable: true,
                get: function () { return stored; },
                set: function (v) { stored = pruneSafe(v); },
            });
        } catch (e) { /* property may be non-configurable */ }
        if (window[name] !== undefined) stored = pruneSafe(window[name]);
    }
    hook("ytInitialData");
    hook("ytInitialPlayerResponse");

    // Hook JSON.parse: prune only payloads that actually contain ad keys.
    // Cheap substring gate on the raw text keeps unrelated JSON untouched.
    var origParse = JSON.parse;
    JSON.parse = function (text, reviver) {
        var result = origParse.call(JSON, text, reviver);
        if (typeof text === "string" &&
            (text.indexOf("adPlacements") !== -1 ||
             text.indexOf("playerAds") !== -1 ||
             text.indexOf("adSlots") !== -1 ||
             text.indexOf("adBreakParams") !== -1)) {
            pruneSafe(result);
        }
        return result;
    };

    // Hook Response.prototype.json: prune fetch-based player/ad responses
    // (the youtubei/v1/player endpoint hit during SPA navigation).
    if (window.Response && window.Response.prototype &&
        typeof window.Response.prototype.json === "function") {
        var origJson = window.Response.prototype.json;
        window.Response.prototype.json = function () {
            return origJson.call(this).then(function (data) {
                if (data && typeof data === "object") pruneSafe(data);
                return data;
            });
        };
    }

    // ---- Fallback live ad-skipper ----
    // If pruning missed an ad (e.g. a server-side ad slot), watch for the
    // .ad-showing class, mute + fast-forward the ad, click any skip button,
    // and restore mute/playbackRate once the ad clears.
    var prevMuted = null;
    var prevRate = null;
    setInterval(function () {
        try {
            var player = document.querySelector(".html5-video-player");
            if (!player) return;
            var video = player.querySelector("video");
            if (player.classList.contains("ad-showing")) {
                if (video) {
                    if (prevMuted === null) prevMuted = video.muted;
                    video.muted = true;
                    if (isFinite(video.duration) && video.duration > 0) {
                        video.currentTime = video.duration;   // seek past the ad
                    } else if (prevRate === null) {
                        prevRate = video.playbackRate;        // live/unknown duration
                        video.playbackRate = 16;
                    }
                }
                var sel = [".ytp-skip-ad-button", ".ytp-ad-skip-button-modern", ".ytp-ad-skip-button"];
                for (var i = 0; i < sel.length; i++) {
                    var btn = player.querySelector(sel[i]);
                    if (btn) { try { btn.click(); } catch (e) {} }
                }
            } else {
                // Ad cleared: restore original mute / playback rate.
                if (video) {
                    if (prevMuted !== null) { video.muted = prevMuted; prevMuted = null; }
                    if (prevRate !== null) { video.playbackRate = prevRate; prevRate = null; }
                }
            }
        } catch (e) {}
    }, 400);
})();