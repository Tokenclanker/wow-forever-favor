// Fork-only: builds data/fishing-schools.json, the fishing schools (pools, wreckage, debris) the author's model leaves out.
//   node tools/build-fishing-schools.mjs
// Sources:
//  - Classic 1.12 server data (cmangos/classic-db): gameobject_template type 25 (fishing holes): data1 = loot id,
//    data2 / data3 = min / max restock, the catches one school gives before it disappears (we use the average);
//    gameobject_loot_template + reference_loot_template = what a catch gives; item_loot_template = what the trunks
//    (Tightly Sealed, Watertight, Iron Bound, Mithril Bound) hold. Same expected-units rules as scripts/build-fishing.mjs.
//  - Zones and spawn points: cmangos spawns only a few schools and Wowhead Forever lists no locations for them, so they
//    come from moonwell.su (see ZONES).
//  - Left out: Patch of Elemental Water (Azshara, Mount Hyjal): Wowhead Forever players report the patches are very
//    rarely up, so a route through them would mislead. School of Fish (Peacebloom) and Muddy Churning Waters (Zul'Gurub).
// tools/apply-fishing-fork.mjs turns each (school, zone) into a spot in data/fishing.json with `school: {per}`.
import { writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const DB = "https://raw.githubusercontent.com/cmangos/classic-db/master/Full_DB/ClassicDB_1_12_1_z2815.sql.gz";
const QUALITY = ["P", "C", "U", "R", "E", "L"];
// gameobject id -> [zone, spawn points] from moonwell.su's object pages (a TBC 2.4.3 server database, whose old-world
// fishing pools match Classic; read 2026-12-13, e.g. moonwell.su/en/db/object/180751 "Tanaris 27 Feralas 24 Azshara 17").
// Zone names as the Forever client's AreaTable has them; "Zone|where" names a zone with two variants of one school
// (wowforeverexchange.com: Iron Bound wreckage north of Grom'gol, Mithril Bound south). Zones with under 5 points left out.
// School types that list the same count in a zone share those spawn points (Tanaris's 27: eel, blackmouth, wreckage,
// firefin), so each type gets points / types there: `points` below.
const ZONES = {
  180655: [["Darkshore", 48], ["Silverpine Forest", 36], ["Loch Modan", 28], ["Westfall", 22], ["The Barrens", 21]], // Floating Debris
  180582: [["Darkshore", 48], ["Silverpine Forest", 36], ["Westfall", 22], ["The Barrens", 21]],                     // Oily Blackmouth School
  180656: [["Silverpine Forest", 36], ["Loch Modan", 28]],                                                           // Sagefish School
  180658: [["The Barrens", 16]],                                                                                     // School of Deviate Fish
  180662: [["Wetlands", 24], ["Hillsbrad Foothills", 24], ["Stonetalon Mountains", 20]],                             // Floating Wreckage (Watertight Trunk)
  180664: [["Wetlands", 24], ["Hillsbrad Foothills", 24]],                                                           // Oily Blackmouth School (Watertight)
  180657: [["Wetlands", 24], ["Hillsbrad Foothills", 24]],                                                           // Firefin Snapper School (Watertight)
  180663: [["Ashenvale", 25], ["Alterac Mountains", 10], ["Hillsbrad Foothills", 7], ["Stonetalon Mountains", 6]],   // Sagefish School (4–8 catches)
  180661: [["Stonetalon Mountains", 14]],                                                                            // Oil Spill
  180685: [["Stranglethorn Vale|north of Grom'gol", 59], ["Dustwallow Marsh", 29], ["Desolace", 21], ["Alterac Mountains", 20], ["Arathi Highlands", 5]], // Floating Wreckage (Iron Bound Trunk)
  180682: [["Dustwallow Marsh", 29], ["Stranglethorn Vale", 27], ["Desolace", 21], ["Arathi Highlands", 5]],         // Oily Blackmouth School (Iron Bound)
  180683: [["Dustwallow Marsh", 29], ["Stranglethorn Vale", 27], ["Desolace", 21], ["Arathi Highlands", 5]],         // Firefin Snapper School (Iron Bound)
  180684: [["Stranglethorn Vale", 32], ["Alterac Mountains", 20]],                                                   // Greater Sagefish School
  180248: [["Stranglethorn Vale", 54]],                                                                              // School of Tastyfish
  180712: [["Stranglethorn Vale|south of Grom'gol", 46], ["Tanaris", 27], ["Feralas", 24], ["Azshara", 17]],         // Stonescale Eel Swarm
  180750: [["Tanaris", 27], ["Feralas", 24], ["Azshara", 17]],                                                       // Oily Blackmouth School (Mithril Bound)
  180751: [["Tanaris", 27], ["Feralas", 24], ["Azshara", 17]],                                                       // Floating Wreckage (Mithril Bound Trunk)
  180752: [["Tanaris", 27], ["Feralas", 24], ["Azshara", 17]],                                                       // Firefin Snapper School (Mithril Bound)
  180900: [["Stranglethorn Vale|south of Grom'gol", 46]],                                                            // Oily Blackmouth School (Mithril Bound)
  180901: [["Stranglethorn Vale|south of Grom'gol", 46]],                                                            // Floating Wreckage (Mithril Bound Trunk)
  180902: [["Stranglethorn Vale|south of Grom'gol", 46]],                                                            // Firefin Snapper School (Mithril Bound)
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
const sharing = new Map(); // "zone|points" -> school types using that spawn set
for (const zs of Object.values(ZONES)) for (const [z, n] of zs) { const k = z.split("|")[0] + "|" + n; sharing.set(k, (sharing.get(k) || 0) + 1); }
for (const [obj, zs] of Object.entries(ZONES)) {
  const zones = zs.map(([z, n]) => ({ z, points: Math.round(n / sharing.get(z.split("|")[0] + "|" + n) * 10) / 10, shared: sharing.get(z.split("|")[0] + "|" + n), spawn: n }));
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
  note: "Built by tools/build-fishing-schools.mjs from Classic 1.12 server data (cmangos classic-db); zones and spawn points from moonwell.su. loot = expected units per catch (trunks opened); per = average catches before the school disappears; zones[].points = spawn points per school type (spawn / shared).",
  schools, items,
}));
console.log(schools.map(s => `${s.name} (${s.obj}): ${s.per} catches, ${s.zones.map(z => `${z.z} ${z.points}`).join(", ")}`).join("\n"));
