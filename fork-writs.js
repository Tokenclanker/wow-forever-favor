// Fork: waypoints on the Writs page's daily route. Each hand-in gets a "/way" button that copies
//   /way #1443 26.18, 76.36 Sar'theris Striker (Desolace)
// (TomTom's format: #uiMapID, then x, y in the zone's 0-100 coordinates) and the route a "Copy all waypoints"
// button. Reads the route that writ-route.js draws, so the original route code is unchanged; if its markup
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

const wayOf = (zone, name, coords) => {
  const id = MAP[zone];
  return `/way ${id ? `#${id} ` : ""}${coords} ${name} (${zone})`;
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
      // "Copy all" leaves out hand-ins whose writs are all ticked done today
      const writs = who.closest(".rt-npc")?.querySelectorAll(".rt-writ") || [];
      if (!writs.length || [...writs].some(w => !w.classList.contains("done"))) all.push(line);
      if (who.querySelector(".rt-way")) continue;
      const b = Object.assign(document.createElement("button"), { type: "button", className: "chip rt-way", textContent: "/way" });
      b.title = `Copy: ${line}`;
      b.setAttribute("aria-label", `Copy waypoint for ${name}`);
      b.onclick = () => copy(line, b);
      who.querySelector(".muted").after(b);
    }
  }
  let bar = route.querySelector(".rt-ways");
  if (!all.length) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "export-btns rt-ways";
    bar.innerHTML = `<button type="button" class="chip">Copy all waypoints</button>
      <span class="hint">One <code>/way</code> line per hand-in still to do, in route order (TomTom's format). Paste them into chat one at a time, or into a macro.</span>`;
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
