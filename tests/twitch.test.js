const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../content/twitch.js"), "utf8");

// Twitch's volume slider is React-controlled: only its native value setter plus an
// input event reaches the player. Records what the slider receives.
class HTMLInputElement {
  set value(v) { this.events.push(["value", v]); }
}
const twitchSlider = () => Object.assign(new HTMLInputElement(), {
  events: [], dispatchEvent(e) { this.events.push([e.type, e.bubbles]); },
});

// Loads the content script against a fake page; returns the video and a message sender.
function load(video, { interacted = true, button = null, slider = null, gameLink = null } = {}) {
  let listener;
  video.play ??= () => { video.paused = false; return Promise.resolve(); };
  const elements = { video, "player-volume-slider": slider, "stream-game-link": gameLink };
  const find = (s) => Object.entries(elements).find(([k]) => s.includes(k));
  vm.runInNewContext(source, {
    location: { pathname: "/somechannel" },
    document: { querySelector: (s) => (find(s) ? find(s)[1] : button), addEventListener() {} },
    HTMLInputElement,
    Event: class { constructor(type, init) { Object.assign(this, { type }, init); } },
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

test("volume goes through Twitch's own slider, which then sets the video's volume and mute", () => {
  const video = { paused: false, muted: true, volume: 1 };
  const slider = twitchSlider();
  assert.strictEqual(load(video, { slider })({ type: "setVolume", percent: 25 }).ok, true);
  assert.deepStrictEqual(slider.events, [["value", "0.25"], ["input", true]]);
  assert.deepStrictEqual([video.muted, video.volume], [true, 1]);
});

test("a blocked unmute leaves Twitch's slider alone", () => {
  const slider = twitchSlider();
  load({ paused: false, muted: true, volume: 1 }, { interacted: false, slider })({ type: "setVolume", percent: 25 });
  assert.deepStrictEqual(slider.events, []);
});

test("reports the game's category slug from the stream's game link", () => {
  const gameLink = { textContent: "Path of Exile 2", getAttribute: () => "/directory/category/path-of-exile-2" };
  const info = load({ paused: false, muted: false, volume: 1 }, { gameLink })({ type: "getInfo" });
  assert.deepStrictEqual([info.game, info.gameSlug], ["Path of Exile 2", "path-of-exile-2"]);
});

test("volume 0 on an untouched page does not go through Twitch, which would mute", () => {
  const video = { paused: false, muted: false, volume: 0.5 };
  const slider = { dispatchEvent: () => assert.fail("slider driven") };
  assert.strictEqual(load(video, { interacted: false, slider })({ type: "setVolume", percent: 0 }).ok, true);
  assert.deepStrictEqual([video.muted, video.volume], [false, 0]);
});

test("mute others mutes a non-farmed stream, keeps it playing, and undoes only its own mute", () => {
  const video = { paused: false, muted: false, volume: 0.4 };
  const send = load(video);
  send({ type: "setFarming", value: false, muteOthers: true });
  assert.deepStrictEqual([video.muted, video.paused], [true, false]);
  send({ type: "setFarming", value: false, muteOthers: false });
  assert.strictEqual(video.muted, false);
  video.muted = true; // muted by the user
  send({ type: "setFarming", value: true, muteOthers: false });
  assert.strictEqual(video.muted, true);
});
