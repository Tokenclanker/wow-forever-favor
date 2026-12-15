// Fork: map pins on the Writs page's daily route. Each hand-in gets a "Map pin" button that copies a /script line;
// pasted into chat it prints a clickable map-pin link (no addon needed):
//   /script DEFAULT_CHAT_FRAME:AddMessage("\124cffffff00\124Hworldmap:1443:2618:7636\124h[\124A:Waypoint-MapPin-ChatIcon:13:13:0:0\124a Sar'theris Striker (Desolace) Map Pin]\124h\124r");
// worldmap:<uiMapID>:<x × 100>:<y × 100>. The route gets a "Copy all map pins" button (one line per hand-in;
// the longest is about 210 characters, under chat's 255). Reads the route that writ-route.js draws, so the original route code is unchanged; if its markup
// changes, the buttons just don't appear.

// uiMapIDs of the hand-in zones. Classic zones and Mount Hyjal: the Craftman's Helper addon's map table
// (github.com/emsw0rth/craftmanshelper, CraftmansHelper/Zones.lua). Riverglades: guildorder.com's Forever map
// pages (riverglades-2548, built from game data build 69913; one source).
const MAP = {
  "Alterac Mountains": 1416, "Arathi Highlands": 1417, "Badlands": 1418, "Blasted Lands": 1419, "Tirisfal Glades": 1420,
  "Silverpine Forest": 1421, "Western Plaguelands": 1422, "Eastern Plaguelands": 1423, "Hillsbrad Foothills": 1424,
  "The Hinterlands": 1425, "Dun Morogh": 1426, "Searing Gorge": 1427, "Burning Steppes": 1428, "Elwynn Forest": 1429,
  "Deadwind Pass": 1430, "Duskwood": 1431, "Loch Modan": 1432, "Redridge Mountains": 1433, "Stranglethorn Vale": 1434,
  "Swamp of Sorrows": 1435, "Westfall": 1436, "Wetlands": 1437, "Stormwind City": 1453, "Ironforge": 1455, "Undercity": 1458,
  "Durotar": 1411, "Mulgore": 1412, "The Barrens": 1413, "Teldrassil": 1438, "Darkshore": 1439, "Ashenvale": 1440,
  "Thousand Needles": 1441, "Stonetalon Mountains": 1442, "Desolace": 1443, "Feralas": 1444, "Dustwallow Marsh": 1445,
  "Tanaris": 1446, "Azshara": 1447, "Felwood": 1448, "Un'Goro Crater": 1449, "Moonglade": 1450, "Silithus": 1451,
  "Winterspring": 1452, "Orgrimmar": 1454, "Thunder Bluff": 1456, "Darnassus": 1457, "Mount Hyjal": 2482, "Riverglades": 2548,
};

const route = document.getElementById("route");

const lua = t => t.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\|/g, "\\124"); // inside a Lua "string"
const wayOf = (zone, name, coords) => {
  const id = MAP[zone];
  const [x, y] = coords.split(",").map(v => Math.round(parseFloat(v) * 100));
  if (!id) return null; // a pin needs the zone's map; every hand-in zone has one today
  return `/script DEFAULT_CHAT_FRAME:AddMessage("\\124cffffff00\\124Hworldmap:${id}:${x}:${y}\\124h[\\124A:Waypoint-MapPin-ChatIcon:13:13:0:0\\124a ${lua(name)} (${lua(zone)}) Map Pin]\\124h\\124r");`;
};

async function copy(text, btn) {
  const label = btn.textContent;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* below */ }
  if (!ok) { // no clipboard (http, old browser): show the text selected, to copy by hand
    let box = btn.parentElement.querySelector("textarea.way-box");
    if (!box) { box = Object.assign(document.createElement("textarea"), { className: "way-box", readOnly: true, rows: 1, spellcheck: false }); btn.after(box); }
    box.value = text; box.rows = Math.min(8, text.split("\n").length); box.focus(); box.select();
    return;
  }
  btn.textContent = "Copied"; btn.classList.add("copied");
  setTimeout(() => { btn.textContent = label; btn.classList.remove("copied"); }, 1500);
}

function decorate() {
  if (!route) return;
  const all = [];
  for (const stop of route.querySelectorAll(".rt-stop")) {
    const zone = (stop.querySelector(".rt-head h3")?.textContent || "").replace(/^\s*\d+\.\s*/, "").trim();
    for (const who of stop.querySelectorAll(".rt-who")) {
      const name = who.querySelector("b")?.textContent.trim(), coords = who.querySelector(".muted")?.textContent.trim();
      if (!zone || !name || !/^\d+(\.\d+)?, \d+(\.\d+)?$/.test(coords || "")) continue;
      const line = wayOf(zone, name, coords);
      if (!line) continue;
      // "Copy all" leaves out hand-ins whose writs are all ticked done today
      const writs = who.closest(".rt-npc")?.querySelectorAll(".rt-writ") || [];
      if (!writs.length || [...writs].some(w => !w.classList.contains("done"))) all.push(line);
      if (who.querySelector(".rt-way")) continue;
      const b = Object.assign(document.createElement("button"), { type: "button", className: "chip rt-way", textContent: "Map pin" });
      b.title = "Copy a /script line: paste it into chat, then click the link it prints to pin the spot on your map";
      b.setAttribute("aria-label", `Copy a map pin for ${name}`);
      b.onclick = () => copy(line, b);
      who.querySelector(".muted").after(b);
    }
  }
  let bar = route.querySelector(".rt-ways");
  if (!all.length) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "export-btns rt-ways";
    bar.innerHTML = `<button type="button" class="chip">Copy all map pins</button>
      <span class="hint">One line per hand-in still to do, in route order. Paste a line into chat and press Enter: it prints a link, and clicking the link pins the spot on your map. Chat takes one line at a time.</span>`;
    const first = route.querySelector(".rt-stop");
    (first?.parentElement || route).before(bar);
  }
  const btn = bar.querySelector("button");
  btn.onclick = () => copy(all.join("\n"), btn);
}

if (route) {
  const obs = new MutationObserver(() => { obs.disconnect(); decorate(); obs.observe(route, { childList: true, subtree: true }); });
  decorate();
  obs.observe(route, { childList: true, subtree: true });
}
