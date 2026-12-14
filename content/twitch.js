// Runs on every twitch.tv page. Reports channel/game/playback state and
// keeps the farmed stream playing. Audio changes only when the user asks for them.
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
    const live = !!document.querySelector(".tw-channel-status-text-indicator, [data-a-target='animated-channel-viewers-count']");
    return {
      isStream: true,
      channel,
      game: gameEl ? gameEl.textContent.trim() : null,
      live,
      paused: video ? video.paused : null,
      muted: video ? video.muted : null,
      volume: video ? Math.round(video.volume * 100) : null,
    };
  }

  let farming = false;

  // Only the farmed stream is touched, and only to resume it. Never mutes or pauses.
  function keepPlaying() {
    const video = document.querySelector("video");
    if (!farming || !video || !video.paused) return;
    video.play().catch(() => {
      const btn = document.querySelector('[data-a-target="player-play-pause-button"]');
      if (btn && btn.getAttribute("data-a-player-state") === "paused") btn.click();
    });
  }

  function setFarming(value) {
    farming = value;
    keepPlaying();
  }

  // Volume chosen in the popup. Chrome pauses a video that is unmuted before the
  // user has interacted with its page, so report that instead of unmuting.
  function setVolume(percent) {
    const video = document.querySelector("video");
    if (!video) return { ok: false };
    video.volume = Math.min(100, Math.max(0, percent)) / 100;
    if (percent > 0 && video.muted) {
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return { ok: false, blocked: true };
      video.muted = false;
    }
    return { ok: true };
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
    else if (msg.type === "setVolume") sendResponse(setVolume(msg.percent));
    else if (msg.type === "reapply") keepPlaying();
  });
})();
