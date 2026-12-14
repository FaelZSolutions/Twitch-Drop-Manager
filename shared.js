// Shared by popup and background. Match a stream tab to scraped drops.
const normName = (s) => (s || "").trim().toLowerCase();
const acronym = (s) => (s || "").split(/\s+/).map((w) => w[0]).join("").toLowerCase();

// map: { [normalized game]: campaign name } set manually from the popup.
function matchDrops(tab, drops, map = {}) {
  const g = normName(tab.game);
  if (!g) return [];
  const manual = map[g];
  return drops.filter((d) => {
    if (manual) return d.campaign === manual;
    // Slugs (e.g. "path-of-exile-2") from both pages' category links; older /directory/game/ links hold the name.
    if (d.gameSlug && (d.gameSlug === tab.gameSlug || normName(d.gameSlug) === g)) return true;
    if ((d.hints || []).some((h) => normName(h) === g)) return true;
    const hay = normName(d.campaign + " " + d.campaignText);
    return hay.includes(g) || (g.split(" ").length > 1 && hay.split(/\W+/).includes(acronym(tab.game)));
  });
}

// Farm order: tabs with unfinished matched drops, soonest-to-complete first.
// Live streams are preferred; if none look live, fall back to all candidates.
function queueOf(tabs, drops, map = {}) {
  const rows = tabs.map((tab) => {
    const ds = matchDrops(tab, drops, map).filter((d) => d.percent < 100);
    const rem = ds.map((d) => d.remainingMin).filter((x) => x != null);
    return { tab, drops: ds, next: rem.length ? Math.min(...rem) : 1e9 };
  }).filter((r) => r.drops.length);
  const live = rows.filter((r) => r.tab.live);
  return (live.length ? live : rows).sort((a, b) => a.next - b.next);
}
