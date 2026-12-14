const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../content/twitch.js"), "utf8");

// Loads the content script against a fake page; returns the video and a message sender.
function load(video, { interacted = true, button = null } = {}) {
  let listener;
  video.play ??= () => { video.paused = false; return Promise.resolve(); };
  vm.runInNewContext(source, {
    location: { pathname: "/somechannel" },
    document: { querySelector: (s) => (s === "video" ? video : button), addEventListener() {} },
    window: { addEventListener() {} },
    navigator: { userActivation: { hasBeenActive: interacted } },
    chrome: { runtime: { sendMessage() {}, onMessage: { addListener: (f) => { listener = f; } } } },
    setTimeout,
  });
  return (msg) => { let reply; listener(msg, null, (r) => { reply = r; }); return reply; };
}

test("farming resumes the stream without touching its audio", () => {
  const video = { paused: true, muted: true, volume: 0.01 };
  load(video)({ type: "setFarming", value: true });
  assert.deepStrictEqual([video.paused, video.muted, video.volume], [false, true, 0.01]);
});

test("streams that are not farmed are left alone", () => {
  const video = { paused: true, muted: false, volume: 0.4 };
  load(video)({ type: "setFarming", value: false });
  assert.deepStrictEqual([video.paused, video.muted, video.volume], [true, false, 0.4]);
});

test("setting a volume applies it and unmutes", () => {
  const video = { paused: false, muted: true, volume: 1 };
  assert.strictEqual(load(video)({ type: "setVolume", percent: 25 }).ok, true);
  assert.deepStrictEqual([video.muted, video.volume], [false, 0.25]);
});

test("does not unmute a page the user never interacted with", () => {
  const video = { paused: false, muted: true, volume: 1 };
  const reply = load(video, { interacted: false })({ type: "setVolume", percent: 25 });
  assert.strictEqual(reply.blocked, true);
  assert.strictEqual(video.muted, true);
});

test("a rejected play falls back to the player's button, never to muting", async () => {
  let clicks = 0;
  const video = { paused: true, muted: false, volume: 0.4, play: () => Promise.reject(new Error("autoplay")) };
  const button = { getAttribute: () => "paused", click: () => { clicks++; } };
  load(video, { button })({ type: "setFarming", value: true });
  await new Promise(setImmediate);
  assert.deepStrictEqual([clicks, video.muted, video.volume], [1, false, 0.4]);
});

test("volume 0 leaves a muted stream muted and is not reported as blocked", () => {
  const video = { paused: false, muted: true, volume: 1 };
  const reply = load(video, { interacted: false })({ type: "setVolume", percent: 0 });
  assert.deepStrictEqual([reply.ok, video.muted, video.volume], [true, true, 0]);
});
