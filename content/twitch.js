// Runs on every twitch.tv page. Reports channel/game/playback state and
// keeps the farmed stream playing. Audio changes only when the user asks for them
// (popup volume, or the opt-in "mute other streams").
(() => {
  const RESERVED = new Set(["directory", "drops", "settings", "videos", "downloads", "turbo",
    "subscriptions", "wallet", "friends", "inventory", "search", "u", "p", "popout", "moderator"]);

  function channelFromUrl() {
    const seg = location.pathname.split("/").filter(Boolean)[0];
    return seg && !RESERVED.has(seg.toLowerCase()) ? seg : null;
  }

  function getInfo() {
    const channel = channelFromUrl();
    if (!channel) return { isStream: false };
    const video = document.querySelector("video");
    const gameEl = document.querySelector('[data-a-target="stream-game-link"]');
    // Same /directory/category/<slug> link the inventory page uses, so drops match by slug.
    const slug = (gameEl && gameEl.getAttribute("href") || "").match(/\/directory\/(?:category|game)\/([^/?#]+)/);
    const live = !!document.querySelector(".tw-channel-status-text-indicator, [data-a-target='animated-channel-viewers-count']");
    return {
      isStream: true,
      channel,
      game: gameEl ? gameEl.textContent.trim() : null,
      gameSlug: slug ? decodeURIComponent(slug[1]) : null,
      live,
      paused: video ? video.paused : null,
      muted: video ? video.muted : null,
      volume: video ? Math.round(video.volume * 100) : null,
    };
  }

  let farming = false;

  // Never pauses. Only the farmed stream is resumed.
  function keepPlaying() {
    const video = document.querySelector("video");
    if (!farming || !video || !video.paused) return;
    video.play().catch(() => {
      const btn = document.querySelector('[data-a-target="player-play-pause-button"]');
      if (btn && btn.getAttribute("data-a-player-state") === "paused") btn.click();
    });
  }

  const canUnmute = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  let mutedByUs = false;

  // Through Twitch's own button, so the player itself counts as muted.
  function toggleMute(video) {
    const btn = document.querySelector('[data-a-target="player-mute-unmute-button"]');
    if (btn) btn.click();
    else video.muted = !video.muted;
  }

  function setFarming(value, muteOthers) {
    farming = value;
    const video = document.querySelector("video");
    if (video && muteOthers && !value) {
      if (!video.muted) { toggleMute(video); mutedByUs = true; }
    } else if (video && mutedByUs && canUnmute()) {
      if (video.muted) toggleMute(video);
      mutedByUs = false;
    }
    keepPlaying();
  }

  // Volume chosen in the popup. Chrome pauses a video that is unmuted before the
  // user has interacted with its page, so report that instead of unmuting.
  function setVolume(percent) {
    const video = document.querySelector("video");
    if (!video) return { ok: false };
    const p = Math.min(100, Math.max(0, percent));
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      if (p > 0 && video.muted) return { ok: false, blocked: true };
      // Twitch mutes at 0, which could not be undone here: lower the video only.
      if (p === 0) { video.volume = 0; return { ok: true }; }
    }
    // Twitch's player owns the volume and re-applies its own on any state change,
    // so drive its React slider (0-1); it then sets volume and mute itself.
    const slider = document.querySelector('input[data-a-target="player-volume-slider"]');
    if (slider) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, String(p / 100));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      return { ok: true };
    }
    video.volume = p / 100;
    if (p > 0) video.muted = false;
    return { ok: true };
  }

  // Re-check only when focus/visibility changes (no polling).
  const reapply = () => setTimeout(keepPlaying, 300);
  document.addEventListener("visibilitychange", reapply);
  window.addEventListener("focus", reapply);
  window.addEventListener("blur", reapply);

  // After a reload/navigation, ask whether this tab is the one being farmed.
  chrome.runtime.sendMessage({ type: "whoami" }, (r) => {
    if (!chrome.runtime.lastError && r) setFarming(r.farming, r.muteOthers);
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "getInfo") sendResponse(getInfo());
    else if (msg.type === "setFarming") setFarming(msg.value, msg.muteOthers);
    else if (msg.type === "setVolume") sendResponse(setVolume(msg.percent));
    else if (msg.type === "reapply") keepPlaying();
  });
})();
