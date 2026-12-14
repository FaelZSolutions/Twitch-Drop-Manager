# Twitch Drop Manager

A Chrome extension that shows all your open Twitch streams next to your Drop progress, lets you pick which stream to farm, and can switch between them automatically.

It does **not** talk to Twitch's private APIs or fake watch time. It reads the pages you already have open (your Drops inventory and the stream tabs) and controls which tab is playing and focused.

## Install

1. Open `chrome://extensions` (also works in Edge and Brave).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder (the one containing `manifest.json`).
4. Pin the extension from the puzzle-piece menu.

After updating the code, click the reload icon on the extension's card, then reload your Twitch tabs.

## Use

1. Open your streams, each in its own tab (`twitch.tv/channelname`).
2. Open `twitch.tv/drops/inventory` in another tab. This is where progress is read from.
3. Click the extension icon. Each stream shows its game, the matching campaign's drops and a progress bar.
4. Press **FARM THIS** on a stream. That tab is focused, and resumed if it was paused. Your other streams keep playing, and no tab's volume or mute setting is changed unless you tick **On farm: mute others for 5s, then all at 1%**. That option tries to move drop credit to the chosen stream (experimental); click once in each stream tab so it can be unmuted.
5. Use the slider or percent box under a stream to set its volume without switching to it. A muted tab you have never clicked in can't be unmuted from the popup (Chrome's autoplay rule).

### Linking streams to campaigns

The extension matches a campaign to a stream using the game category link on both pages. It also compares the stream's game name with the campaign text. If a stream shows "No matching campaign found" (for example "Path of Exile 2" vs a campaign called "PoE 2 …"), use the **Link a campaign…** dropdown on its card. The choice is remembered.

### Auto farm

Tick **Auto farm (shortest remaining first)**.

- Ranks streams with unfinished drops by the soonest-to-complete drop. Offline streams are skipped.
- Switches immediately when you turn it on, then stays on a stream until its drops are finished or it goes offline, then moves to the next. You get a notification each time it switches.
- Each automatic switch brings that tab to the front. Progress has been observed to count for the focused, playing tab, so this is deliberate.
- If you switch to another Twitch stream yourself, that stream becomes the farmed one.

### Auto claim

Tick **Auto claim finished drops** to have the extension click the "Claim" button on the inventory page for you. It is off by default, only acts on the inventory page, and shows a notification for each claim. Claiming works only while an inventory tab is open (auto farm opens one in the background if needed).

## How it stays up to date

While farming, the inventory tab is reloaded every 2 minutes (skipped if it is the tab you are looking at) so the numbers refresh. If farming is on and no inventory tab is open, one is opened in the background.

## Tips

- Watching Twitch on a second device with the same account can interfere with drop progress. Log out there, or use another account.
- With several streams playing, Twitch chooses which one earns drop progress.
- In `chrome://settings/performance`, add `twitch.tv` to **Always keep these sites active**. Memory Saver can otherwise discard your background streams.
- Your Twitch account must be linked to each game for its drops to count. The extension can't check this.
- Muted playback in a focused window has been reported to count as watching. That is observed behaviour, not something Twitch documents, so it could change.

## Languages

Drop names, campaigns and percentages are read as shown on the page. Time remaining is parsed from text like "1% din 3 ore" / "1% of 3 hours" / "1 % von 3 Stunden" using common hour and minute words in Latin-script languages. Other languages may show wrong or missing time estimates, which only affects the queue order and the "left" label.

## Troubleshooting

- **No Twitch tabs listed:** reload the Twitch tabs once. The extension also tries to re-inject itself into tabs that predate it.
- **No drops shown:** open `twitch.tv/drops/inventory`, wait a few seconds, reopen the popup. The footer shows how many drops were read and when.
- **Wrong or missing data, or auto claim not clicking:** open the popup on the inventory page and press **Copy debug dump**. It contains the scraped values, the structure around each campaign and the buttons on the page. Check it for anything you don't want to share (it includes drop and campaign names), then use it to adjust the selectors in `content/drops.js`.
- **Extension errors:** `chrome://extensions` → the extension's **Errors** / **service worker** link.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Permissions and script wiring |
| `background.js` | Tab list, farm/auto-farm logic, inventory refresh, notifications |
| `shared.js` | Campaign matching and queue ordering (used by popup and background) |
| `content/twitch.js` | Reads channel/game; keeps the farmed stream playing; sets volume on request |
| `content/drops.js` | Scrapes the inventory page; auto claim; debug dump |
| `popup/` | The popup UI |
| `icons/` | Icons (`icon.svg` is the source) |

## Limitations

- Twitch's page markup is undocumented and changes. Scraping selectors may need updating.
- No Chrome Web Store listing. Chrome may remind you on restart that a developer-mode extension is installed.
- This tool only automates actions you could do by hand (switching tabs, playing a stream, clicking Claim). Use it in line with Twitch's Terms of Service.
