const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (m) => (m == null ? "" : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m}m left`);

async function render() {
  const { tabs, drops = [], dropsUpdated, farmingTabId, map = {}, auto, autoClaim } = await chrome.runtime.sendMessage({ type: "list" });
  document.getElementById("auto").checked = !!auto;
  document.getElementById("autoclaim").checked = !!autoClaim;
  const order = queueOf(tabs, drops, map).map((r) => r.tab.tabId);
  const campaigns = [...new Set(drops.map((d) => d.campaign))];
  const list = document.getElementById("list");
  if (!tabs.length) { list.innerHTML = '<div class="empty">No Twitch stream tabs open.</div>'; }
  else list.innerHTML = tabs.map((t) => {
    const ds = matchDrops(t, drops, map);
    const active = t.tabId === farmingTabId;
    const key = normName(t.game);
    const picker = `<select data-game="${esc(key)}"><option value="">${ds.length ? "Change campaign…" : "Link a campaign…"}</option>` +
      campaigns.map((c) => `<option ${map[key] === c ? "selected" : ""}>${esc(c)}</option>`).join("") + "</select>";
    return `<div class="card ${active ? "active" : ""}">
      <div class="title">${t.live ? "🟢" : "🔴"} ${esc(t.channel)}</div>
      <div class="sub">${esc(t.game || "Unknown game")}${order.includes(t.tabId) ? ` · queue #${order.indexOf(t.tabId) + 1}` : ""}</div>
      ${ds.map((d) => `<div>🎁 ${esc(d.dropName)} — ${d.percent}% <span class="sub">${fmt(d.remainingMin)}</span></div>
        <div class="bar"><div style="width:${d.percent}%"></div></div>`).join("") ||
        `<div class="sub">No matching campaign found</div>`}
      ${drops.length ? picker : ""}
      <button data-tab="${t.tabId}" ${active ? "disabled" : ""}>${active ? "● FARMING" : "FARM THIS"}</button>
    </div>`;
  }).join("");
  document.getElementById("foot").textContent = dropsUpdated
    ? `${drops.length} drops read from inventory, ${new Date(dropsUpdated).toLocaleTimeString()}`
    : "Open twitch.tv/drops/inventory in a tab to load Drop progress.";
}

document.getElementById("list").addEventListener("click", async (e) => {
  const id = e.target.dataset?.tab;
  if (!id) return;
  await chrome.runtime.sendMessage({ type: "farm", tabId: Number(id) });
  render();
});
document.getElementById("list").addEventListener("change", async (e) => {
  if (!e.target.dataset?.game) return;
  const { map = {} } = await chrome.storage.local.get("map");
  if (e.target.value) map[e.target.dataset.game] = e.target.value; else delete map[e.target.dataset.game];
  await chrome.storage.local.set({ map });
  render();
});
document.getElementById("dump").addEventListener("click", async (e) => {
  const { debugDump, drops } = await chrome.storage.local.get(["debugDump", "drops"]);
  await navigator.clipboard.writeText(`scraped:\n${JSON.stringify(drops, null, 1)}\n\n${debugDump || "no dump yet - open the inventory page"}`);
  e.target.textContent = "Copied!";
  setTimeout(() => (e.target.textContent = "Copy debug dump"), 1500);
});
render();

document.getElementById("auto").addEventListener("change", async (e) => {
  await chrome.runtime.sendMessage({ type: "setAuto", value: e.target.checked });
  render();
});

document.getElementById("autoclaim").addEventListener("change", (e) => chrome.storage.local.set({ autoClaim: e.target.checked }));
