const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

// Loads the service worker against fake stream tabs 1 and 2; records what it does to them.
function load(store = {}) {
  const sent = [], focused = [], on = {}, timers = [];
  const event = (name) => ({ addListener: (f) => { on[name] = f; } });
  const context = vm.createContext({
    importScripts: (f) => vm.runInContext(read(f), context),
    setTimeout: (f) => timers.push(f),
    clearTimeout() {},
    chrome: {
      tabs: {
        query: async (q) => (q.active
          ? [{ id: 2, url: "https://www.twitch.tv/b" }]
          : [{ id: 1, windowId: 10 }, { id: 2, windowId: 10 }]),
        sendMessage: async (id, msg) => {
          if (msg.type === "getInfo") return { isStream: true, channel: `ch${id}`, paused: false, muted: id === 2, volume: 50 };
          sent.push([id, msg.type, msg.value ?? msg.percent]);
        },
        update: async (id) => { focused.push(id); },
        get: async (id) => ({ active: id === 1 }),
        onActivated: event("activated"),
        onRemoved: event("removed"),
      },
      windows: { update: async () => {}, get: async () => ({ focused: true }), onFocusChanged: event("window") },
      storage: {
        local: { get: async () => ({ ...store }), set: async (v) => { Object.assign(store, v); } },
        onChanged: event("storage"),
      },
      runtime: { onMessage: event("message"), onInstalled: event("installed"), onStartup: event("startup") },
      alarms: { get() {}, onAlarm: event("alarm") },
    },
  });
  vm.runInContext(read("background.js"), context);
  const send = (msg, sender = {}) => new Promise((resolve) => on.message(msg, sender, resolve));
  return { send, on, sent, focused, store, timers, run: (code) => vm.runInContext(code, context) };
}

test("FARM THIS only tells each stream whether it is farmed, and focuses the chosen one", async () => {
  const bg = load();
  await bg.send({ type: "farm", tabId: 1 });
  assert.deepStrictEqual(bg.sent, [[1, "setFarming", true], [2, "setFarming", false]]);
  assert.deepStrictEqual(bg.focused, [1]);
  assert.strictEqual(bg.store.farmingTabId, 1);
});

test("switching to another stream yourself farms it without moving focus", async () => {
  const bg = load({ farmingTabId: 1 });
  await bg.on.activated();
  assert.deepStrictEqual(bg.sent, [[1, "setFarming", false], [2, "setFarming", true]]);
  assert.deepStrictEqual(bg.focused, []);
  assert.strictEqual(bg.store.farmingTabId, 2);
});

test("whoami answers false, not farmed, before farming has started", async () => {
  const reply = await load().send({ type: "whoami" }, { tab: { id: 1 } });
  assert.strictEqual(reply.farming, false);
});

test("progress log records each drop's change and what every stream was doing", async () => {
  const bg = load({ farmingTabId: 1, drops: [{ campaign: "C", dropName: "D", percent: 8 }] });
  await bg.run("logProgress()");
  bg.store.drops = [{ campaign: "C", dropName: "D", percent: 9 }];
  await bg.run("logProgress()");
  await bg.run("logProgress()"); // unchanged within a minute: not repeated
  assert.strictEqual(bg.store.progressLog.length, 2);
  assert.match(bg.store.progressLog[1], /C \/ D 9% \(\+1\) \| ch1 .*playing vol 50 FOCUSED FARMING; ch2 .*playing muted background/);
});

test("handover lets every stream be heard before focus moves, mutes the others, then brings all back at 1% and resumes", async () => {
  const bg = load({ handover: true });
  bg.run("chrome.tabs").update = async (id) => { bg.sent.push([id, "focus"]); };
  await bg.send({ type: "farm", tabId: 1 });
  assert.deepStrictEqual(bg.sent.slice(2),
    [[1, "setVolume", 1], [2, "setVolume", 1], [1, "focus"], [1, "setVolume", 1], [2, "setVolume", 0]]);
  bg.sent.length = 0;
  bg.timers.at(-1)();
  assert.deepStrictEqual(bg.sent.map(([id, type, v]) => [id, type, v]),
    [[1, "setVolume", 1], [1, "resume", undefined], [2, "setVolume", 1], [2, "resume", undefined]]);
});
