const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../popup/popup.js"), "utf8");

// Loads the popup with a fake DOM; returns one stream's volume row and what was sent.
function load(reply = async () => ({ ok: true })) {
  const sent = [], runtime = [], handlers = {};
  const element = () => ({ addEventListener() {} });
  const list = { addEventListener: (type, f) => { handlers[type] = f; } };
  vm.runInNewContext(source, {
    document: { getElementById: (id) => (id === "list" ? list : element()) },
    queueOf: () => [],
    chrome: {
      runtime: { sendMessage: async (m) => { runtime.push(m.type); return { tabs: [] }; } },
      tabs: { sendMessage: (id, m) => { sent.push([id, m.type, m.percent]); return reply(); } },
    },
  });
  const small = { textContent: "" }, icon = { textContent: "🔇" };
  const row = {
    querySelectorAll: () => [range, number],
    querySelector: (s) => (s === "small" ? small : icon),
  };
  const range = { dataset: { vol: "7" }, value: "50", parentElement: row };
  const number = { dataset: { vol: "7" }, value: "50", parentElement: row };
  const type = (input, value) => { input.value = value; return handlers.input({ target: input }); };
  return { type, range, number, small, icon, sent, runtime };
}

test("typing a percent sends it to that tab only, clamped, without any focus request", async () => {
  const popup = load();
  await popup.type(popup.number, "150");
  assert.deepStrictEqual(popup.sent, [[7, "setVolume", 100]]);
  assert.strictEqual(popup.range.value, 100);
  assert.strictEqual(popup.icon.textContent, "🔊");
  assert.deepStrictEqual(popup.runtime, ["list"]); // only the initial render: no farm, no re-render
});

test("a blocked unmute shows a hint until a later change succeeds", async () => {
  let res = { ok: false, blocked: true };
  const popup = load(async () => res);
  await popup.type(popup.range, "30");
  assert.match(popup.small.textContent, /Click in that tab/);
  assert.strictEqual(popup.icon.textContent, "🔇");
  res = { ok: true };
  await popup.type(popup.range, "31");
  assert.strictEqual(popup.small.textContent, "");
});

test("an emptied percent box sends nothing, and a closed tab is ignored", async () => {
  const popup = load(async () => { throw new Error("no tab"); });
  await popup.type(popup.number, "");
  assert.deepStrictEqual(popup.sent, []);
  await popup.type(popup.number, "20");
  assert.strictEqual(popup.icon.textContent, "🔇");
});
