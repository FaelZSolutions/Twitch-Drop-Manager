// Runs on every twitch.tv page. Reports channel/game/playback state and
// obeys play/pause/mute commands from the background worker.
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
    };
  }

  // Desired state, enforced continuously: Twitch/Chrome may pause background
  // players, or autoplay rules may reject an unmuted play().
  let want = null; // { play: bool, mute: bool } or null when we are not managing this tab

  function tryPlay(video) {
    video.play().catch(() => {
      // Autoplay blocked while unmuted: fall back to the player's own button,
      // then to muted playback (a muted playing stream still counts as watching).
      const btn = document.querySelector('[data-a-target="player-play-pause-button"]');
      if (video.paused && btn && btn.getAttribute("data-a-player-state") === "paused") btn.click();
      if (video.paused) { if (want) want.fellBack = true; video.muted = true; video.play().catch(() => {}); }
    });
  }

  // Chrome blocks unmuting (and pauses the video) until the user has interacted
  // with this page, so before that we play muted instead of trying to unmute.
  const canUnmute = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;

  function enforce() {
    if (!want) return;
    const video = document.querySelector("video");
    if (!video) return;
    let mute = want.mute || !!want.fellBack;
    if (!mute && video.muted && !canUnmute()) { want.fellBack = true; mute = true; }
    if (video.muted !== mute) {
      video.muted = mute;
      // Unmute rejected by autoplay policy: the browser pauses the element. Undo.
      if (!mute && video.paused && want.play) { want.fellBack = true; video.muted = true; }
    }
    if (want.play && video.paused) tryPlay(video);
    if (!want.play && !video.paused) video.pause();
  }

  // First real interaction in this tab lifts the muted fallback.
  const onInteract = () => { if (want && want.fellBack && !want.mute) { want.fellBack = false; enforce(); } };
  ["pointerdown", "keydown"].forEach((ev) => window.addEventListener(ev, onInteract, true));

  function setPlayback({ play, mute }) {
    want = { play: !!play, mute: !!mute };
    enforce();
    return !!document.querySelector("video");
  }

  // Re-apply only when focus/visibility changes (no polling).
  const reapply = () => setTimeout(enforce, 300);
  document.addEventListener("visibilitychange", reapply);
  window.addEventListener("focus", reapply);
  window.addEventListener("blur", reapply);

  // After a reload/navigation, ask whether this tab is the one being farmed.
  chrome.runtime.sendMessage({ type: "whoami" }, (r) => {
    if (!chrome.runtime.lastError && r && r.farming != null) setPlayback({ play: r.farming, mute: !r.farming });
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "getInfo") sendResponse(getInfo());
    else if (msg.type === "setPlayback") sendResponse({ ok: setPlayback(msg) });
    else if (msg.type === "reapply") enforce();
  });
})();
