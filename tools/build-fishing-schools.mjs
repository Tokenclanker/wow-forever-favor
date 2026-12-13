// Fork-only: builds data/fishing-schools.json, the fishing schools (pools, wreckage, debris) the author's model leaves out.
//   node tools/build-fishing-schools.mjs
// Sources:
//  - Classic 1.12 server data (cmangos/classic-db): gameobject_template type 25 (fishing holes): data1 = loot id,
//    data2 / data3 = min / max restock, the catches one school gives before it disappears (we use the average);
//    gameobject_loot_template + reference_loot_template = what a catch gives; item_loot_template = what the trunks
//    (Tightly Sealed, Watertight, Iron Bound, Mithril Bound) hold. Same expected-units rules as scripts/build-fishing.mjs.
//  - Zones: cmangos spawns only a few schools, and Wowhead Forever lists no locations for them, so the zones come from
//    forevermastery.com's fishing page (cMaNGOS Classic data, read 2026-12-13) and wowforeverexchange.com's fishing guide
//    (wreckage tiers by zone). A school type with several variants (same name, different trunk and rum) is matched to its
//    zones by trunk tier, the way those guides describe it (Watertight Trunks in Wetlands / Hillsbrad wreckage, Mithril
//    Bound in Feralas / Tanaris / Azshara / south Stranglethorn, Iron Bound in Desolace / north Stranglethorn).
//  - Left out: Patch of Elemental Water (Azshara, Mount Hyjal): Wowhead Forever players report the patches are very
//    rarely up, so a route through them would mislead. School of Fish (Peacebloom) and Muddy Churning Waters (Zul'Gurub).
// tools/apply-fishing-fork.mjs turns each (school, zone) into a spot in data/fishing.json with `school: {per}`.
import { writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const DB = "https://raw.githubusercontent.com/cmangos/classic-db/master/Full_DB/ClassicDB_1_12_1_z2815.sql.gz";
const QUALITY = ["P", "C", "U", "R", "E", "L"];
// gameobject id -> zones (names as the Forever client's AreaTable has them, matched to data/fishing.json spots);
// "Zone|where" adds where in the zone, for a zone with two variants of the same school
const ZONES = {
  180655: ["Darkshore", "Silverpine Forest", "Loch Modan", "The Barrens", "Westfall"], // Floating Debris (Tightly Sealed Trunk)
  180662: ["Wetlands", "Hillsbrad Foothills"],                                         // Floating Wreckage (Watertight Trunk)
  180685: ["Desolace", "Stranglethorn Vale|north of Grom'gol"],                       // Floating Wreckage (Iron Bound Trunk)
  180751: ["Feralas", "Tanaris", "Azshara", "Stranglethorn Vale|south of Grom'gol"],   // Floating Wreckage (Mithril Bound Trunk)
  180582: ["Darkshore", "The Barrens", "Silverpine Forest"],                           // Oily Blackmouth School (low)
  180750: ["Stranglethorn Vale", "Tanaris"],                                           // Oily Blackmouth School (Mithril Bound)
  180657: ["Wetlands", "Hillsbrad Foothills"],                                         // Firefin Snapper School (Watertight)
  180752: ["Stranglethorn Vale", "Tanaris", "Feralas"],                                // Firefin Snapper School (Mithril Bound)
  180661: ["Stonetalon Mountains"],                                                    // Oil Spill
  180656: ["Silverpine Forest", "Loch Modan"],                                         // Sagefish School (Tightly Sealed)
  180663: ["Ashenvale", "Hillsbrad Foothills", "Stonetalon Mountains"],                // Sagefish School (Watertight, 4–8 catches)
  180684: ["Stranglethorn Vale", "Alterac Mountains"],                                 // Greater Sagefish School
  180712: ["Stranglethorn Vale", "Tanaris", "Feralas", "Azshara"],                     // Stonescale Eel Swarm
  180658: ["The Barrens"],                                                             // School of Deviate Fish
  180248: ["Stranglethorn Vale"],                                                      // School of Tastyfish
};
const TRUNK = { "Tightly Sealed Trunk": 1, "Watertight Trunk": 1, "Iron Bound Trunk": 1, "Mithril Bound Trunk": 1 };

function rows(sql, table) {
  const out = [];
  const re = new RegExp("INSERT INTO `" + table + "` VALUES (.*?);\\n", "gs");
  for (const m of sql.matchAll(re)) {
    const s = m[1];
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== "(") continue;
      const row = []; let cur = "", q = false, j = i + 1;
      for (; j < s.length; j++) {
        const c = s[j];
        if (q) { if (c === "\\") { cur += s[++j]; continue; } if (c === "'") { q = false; continue; } cur += c; continue; }
        if (c === "'") { q = true; continue; }
        if (c === ",") { row.push(cur); cur = ""; continue; }
        if (c === ")") { row.push(cur); break; }
        cur += c;
      }
      out.push(row); i = j;
    }
  }
  return out;
}
function expand(lootRows, refs, out = new Map(), mult = 1) {
  const add = (id, n) => out.set(id, (out.get(id) || 0) + n);
  const groups = new Map();
  for (const r of lootRows) {
    const [item, chance, group, minOrRef, maxc, cond] = r.map(Number);
    if (chance < 0) continue;
    if (minOrRef < 0) { expand(refs.get(-minOrRef) || [], refs, out, mult * chance / 100); continue; }
    if (cond) continue;
    const avg = (minOrRef + maxc) / 2;
    if (!group) { add(item, mult * chance / 100 * avg); continue; }
    (groups.get(group) || groups.set(group, []).get(group)).push([item, chance, avg]);
  }
  for (const g of groups.values()) {
    const set = g.reduce((a, [, c]) => a + c, 0), zero = g.filter(([, c]) => !c).length;
    const rest = Math.max(0, 100 - set) / (zero || 1);
    for (const [item, c, avg] of g) add(item, mult * (c || rest) / 100 * avg);
  }
  return out;
}

const sql = gunzipSync(Buffer.from(await fetch(DB).then(r => r.arrayBuffer()))).toString("utf8");
const tpl = new Map(rows(sql, "item_template").map(r => [Number(r[0]), { n: r[3], q: QUALITY[Number(r[5])] || "", s: Number(r[9]) || 0 }]));
const group = (m, e, r) => (m.get(e) || m.set(e, []).get(e)).push(r);
const refs = new Map(), goLoot = new Map(), itemLoot = new Map();
for (const [e, ...r] of rows(sql, "reference_loot_template")) group(refs, +e, r);
for (const [e, ...r] of rows(sql, "gameobject_loot_template")) group(goLoot, +e, r);
for (const [e, ...r] of rows(sql, "item_loot_template")) group(itemLoot, +e, r);
const holes = new Map(rows(sql, "gameobject_template").filter(r => r[1] === "25").map(r => [Number(r[0]), { name: r[3], loot: +r[9], min: +r[10], max: +r[11] }]));

const schools = [], items = {};
const keep = id => { const t = tpl.get(id); if (t) items[id] = t; };
for (const [obj, zones] of Object.entries(ZONES)) {
  const h = holes.get(+obj);
  if (!h || !goLoot.has(h.loot)) throw new Error(`no fishing hole ${obj}`);
  const out = new Map();
  for (const [id, n] of expand(goLoot.get(h.loot), refs)) {
    if (!TRUNK[tpl.get(id)?.n]) { out.set(id, (out.get(id) || 0) + n); continue; }
    for (const [i, k] of expand(itemLoot.get(id) || [], refs)) out.set(i, (out.get(i) || 0) + n * k); // open the trunk
  }
  const loot = [...out.entries()].filter(([, n]) => n >= 0.0005).sort((a, b) => b[1] - a[1]).map(([id, n]) => [id, Math.round(n * 10000) / 10000]);
  loot.forEach(([id]) => keep(id));
  schools.push({ obj: +obj, name: h.name, per: (h.min + h.max) / 2, zones, loot });
}
await writeFile(new URL("../data/fishing-schools.json", import.meta.url), JSON.stringify({
  note: "Built by tools/build-fishing-schools.mjs from Classic 1.12 server data (cmangos classic-db); zones from forevermastery.com and wowforeverexchange.com. loot = expected units per catch (trunks opened); per = average catches before the school disappears.",
  schools, items,
}));
console.log(schools.map(s => `${s.name} (${s.obj}): ${s.per} catches, ${s.zones.length} zones`).join("\n"));
