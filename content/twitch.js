// Runs on every twitch.tv page. Reports channel/game/playback state and
// keeps the farmed stream playing. Audio changes only when the user asks for them
// (popup volume, or the opt-in mute-and-restore handover).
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

  // Never pauses. Only the farmed stream is resumed automatically.
  function play() {
    const video = document.querySelector("video");
    if (!video || !video.paused) return;
    video.play().catch(() => {
      const btn = document.querySelector('[data-a-target="player-play-pause-button"]');
      if (btn && btn.getAttribute("data-a-player-state") === "paused") btn.click();
    });
  }

  function keepPlaying() {
    if (farming) play();
  }

  function setFarming(value) {
    farming = value;
    keepPlaying();
  }

  // Volume chosen in the popup or by the handover. Before the user has interacted with
  // the page, Chrome may still refuse an unmute (it allows it for sites with high media
  // engagement); Twitch then mutes again at once, so report blocked if it is still muted.
  function setVolume(percent) {
    const video = document.querySelector("video");
    if (!video) return { ok: false };
    const p = Math.min(100, Math.max(0, percent));
    const untouched = navigator.userActivation && !navigator.userActivation.hasBeenActive;
    // Twitch mutes at 0, which might not be undoable here: lower the video only.
    if (untouched && p === 0) { video.volume = 0; return { ok: true }; }
    const unmuting = p > 0 && video.muted;
    // Twitch's player owns the volume and re-applies its own on any state change,
    // so drive its React slider (0-1); it then sets volume and mute itself. It applies
    // the volume a moment later, so set the same value now so the video is audible at once.
    const slider = document.querySelector('input[data-a-target="player-volume-slider"]');
    if (slider) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, String(p / 100));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }
    video.volume = p / 100;
    if (p > 0) video.muted = false;
    if (!(untouched && unmuting)) return { ok: true };
    return new Promise((resolve) => setTimeout(() =>
      resolve(video.muted ? { ok: false, blocked: true } : { ok: true }), 300));
  }

  // Re-check only when focus/visibility changes (no polling).
  const reapply = () => setTimeout(keepPlaying, 300);
  document.addEventListener("visibilitychange", reapply);
  window.addEventListener("focus", reapply);
  window.addEventListener("blur", reapply);

  // After a reload/navigation, ask whether this tab is the one being farmed.
  chrome.runtime.sendMessage({ type: "whoami" }, (r) => {
    if (!chrome.runtime.lastError && r) setFarming(r.farming);
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "getInfo") sendResponse(getInfo());
    else if (msg.type === "setFarming") setFarming(msg.value);
    else if (msg.type === "resume") play();
    else if (msg.type === "setVolume") { Promise.resolve(setVolume(msg.percent)).then(sendResponse); return true; }
    else if (msg.type === "reapply") keepPlaying();
  });
})();
