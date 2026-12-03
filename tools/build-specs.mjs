// Fork-only: which recipes need a profession specialization (Dragonscale / Elemental / Tribal Leatherworking,
// Armorsmith / Weaponsmith / Master Sword-, Hammer-, Axesmith, Gnomish / Goblin Engineer). Writes data/specs.json;
// tools/apply-specs.mjs copies it into data/recipes.json as recipe.spec (the specialization's spell id), which the
// leveling planner and the Money making page check against the specializations picked in "My specializations".
//
// Two sources:
//  - patterns: the Forever client's ItemSparse.RequiredAbility on the recipe's teaching item (covers new Forever patterns);
//  - trainer recipes: spells taught only by specialization trainers in the Classic 1.12 server data (cmangos classic-db),
//    mapped to Forever recipe ids through the client's SkillLineAbility.
// Run by the "Build specialization data" workflow (wago.tools isn't reachable from everywhere). No Blizzard credentials needed.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseCsv } from "../scripts/learn-levels.mjs";

const BUILD = process.env.FOREVER_BUILD || "1.60.1.70862";
const DB = "https://raw.githubusercontent.com/cmangos/classic-db/master/Full_DB/ClassicDB_1_12_1_z2815.sql.gz";
export const SPECS = {
  10656: { name: "Dragonscale Leatherworking", prof: "Leatherworking" },
  10658: { name: "Elemental Leatherworking", prof: "Leatherworking" },
  10660: { name: "Tribal Leatherworking", prof: "Leatherworking" },
  9788: { name: "Armorsmith", prof: "Blacksmithing" },
  9787: { name: "Weaponsmith", prof: "Blacksmithing" },
  17039: { name: "Master Swordsmith", prof: "Blacksmithing", parent: 9787 },
  17040: { name: "Master Hammersmith", prof: "Blacksmithing", parent: 9787 },
  17041: { name: "Master Axesmith", prof: "Blacksmithing", parent: 9787 },
  20219: { name: "Gnomish Engineer", prof: "Engineering" },
  20222: { name: "Goblin Engineer", prof: "Engineering" },
};
// Trainer NPC subtitle -> specialization (cmangos creature_template.SubName)
const TRAINER = [[/Dragonscale/, 10656], [/Elemental Leather/, 10658], [/Tribal Leather/, 10660], [/Armorsmith/, 9788],
  [/^Weaponsmith$|Weaponsmith Trainer/, 9787], [/Swordsmith/, 17039], [/Hammersmith/, 17040], [/Axesmith/, 17041],
  [/Gnome Engineer/, 20219], [/Goblin Engineer/, 20222]];

// Recipes the Classic specialization trainers teach (no teaching item to read). The client doesn't keep Classic's
// trainer teach spells, so these are by name (WoW Classic 1.12; counts match the cmangos specialization trainers).
// Only applied to recipes that recipes.json lists as trainer-taught.
const TRAINER_RECIPES = {
  10656: ["Dragonscale Gauntlets", "Dragonscale Breastplate", "Green Dragonscale Gauntlets", "Blue Dragonscale Leggings", "Dreamscale Breastplate"],
  10658: ["Helm of Fire", "Gauntlets of the Sea"],
  10660: ["Wolfshead Helm", "Feathered Breastplate"],
  20219: ["Gnomish Shrink Ray", "Gnomish Goggles", "Gnomish Net-o-Matic Projector", "Gnomish Harm Prevention Belt", "Gnomish Rocket Boots",
    "Gnomish Battle Chicken", "Gnomish Mind Control Cap", "Gnomish Death Ray", "Ultrasafe Transporter - Gadgetzan"],
  20222: ["Goblin Rocket Fuel Recipe", "Goblin Mortar", "Goblin Sapper Charge", "Goblin Mining Helmet", "Goblin Construction Helmet",
    "Goblin Rocket Boots", "Goblin Bomb Dispenser", "The Big One", "Goblin Dragon Gun", "Goblin Rocket Helmet", "Dimensional Ripper - Everlook"],
};

const wago = async t => {
  const r = await fetch(`https://wago.tools/db2/${t}/csv?build=${BUILD}`);
  if (!r.ok) throw new Error(`${t}: ${r.status}`);
  return parseCsv(await r.text());
};

// Rows of one table from a mysqldump: column names from CREATE TABLE, values from its INSERT lines.
function table(sql, t) {
  const start = sql.indexOf("CREATE TABLE `" + t + "`");
  const cols = [...sql.slice(start, sql.indexOf("ENGINE", start)).matchAll(/^\s+`(\w+)`/gm)].map(m => m[1]);
  const out = [], tag = "INSERT INTO `" + t + "` VALUES";
  for (let p = sql.indexOf(tag); p >= 0; p = sql.indexOf(tag, p + 1)) {
    const s = sql.slice(p + tag.length, sql.indexOf(";\n", p));
    let row = null, val = "", q = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === "\\") { val += s[++i]; continue; } if (c === "'") { q = false; continue; } val += c; continue; }
      if (c === "'") { q = true; continue; }
      if (c === "(" && !row) { row = []; val = ""; continue; }
      if (c === "," && row) { row.push(val); val = ""; continue; }
      if (c === ")" && row) { row.push(val); out.push(Object.fromEntries(cols.map((k, j) => [k, row[j]]))); row = null; continue; }
      if (row) val += c;
    }
  }
  return out;
}

const [sla, sparse, effects, names, dbBuf] = await Promise.all([wago("SkillLineAbility"), wago("ItemSparse"), wago("SpellEffect"), wago("SpellName"),
  fetch(DB).then(r => { if (!r.ok) throw new Error(`classic-db: ${r.status}`); return r.arrayBuffer(); })]);
const sql = gunzipSync(Buffer.from(dbBuf)).toString("utf8");
const creatures = table(sql, "creature_template"), trainer = table(sql, "npc_trainer"), tpl = table(sql, "npc_trainer_template");

// Spells each specialization trainer teaches, and every trainer (by npc or template) that teaches each spell.
const teachers = new Map(), specTeach = new Map(), specKeys = new Set();
const add = (m, k, v) => (m.get(k) || m.set(k, new Set()).get(k)).add(v);
for (const r of trainer) add(teachers, +r.spell, "n" + r.entry);
for (const r of tpl) add(teachers, +r.spell, "t" + r.entry);
for (const c of creatures) {
  const spec = TRAINER.find(([re]) => re.test(c.SubName || ""))?.[1];
  if (!spec) continue;
  const keys = ["n" + c.Entry, ...(+c.TrainerTemplateId > 0 ? ["t" + c.TrainerTemplateId] : [])];
  let n = 0;
  for (const [spell, who] of teachers) if (keys.some(k => who.has(k))) { add(specTeach, spell, spec); n++; }
  if (n) { keys.forEach(k => specKeys.add(k)); console.log(`trainer ${c.Name} <${c.SubName}>: ${n} spells`); }
}
// Classic trainers list the "teach" spell; its Learn Spell effect (36) names the crafting spell the recipe uses.
const learns = new Map(effects.filter(e => +e.Effect === 36 && +e.EffectTriggerSpell).map(e => [+e.SpellID, +e.EffectTriggerSpell]));
const trainerSpec = new Map();
for (const [spell, specs] of specTeach) if ([...teachers.get(spell)].every(k => specKeys.has(k)) && specs.size === 1) {
  trainerSpec.set(spell, [...specs][0]);
  if (learns.has(spell)) trainerSpec.set(learns.get(spell), [...specs][0]);
}
console.log(`SpellEffect: ${effects.length} rows, ${learns.size} learn-spell effects`);

const reqCol = Object.keys(sparse[0]).find(k => /^RequiredAbility$/i.test(k));
if (!reqCol) throw new Error("ItemSparse has no RequiredAbility column: " + Object.keys(sparse[0]).join(","));
const itemSpec = new Map(sparse.filter(r => SPECS[r[reqCol]]).map(r => [+r.ID, +r[reqCol]]));
// Teaching items by name ("Schematic: Gnomish Poultryizer"), for recipes whose teaching item isn't recorded.
const PREFIX = /^(Pattern|Plans|Schematic|Formula|Recipe|Manual|Design): /;
const nameCol = Object.keys(sparse[0]).find(k => /^Display_lang$/i.test(k));
const itemByName = new Map(sparse.filter(r => SPECS[r[reqCol]] && PREFIX.test(r[nameCol] || "")).map(r => [r[nameCol].replace(PREFIX, "").toLowerCase(), +r[reqCol]]));
const trainerByName = new Map(Object.entries(TRAINER_RECIPES).flatMap(([spec, ns]) => ns.map(n => [n.toLowerCase(), +spec])));
const spellOf = new Map(sla.map(r => [+r.ID, +r.Spell]));

const rec = JSON.parse(readFileSync("data/recipes.json", "utf8"));
// Teach spells the client has no Learn effect for: match the spell's name to a recipe of that profession.
const nameOf = new Map(names.map(n => [+n.ID, n.Name_lang]));
const byName = new Map();
for (const [spell, spec] of trainerSpec) { const n = nameOf.get(spell); if (n) byName.set(SPECS[spec].prof + "|" + n.toLowerCase(), spec); }
console.log("trainer spells by name:", [...trainerSpec.keys()].map(s => `${s}=${nameOf.get(s) ?? "?"}`).join(", "));
const recipes = {}, count = {};
for (const p of rec.professions) for (const r of p.recipes) {
  const name = r.name.toLowerCase();
  const spec = [...(r.recipeItems || []), r.src?.item].map(i => itemSpec.get(i)).find(Boolean)
    ?? trainerSpec.get(spellOf.get(r.id)) ?? byName.get(p.name + "|" + name)
    ?? (r.source === "item" ? itemByName.get(name) : null) ?? (r.source === "trainer" ? trainerByName.get(name) : null);
  if (!spec || SPECS[spec].prof !== p.name) continue;
  recipes[r.id] = spec;
  count[SPECS[spec].name] = (count[SPECS[spec].name] || 0) + 1;
}
console.log(`patterns needing a specialization: ${itemSpec.size}; trainer-only spells: ${trainerSpec.size}`);
console.log(count);
console.log("not from a teaching item id:", Object.entries(recipes).filter(([id]) => !rec.professions.some(p => p.recipes.some(r => r.id == id && [...(r.recipeItems || []), r.src?.item].some(i => itemSpec.has(i))))).map(([id]) => rec.professions.flatMap(p => p.recipes).find(r => r.id == id).name).join(", "));
writeFileSync("data/specs.json", JSON.stringify({
  note: "Fork-only. Recipes that need a profession specialization: recipe id -> specialization spell id. Built by tools/build-specs.mjs from the Forever client (ItemSparse.RequiredAbility, SkillLineAbility) and Classic specialization trainers (cmangos classic-db). Applied to data/recipes.json by tools/apply-specs.mjs.",
  build: BUILD, specs: SPECS, recipes,
}, null, 1) + "\n");
