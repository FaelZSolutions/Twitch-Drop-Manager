const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../content/drops.js"), "utf8");

// One campaign on the inventory page, as Twitch renders it in Romanian: the
// category link's text is a localized label, only its href names the game.
function scrape(href, progress = "1% din 3 ore", button = "") {
  const node = (text, extra = {}) => ({ textContent: text, className: "", querySelectorAll: () => [], ...extra });
  const page = node("", { className: "inventory-max-width" });
  const link = node("canal live participant", { getAttribute: () => href });
  const camp = node(`Campanie canal live participant Drop 1 ${progress}`, {
    parentElement: page, querySelector: (s) => (s.includes("/directory/") ? link : null),
  });
  const card = node(`${button}Drop 1 ${progress}`, { parentElement: camp, querySelectorAll: () => (button ? [node(button)] : []) });
  const wrapper = node(progress, { parentElement: card });
  const bar = node("", { parentElement: wrapper, getAttribute: () => "1" });
  let saved;
  vm.runInNewContext(source, {
    location: { pathname: "/drops/inventory", href: "" },
    document: {
      body: {},
      querySelectorAll: (s) => (s.includes("progressbar") ? [bar] : []),
      querySelector: () => null,
      createTreeWalker: () => ({ nextNode: () => ({ textContent: "Campanie" }) }),
    },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} },
    console: { debug() {} },
    setInterval() {},
    chrome: { storage: { local: { set: (v) => { saved = v; }, get: async () => ({}) } } },
  });
  return saved.drops[0];
}

test("the game comes from the category link's slug, not its localized text", () => {
  assert.strictEqual(scrape("/directory/category/path-of-exile-2?filter=drops").gameSlug, "path-of-exile-2");
});

test("the Romanian singular hour is read as hours, not minutes", () => {
  assert.strictEqual(scrape("/directory/category/overwatch-2", "21% din 1 oră").totalMin, 60);
});

test("a button inside the card is not part of the drop name", () => {
  assert.strictEqual(scrape("/directory/category/overwatch-2", "100% din 1 oră", "Conectare").dropName, "Drop 1");
});
