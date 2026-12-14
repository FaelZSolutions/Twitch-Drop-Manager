// Service worker: lists Twitch stream tabs and applies "farm this" selection.
importScripts("shared.js");

async function twitchTabs() {
  const tabs = await chrome.tabs.query({ url: "https://www.twitch.tv/*" });
  const out = [];
  for (const tab of tabs) {
    let info = null;
    try { info = await chrome.tabs.sendMessage(tab.id, { type: "getInfo" }); }
    catch {
      // Tab predates the extension (or its reload): inject the page script, then retry.
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content/twitch.js"] });
        info = await chrome.tabs.sendMessage(tab.id, { type: "getInfo" });
      } catch { /* discarded/loading tab */ }
    }
    if (info && info.isStream) out.push({ tabId: tab.id, windowId: tab.windowId, ...info });
  }
  return out;
}

async function farm(tabId, { focus = true } = {}) {
  const tabs = await twitchTabs();
  for (const t of tabs) {
    await chrome.tabs.sendMessage(t.tabId, { type: "setFarming", value: t.tabId === tabId }).catch(() => {});
  }
  // Saved before focusing, so the focus listener sees this tab as already farmed.
  await chrome.storage.local.set({ farmingTabId: tabId });
  const target = tabs.find((t) => t.tabId === tabId);
  const { handover } = await chrome.storage.local.get("handover");
  // Chrome pauses a hidden video that has never played audibly and won't let it play
  // again until its tab is shown, so let the visible stream be heard before focus moves.
  if (handover && target) {
    await Promise.all(tabs.map((t) => chrome.tabs.sendMessage(t.tabId, { type: "setVolume", percent: 1 }).catch(() => {})));
  }
  if (target && focus) {
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(target.windowId, { focused: true });
  }
  if (handover && target) startHandover(tabs, tabId);
}

// Opt-in: mute every other stream so Twitch moves drop credit to the chosen one,
// then bring them all back at 1% so they still count as watched.
const HANDOVER_MS = 5000; // try longer if the credit does not move
let handoverTimer;
function startHandover(tabs, tabId) {
  const send = (t, msg) => chrome.tabs.sendMessage(t.tabId, msg).catch(() => {});
  clearTimeout(handoverTimer);
  for (const t of tabs) send(t, { type: "setVolume", percent: t.tabId === tabId ? 1 : 0 });
  handoverTimer = setTimeout(() => {
    for (const t of tabs) {
      send(t, { type: "setVolume", percent: 1 });
      send(t, { type: "resume" }); // a muted background player may have paused itself
    }
  }, HANDOVER_MS);
}

// Notify when the farmed stream's drop reaches 100%, and suggest next.
chrome.storage.onChanged.addListener(async (changes) => {
  if (changes.drops || changes.map) autoTick();
  if (changes.dropsUpdated) logProgress();
  if (!changes.drops) return;
  const { farmingTabId, map } = await chrome.storage.local.get(["farmingTabId", "map"]);
  if (farmingTabId == null) return;
  const tabs = await twitchTabs();
  const cur = tabs.find((t) => t.tabId === farmingTabId);
  if (!cur) return;
  const old = changes.drops.oldValue || [];
  const done = matchDrops(cur, changes.drops.newValue || [], map || {}).some(
    (d) => d.percent >= 100 && !old.some((o) => o.dropName === d.dropName && o.campaign === d.campaign && o.percent >= 100));
  if (done) {
    chrome.notifications.create({
      type: "basic", iconUrl: "icons/icon128.png",
      title: "Drop completed", message: `${cur.game}: a drop finished. Open the popup to pick the next stream.`,
    });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "whoami") {
    chrome.storage.local.get("farmingTabId").then(({ farmingTabId }) =>
      sendResponse({ farming: farmingTabId === sender.tab?.id }));
    return true;
  }
  if (msg.type === "list") {
    Promise.all([twitchTabs(), chrome.storage.local.get(["drops", "dropsUpdated", "farmingTabId", "map", "auto", "autoClaim", "handover"])])
      .then(([tabs, st]) => sendResponse({ tabs, ...st }));
    return true;
  }
  if (msg.type === "claimed") {
    chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "Drop claimed", message: msg.text || "A drop was claimed automatically." });
    return;
  }
  if (msg.type === "setHandover") {
    chrome.storage.local.set({ handover: !!msg.value }).then(async () => {
      const { farmingTabId } = await chrome.storage.local.get("farmingTabId");
      if (farmingTabId != null) await farm(farmingTabId, { focus: false });
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.type === "setAuto") {
    chrome.storage.local.set({ auto: !!msg.value }).then(() => autoTick(true).then(() => sendResponse({ ok: true })));
    return true;
  }
  if (msg.type === "farm") { farm(msg.tabId).then(() => sendResponse({ ok: true })); return true; }
});

// --- Auto-refresh the inventory page so progress stays current ---
const INVENTORY_URL = "https://www.twitch.tv/drops/inventory";
const REFRESH_MIN = 2;

function ensureAlarm() {
  chrome.alarms.get("refresh", (a) => { if (!a) chrome.alarms.create("refresh", { periodInMinutes: REFRESH_MIN }); });
}
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
ensureAlarm();

async function refreshInventory() {
  const { farmingTabId } = await chrome.storage.local.get("farmingTabId");
  const invTabs = await chrome.tabs.query({ url: INVENTORY_URL + "*" });
  if (invTabs.length) {
    // Don't yank the page out from under someone who is reading it.
    for (const t of invTabs) if (!t.active) chrome.tabs.reload(t.id);
  } else if (farmingTabId != null) {
    // Only while farming: open a background inventory tab to read progress from.
    chrome.tabs.create({ url: INVENTORY_URL, active: false });
  }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "refresh") { refreshInventory(); autoTick(); } });

// When you switch to a Twitch stream tab yourself, that tab becomes the farmed one.
// Otherwise (non-Twitch tab), just re-apply the current state.
let syncing = false;
async function onFocusChange() {
  if (syncing) return;
  syncing = true;
  try {
    const { farmingTabId } = await chrome.storage.local.get("farmingTabId");
    if (farmingTabId == null) return; // farming not started
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (active && active.url && active.url.startsWith("https://www.twitch.tv/") && active.id !== farmingTabId) {
      const tabs = await twitchTabs();
      if (tabs.some((t) => t.tabId === active.id)) { await farm(active.id, { focus: false }); return; }
    }
    for (const t of await twitchTabs()) chrome.tabs.sendMessage(t.tabId, { type: "reapply" }).catch(() => {});
  } finally { syncing = false; }
}
chrome.tabs.onActivated.addListener(onFocusChange);
chrome.windows.onFocusChanged.addListener(onFocusChange);

// --- Auto farm: stay on the current stream while it has unfinished drops,
// otherwise move to the soonest-to-complete stream. ---
let ticking = false;
async function autoTick(force = false) {
  if (ticking) return;
  ticking = true;
  try {
    const { auto, farmingTabId, drops = [], map = {} } = await chrome.storage.local.get(["auto", "farmingTabId", "drops", "map"]);
    if (!auto) return;
    const q = queueOf(await twitchTabs(), drops, map);
    if (!q.length) return;
    // Sticky unless forced (forced = user just turned auto farm on: re-pick the best stream).
    if (!force && q.some((r) => r.tab.tabId === farmingTabId)) return;
    const next = q[0];
    const switched = next.tab.tabId !== farmingTabId;
    await farm(next.tab.tabId, { focus: true }); // progress only counts for the focused, playing tab
    if (switched) chrome.notifications.create({
      type: "basic", iconUrl: "icons/icon128.png", title: "Auto farm: switched stream",
      message: `Now farming ${next.tab.channel} (${next.tab.game || "?"}) - ${next.drops[0].dropName}, ~${next.next} min left.`,
    });
  } finally { ticking = false; }
}
chrome.tabs.onRemoved.addListener(() => setTimeout(autoTick, 500));

// --- Progress log for the debug dump: which drops moved, and what every stream
// was doing at the time. One line per inventory read with a change, or per minute. ---
const LOG_LINES = 300;

async function logProgress() {
  const { drops = [], progressLog = [], lastLog = {}, farmingTabId } =
    await chrome.storage.local.get(["drops", "progressLog", "lastLog", "farmingTabId"]);
  if (!drops.length) return; // page still rendering
  const percents = Object.fromEntries(drops.map((d) => [`${d.campaign} / ${d.dropName}`, d.percent]));
  const now = Date.now();
  const unchanged = JSON.stringify(percents) === JSON.stringify(lastLog.percents);
  if (unchanged && now - lastLog.time < 60000) return;

  const progress = Object.entries(percents).map(([name, p]) => {
    const before = lastLog.percents?.[name];
    return `${name} ${p}%${before == null ? "" : ` (${p >= before ? "+" : ""}${p - before})`}`;
  });
  const streams = [];
  for (const t of await twitchTabs()) {
    const tab = await chrome.tabs.get(t.tabId);
    const win = await chrome.windows.get(t.windowId);
    streams.push([
      `${t.channel} [${t.gameSlug || t.game}]`,
      t.paused ? "paused" : "playing",
      t.muted ? "muted" : `vol ${t.volume}`,
      tab.active && win.focused ? "FOCUSED" : tab.active ? "visible" : "background",
      t.tabId === farmingTabId ? "FARMING" : "",
    ].join(" ").trim());
  }
  const line = `${new Date(now).toLocaleTimeString()} | ${progress.join("; ")} | ${streams.join("; ")}`;
  await chrome.storage.local.set({
    progressLog: [...progressLog, line].slice(-LOG_LINES),
    lastLog: { percents, time: now },
  });
}
