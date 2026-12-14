// Runs on twitch.tv/drops/inventory. Scrapes in-progress drops.
// Structure observed (class names are hashed and unstable, so we use structure):
//   campaign block > ... > card > [name text][wrapper: "1% din 3 ore" + role=progressbar]
// Locale-independent: the wrapper text is "<pct>% <word> <N> <unit>" in any language.
(() => {
  const txt = (el) => (el && el.textContent ? el.textContent.replace(/\s+/g, " ").trim() : "");

  function parseTotal(text) {
    // "1% din 3 ore", "6% of 15 minutes", "50 % von 2 Stunden"
    const m = text.match(/(\d+(?:[.,]\d+)?)\s*([^\d\s]+)/g);
    const t = text.match(/%\s*\S+\s+(\d+(?:[.,]\d+)?)\s*([^\d\s,.]+)/);
    if (!t) return null;
    const n = parseFloat(t[1].replace(",", "."));
    const unit = t[2].toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const isHours = /^(h|o(re|ra)?$|hr|hour|st(und)?|heure|hora)/.test(unit);
    return Math.round(isHours ? n * 60 : n);
  }

  // Campaign block: climb from the card until the parent is the page-level container.
  function campaignOf(card) {
    let el = card, up = 0;
    while (el.parentElement && up < 8) {
      const cls = el.parentElement.className || "";
      if (/inventory-max-width|inventory-page/.test(cls)) return el;
      el = el.parentElement; up++;
    }
    let fallback = card;
    for (let i = 0; i < 3 && fallback.parentElement; i++) fallback = fallback.parentElement;
    return fallback;
  }

  function firstText(el) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const s = n.textContent.replace(/\s+/g, " ").trim();
      if (s) return s;
    }
    return "";
  }

  function scrape() {
    const out = [];
    document.querySelectorAll('[role="progressbar"]').forEach((bar) => {
      const percent = Math.round(parseFloat(bar.getAttribute("aria-valuenow")));
      if (Number.isNaN(percent)) return;
      const wrapper = bar.parentElement;
      let card = wrapper.parentElement;
      let name = txt(card).replace(txt(wrapper), "").trim();
      if (!name && card.parentElement) { card = card.parentElement; name = txt(card).replace(txt(wrapper), "").trim(); }
      // A finished, unlinked drop puts a "Connect" button inside its card.
      for (const el of card.querySelectorAll("a, button")) name = name.replace(txt(el), "").trim();
      const camp = campaignOf(card);
      const total = parseTotal(txt(wrapper));
      const hints = [...camp.querySelectorAll("img[alt]")].map((i) => i.alt.trim()).filter(Boolean);
      // The link text is a localized label ("canal live participant"); its href names the game:
      // /directory/category/<slug> or the older /directory/game/<name>.
      const catLink = camp.querySelector("a[href*='/directory/category/'], a[href*='/directory/game/']");
      const slug = catLink && catLink.getAttribute("href").match(/\/directory\/(?:category|game)\/([^/?#]+)/);
      out.push({
        campaign: firstText(camp),
        campaignText: txt(camp).slice(0, 600),
        hints: [...new Set(hints)],
        gameSlug: slug ? decodeURIComponent(slug[1]) : null,
        dropName: name || "Drop",
        percent,
        totalMin: total,
        remainingMin: total != null ? Math.round(total * (1 - percent / 100)) : null,
      });
    });
    return out;
  }

  function describe(el) {
    const attrs = [...el.attributes].filter((a) => /^(role|class|href|alt|aria-.*)$/.test(a.name))
      .map((a) => `${a.name}="${a.value.slice(0, 60)}"`).join(" ");
    return `<${el.tagName.toLowerCase()} ${attrs}>`;
  }
  // Dump campaign blocks: every img alt and link, so game names can be located.
  function dump() {
    const lines = [];
    const seen = new Set();
    document.querySelectorAll('[role="progressbar"]').forEach((bar) => {
      const camp = campaignOf(bar.parentElement.parentElement);
      if (seen.has(camp)) return;
      seen.add(camp);
      lines.push("--- campaign: " + firstText(camp));
      camp.querySelectorAll("img, a").forEach((e) => lines.push("   " + describe(e) + " " + txt(e).slice(0, 60)));
      lines.push("   TEXT: " + txt(camp).slice(0, 400));
    });
    lines.push("--- buttons on page (for auto-claim tuning) ---");
    document.querySelectorAll(".inventory-page button, button").forEach((b) =>
      lines.push("   " + describe(b) + " " + txt(b).slice(0, 40) + " data-test-selector=" + (b.getAttribute("data-test-selector") || "")));
    return lines.join("\n");
  }

  // --- Auto claim (opt-in via popup). Matches claim buttons conservatively:
  // inside the inventory page only, real <button>s, short label, and never an
  // already-claimed label. Selector/label match is best-effort across languages. ---
  const CLAIM = /claim|revendic|einl[oö]s|abholen|reclam|réclam|riscatt|получ|领取|受け取/i;
  const CLAIMED = /claimed|revendicat|eingel[oö]st|abgeholt|reclamad|réclamé|riscattat|получен|已领取|受け取り済/i;
  const clicked = new WeakSet();

  function claimButtons() {
    const root = document.querySelector(".inventory-page") || document;
    return [...root.querySelectorAll("button")].filter((b) => {
      if (clicked.has(b) || b.disabled || b.getAttribute("aria-disabled") === "true") return false;
      const label = txt(b);
      const sel = (b.getAttribute("data-test-selector") || "") + " " + (b.getAttribute("data-a-target") || "");
      if (label.length > 30 || CLAIMED.test(label) || /claimed/i.test(sel)) return false;
      return CLAIM.test(label) || /claim/i.test(sel);
    });
  }

  async function autoClaim() {
    const { autoClaim: on } = await chrome.storage.local.get("autoClaim");
    if (!on) return;
    for (const b of claimButtons()) {
      clicked.add(b);
      const name = txt(b.closest("div")?.parentElement) || "";
      b.click();
      chrome.runtime.sendMessage({ type: "claimed", text: name.slice(0, 80) });
      await new Promise((r) => setTimeout(r, 1500)); // be gentle, one at a time
    }
  }

  const onInventory = () => location.pathname.startsWith("/drops/inventory");
  function publish() {
    if (!onInventory()) return;
    const drops = scrape();
    console.debug("[TDM] debug scraped drops:", drops);
    chrome.storage.local.set({ drops, dropsUpdated: Date.now(), debugDump: dump() });
    autoClaim();
  }

  let t;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(publish, 1500); })
    .observe(document.body, { childList: true, subtree: true });
  publish();
  let last = location.href;
  setInterval(() => { if (location.href !== last) { last = location.href; setTimeout(publish, 2000); } }, 1000);
})();
