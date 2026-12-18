// Fork: map pins on the Writs page's daily route. Each hand-in gets a "Map pin" button that copies a /script line;
// pasted into chat it prints a clickable map-pin link (no addon needed):
//   /script DEFAULT_CHAT_FRAME:AddMessage("\124cffffff00\124Hworldmap:1443:2618:7636\124h[\124A:Waypoint-MapPin-ChatIcon:13:13:0:0\124a Sar'theris Striker (Desolace) Map Pin]\124h\124r");
// worldmap:<uiMapID>:<x × 100>:<y × 100>. The route gets a "Copy all map pins" button (one line per hand-in;
// the longest is about 210 characters, under chat's 255). Reads the route that writ-route.js draws, so the original route code is unchanged; if its markup
// changes, the buttons just don't appear.

import { store, loadJson } from "./common.js";
import { WRITS, WRIT_REP, WRIT_REP_BASE } from "./data/writs.js";
import { doneWrits, setDone } from "./writ-route.js";

// Done writs live in upstream's per-faction list (wr:done:<faction>, since its December 18 update). The fork kept
// them in the saved route (wr:run:<faction>.done) before that: move those over once, then redraw.
(() => {
  let moved = 0;
  for (const f of ["horde", "alliance"]) {
    const run = store.get("wr:run:" + f, null);
    if (!run || run.day != null || !Array.isArray(run.done)) continue;
    const had = doneWrits(f);
    for (const id of run.done) if (!had.has(id)) { setDone(f, id, true); moved++; }
    delete run.done; store.set("wr:run:" + f, run);
  }
  if (moved) setTimeout(() => document.getElementById("rtLevel")?.dispatchEvent(new Event("change")), 0);
})();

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

// --- Diplomat legacy talent: +2% reputation a rank (5 ranks). Saved as "wff:diplomat"; data/writs.js (fork
// patch) reads it when the page loads; a change here updates the writ reputation in place and redraws.

const redrawAll = () => document.getElementById("bonus")?.dispatchEvent(new Event("change")); // writs.js re-renders table and route
const redrawRoute = () => document.getElementById("rtLevel")?.dispatchEvent(new Event("change"));

(() => {
  const bonus = document.getElementById("bonus")?.closest(".ctl");
  if (!bonus || !WRIT_REP_BASE) return;
  const ctl = document.createElement("div");
  ctl.className = "ctl";
  ctl.innerHTML = `<label for="diplomat">Diplomat (legacy talent)</label><select id="diplomat">${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}">${n ? `Rank ${n} (+${n * 2}% reputation)` : "None"}</option>`).join("")}</select>`;
  bonus.after(ctl);
  const sel = ctl.querySelector("select");
  sel.value = String(Math.max(0, Math.min(5, Number(store.get("diplomat", 0)) || 0)));
  sel.onchange = () => {
    const n = Number(sel.value);
    store.set("diplomat", n);
    for (const k of Object.keys(WRIT_REP_BASE)) WRIT_REP[k] = Math.round(WRIT_REP_BASE[k] * (1 + 0.02 * n));
    for (const w of WRITS) w.rep = WRIT_REP[w.rank];
    redrawAll();
  };
  const small = document.querySelector('details[data-remember="writs-more"] > summary small');
  if (small && !/Diplomat/.test(small.textContent)) small.textContent += " · Diplomat";
})();

// --- "Mark writs you've done": writs are one-time, so a check script (or a chat log) ticks them all at once.
// Writ item id = quest id + 169800 (checked: Blue Overalls writ 264048 is quest 94248).
const QUEST_OFFSET = 169800;
(() => {
  if (!route || !WRITS?.length) return;
  const ids = WRITS.map(w => w.id), lo = Math.min(...ids) - QUEST_OFFSET, hi = Math.max(...ids) - QUEST_OFFSET;
  // The script writes a short code into the chat box (chat text itself can't be copied without an addon): one hex
  // digit per 4 quests from lo, bit b set = quest lo + 4i + b completed. 150 writs = 38 digits.
  const digits = Math.ceil((hi - lo + 1) / 4);
  // Uses whichever quest-check function the client has, prints the code (shows up in chat logs too) and opens the
  // chat box with it a moment later: opened straight away it closed again with the /run line that was just sent.
  // 244 characters, under chat's 255.
  const script = `/run local f,s=IsQuestFlaggedCompleted or C_QuestLog.IsQuestFlaggedCompleted,"WFF:" for i=0,${digits - 1} do local v=0 for b=0,3 do v=v+(f(${lo}+i*4+b) and 2^b or 0) end s=s..format("%x",v) end print(s) C_Timer.After(.2,function()ChatFrame_OpenChat(s)end)`;
  const box = document.createElement("details");
  box.className = "more rt-import";
  box.innerHTML = `<summary>Mark writs you've done <small>check script or chat log</small></summary>
    <div class="rt-import-body">
      <p class="hint">Writs can be done once, so done ones should leave the route. Copy the check script, paste it into chat in game and press Enter: it prints a short code ("WFF:…") and opens your chat box with it. Press Ctrl+A, Ctrl+C, then Escape, and paste the code below (or paste a chat log that has the printed line). A chat log with "Craftsman's Writ: … completed." lines works too. Ticks are kept per faction in this browser: run it on the character you plan for.</p>
      <div class="export-btns"><button type="button" class="chip" data-imp="copy">Copy check script</button><span class="copy-msg" role="status" aria-live="polite" data-imp-msg></span></div>
      <textarea rows="3" spellcheck="false" data-imp-text aria-label="Check script output or chat log" placeholder="WFF:0400…   or   Craftsman's Writ: Shadow Oil completed."></textarea>
      <div class="export-btns"><button type="button" class="chip" data-imp="mark">Mark them done</button></div>
    </div>`;
  route.before(box);
  let msgTimer = 0;
  const msg = (t, clearAfter = 0) => { clearTimeout(msgTimer); box.querySelector("[data-imp-msg]").textContent = t; if (clearAfter) msgTimer = setTimeout(() => msg(""), clearAfter); };
  box.querySelector('[data-imp="copy"]').onclick = async e => {
    let ok = false;
    try { await navigator.clipboard.writeText(script); ok = true; } catch { /* below */ }
    if (ok) msg("Copied", 2000);
    else { const t = box.querySelector("[data-imp-text]"); t.value = script; t.focus(); t.select(); msg("Couldn't copy: press Ctrl+C on the selected text"); }
  };
  box.querySelector('[data-imp="mark"]').onclick = async () => {
    const text = box.querySelector("[data-imp-text]").value.replace(/[\u2018\u2019]/g, "'");
    const found = new Set();
    for (const m of text.matchAll(/WFF:([0-9a-f]+)/gi)) [...m[1]].forEach((h, i) => { const v = parseInt(h, 16); for (let b = 0; b < 4; b++) if (v & (1 << b)) { const id = lo + i * 4 + b + QUEST_OFFSET; if (ids.includes(id)) found.add(id); } });
    for (const m of text.matchAll(/\b9\d{4}\b/g)) { const q = +m[0]; if (q >= lo && q <= hi && ids.includes(q + QUEST_OFFSET)) found.add(q + QUEST_OFFSET); }
    const names = [...text.matchAll(/Craftsman's Writ: (.+?) completed/g)].map(m => m[1].trim());
    if (names.length) {
      const items = (await loadJson("data/recipes.json")).items, byName = new Map();
      for (const id of ids) { const n = items[id]?.n?.replace(/^Craftsman's Writ: /, ""); if (n) byName.set(n.toLowerCase(), id); }
      for (const n of names) { const id = byName.get(n.toLowerCase()); if (id) found.add(id); }
    }
    if (!found.size) { msg("No writs found in that text"); return; }
    const f = document.body.dataset.faction || store.get("faction", "horde");
    const before = doneWrits(f);
    for (const id of found) if (!before.has(id)) setDone(f, id, true);
    const added = doneWrits(f).size - before.size;
    msg(`Marked ${added} writ${added === 1 ? "" : "s"} done${found.size > added ? ` (${found.size - added} already were)` : ""}`);
    redrawRoute();
  };
})();
