const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { matchDrops } = vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, "../shared.js"), "utf8")}; ({ matchDrops })`);

const drop = (gameSlug) => ({ campaign: "Campanie", campaignText: "canal live participant", gameSlug });
const tab = (game, gameSlug) => ({ game, gameSlug });

test("drops match the stream whose category slug is the same, and no other", () => {
  const drops = [drop("world-of-tanks"), drop("path-of-exile-2")];
  assert.deepStrictEqual(matchDrops(tab("Path of Exile 2", "path-of-exile-2"), drops), [drops[1]]);
  assert.deepStrictEqual(matchDrops(tab("World of Tanks", "world-of-tanks"), drops), [drops[0]]);
});

test("a renamed category still matches by slug", () => {
  const drops = [drop("tom-clancys-rainbow-six-siege")];
  assert.strictEqual(matchDrops(tab("Rainbow Six Siege", "tom-clancys-rainbow-six-siege"), drops).length, 1);
});
