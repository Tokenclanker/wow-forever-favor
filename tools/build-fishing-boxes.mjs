// Fork-only: builds data/fishing-boxes.json, what the containers you fish up hold, so a catch of Battered Chest,
// Waterlogged Crate, Big-mouth Clam or a Bloated fish is worth its contents instead of the chest's 1c vendor price.
//   node tools/build-fishing-boxes.mjs
// Source: Classic 1.12 server data (cmangos/classic-db, the same dump scripts/build-fishing.mjs uses):
// fishing_loot_template + reference_loot_template give every item a cast can catch; item_loot_template gives what
// each container holds (expected units per opened container, same group / reference rules as fishing loot);
// item_template gives names, sell prices and lockid. Locked chests (lockid > 0) need lockpicking, so they stay a
// catch you sell. tools/apply-fishing-fork.mjs then swaps each unlocked container in data/fishing.json for its contents.
import { writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const DB = "https://raw.githubusercontent.com/cmangos/classic-db/master/Full_DB/ClassicDB_1_12_1_z2815.sql.gz";
const QUALITY = ["P", "C", "U", "R", "E", "L"]; // first letter, like data/fishing.json ("Common" -> "C")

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
// Expected units per loot, from rows [item, chance, group, mincountOrRef, maxcount, condition] (scripts/build-fishing.mjs rules).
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
// item_template: entry 0, name 3, Quality 5, SellPrice 9, lockid 111 (column order of the dump's CREATE TABLE)
const tpl = new Map(rows(sql, "item_template").map(r => [Number(r[0]), { n: r[3], q: QUALITY[Number(r[5])] || "", s: Number(r[9]) || 0, lock: Number(r[111]) || 0 }]));
const refs = new Map(), group = (m, e, r) => (m.get(e) || m.set(e, []).get(e)).push(r);
for (const [e, ...r] of rows(sql, "reference_loot_template")) group(refs, +e, r);
const itemLoot = new Map();
for (const [e, ...r] of rows(sql, "item_loot_template")) group(itemLoot, +e, r);
const fished = new Set();
for (const [, ...r] of rows(sql, "fishing_loot_template")) for (const id of expand([r], refs).keys()) fished.add(id);

const boxes = {}, items = {};
for (const id of [...fished].sort((a, b) => a - b)) {
  const t = tpl.get(id);
  if (!t || t.lock || !itemLoot.has(id)) continue;
  const inside = [...expand(itemLoot.get(id), refs).entries()].filter(([, n]) => n >= 0.0005).sort((a, b) => b[1] - a[1]);
  if (!inside.length) continue;
  boxes[id] = { n: t.n, items: inside.map(([i, n]) => [i, Math.round(n * 10000) / 10000]) };
  for (const [i] of inside) { const x = tpl.get(i); if (x) items[i] = { n: x.n, q: x.q, s: x.s }; }
}
await writeFile(new URL("../data/fishing-boxes.json", import.meta.url), JSON.stringify({
  note: "Built by tools/build-fishing-boxes.mjs from Classic 1.12 server data (cmangos classic-db item_loot_template). boxes[id].items = expected units per opened container. Unlocked containers only; locked chests need lockpicking.",
  boxes, items,
}));
console.log(`${Object.keys(boxes).length} containers (${Object.values(boxes).map(b => b.n).join(", ")}), ${Object.keys(items).length} content items`);
