// Fork-only fixes to the original author's code, applied as exact text replacements so the daily upstream
// sync (tools/sync-upstream.sh) can re-apply them after taking an updated file. Idempotent: a patch whose
// marker is already in the file is skipped. If a patch's anchor text is gone (the author rewrote that code),
// this exits with an error so the sync stops and the fix can be redone by hand instead of silently vanishing.
import { readFileSync, writeFileSync } from "node:fs";

const PATCHES = [
  {
    // 1. Cancel-and-relist isn't a sale. For gear (non-commodity auctions) buyers take the cheapest listing;
    //    a listing priced above the cheapest that vanishes while a new listing of the same item appears in
    //    the same snapshot was cancelled and relisted to undercut, so it isn't counted.
    file: "scripts/fetch-prices.mjs",
    marker: "fork: relist",
    find: `function diffSnapshots(prev, cur) {
  if (!prev?.lm || !cur?.lm) return null;
  const gapH = (Date.parse(cur.lm) - Date.parse(prev.lm)) / 3.6e6;
  if (!(gapH > 0 && gapH <= 2)) return { gapH, sold: null };
  const sold = {};
  for (const [aid, [item, qty, unit, tl]] of Object.entries(prev.list)) {
    if (tl < TL.LONG) continue;
    const now = cur.list[aid];`,
    replace: `function diffSnapshots(prev, cur, relists = false) {
  if (!prev?.lm || !cur?.lm) return null;
  const gapH = (Date.parse(cur.lm) - Date.parse(prev.lm)) / 3.6e6;
  if (!(gapH > 0 && gapH <= 2)) return { gapH, sold: null };
  // fork: relist detection (gear only): new listings per item, and each item's cheapest price before
  const fresh = {}, cheapest = {};
  if (relists) {
    for (const [aid, [item]] of Object.entries(cur.list)) if (!prev.list[aid]) fresh[item] = (fresh[item] || 0) + 1;
    for (const [item, , unit] of Object.values(prev.list)) if (!(cheapest[item] <= unit)) cheapest[item] = unit;
  }
  const sold = {};
  for (const [aid, [item, qty, unit, tl]] of Object.entries(prev.list)) {
    if (tl < TL.LONG) continue;
    const now = cur.list[aid];
    if (relists && !now && fresh[item] > 0 && unit > cheapest[item] * 1.05) { fresh[item]--; continue; }`,
  },
  {
    file: "scripts/fetch-prices.mjs",
    marker: "diffSnapshots(prevState[faction]?.[kind], d.snap[kind], kind === \"auctions\")",
    find: `diffSnapshots(prevState[faction]?.[kind], d.snap[kind]);`,
    replace: `diffSnapshots(prevState[faction]?.[kind], d.snap[kind], kind === "auctions");`,
  },
  {
    // 2. Minimum sales history per item: no AH sales are planned for an item until at least MIN_ITEM_SALES
    //    units have sold, seen in at least MIN_ITEM_HOURS separate hours. Thinner markets are vendored.
    file: "leveling.js",
    marker: "MIN_ITEM_SALES",
    find: `const AH_CUT = 0.95, SHARE = 0.5, MIN_HOURS = 6, ABSORB = 0.25;`,
    replace: `const AH_CUT = 0.95, SHARE = 0.5, MIN_HOURS = 6, ABSORB = 0.25;
// fork: an item needs at least MIN_ITEM_SALES units sold, seen in MIN_ITEM_HOURS separate hours, before the
// plan counts on selling it on the AH; thinner markets are planned as vendored.
const MIN_ITEM_SALES = 5, MIN_ITEM_HOURS = 3;`,
  },
  {
    file: "leveling.js",
    marker: "seen: hrs",
    find: `    let units = 0, value = 0;
    for (const f of info.fs) for (const [, n, v] of f.items[id] || []) { units += n; value += v; }
    const s = { perDay: info.hours ? units / info.hours * 24 : 0, avg: units ? value / units : null };`,
    replace: `    let units = 0, value = 0, hrs = 0;
    for (const f of info.fs) for (const [, n, v] of f.items[id] || []) { units += n; value += v; hrs++; }
    const s = { perDay: info.hours ? units / info.hours * 24 : 0, avg: units ? value / units : null, units, seen: hrs };`,
  },
  {
    // 3. Sale price: the median per-unit price of the last RECENT_H hours of sales (all of the history if fewer
    //    than 3 units sold in that time) instead of the 7-day average, so one troll listing that "sold" (was
    //    cancelled) at 10x can't lift it, and a falling market shows up within a day or two.
    file: "leveling.js",
    marker: "RECENT_H",
    find: `    let units = 0, value = 0, hrs = 0;
    for (const f of info.fs) for (const [, n, v] of f.items[id] || []) { units += n; value += v; hrs++; }
    const s = { perDay: info.hours ? units / info.hours * 24 : 0, avg: units ? value / units : null, units, seen: hrs };`,
    replace: `    let units = 0, value = 0, hrs = 0;
    const pts = [], RECENT_H = 48, since = new Date(Date.now() - RECENT_H * 3.6e6).toISOString().slice(0, 13);
    for (const f of info.fs) for (const [h, n, v] of f.items[id] || []) { units += n; value += v; hrs++; pts.push([h, v / n, n]); }
    const recent = pts.filter(p => p[0] >= since), use = recent.reduce((a, p) => a + p[2], 0) >= 3 ? recent : pts;
    use.sort((a, b) => a[1] - b[1]);
    let half = use.reduce((a, p) => a + p[2], 0) / 2, med = null;
    for (const p of use) { half -= p[2]; if (half <= 0) { med = p[1]; break; } }
    const s = { perDay: info.hours ? units / info.hours * 24 : 0, avg: med, units, seen: hrs };`,
  },
  {
    file: "leveling.js",
    marker: "s0.units < MIN_ITEM_SALES",
    find: `    if (!info.ok) return null;
    const d = stat(id).perDay, sd = supplyDays(id);`,
    replace: `    if (!info.ok) return null;
    const s0 = stat(id); if (s0.units < MIN_ITEM_SALES || s0.seen < MIN_ITEM_HOURS) return 0;
    const d = stat(id).perDay, sd = supplyDays(id);`,
  },
  {
    // 4. Specializations: the original site's leveling page has a Specialization select (state.spec, saved as
    //    lv:spec = {profession: spell id}) and tags specialization crafts in red on Money making. This fork also
    //    leaves them out on Money making unless that profession's specialization is picked ("My specializations",
    //    fork.js, same lv:spec). A Master smith also has Weaponsmith (REC.specs[...].parent).
    file: "money.js",
    marker: "fork: specialization (lv:spec)",
    find: `  if ((profs.get(r.prof) ?? 0) < r.learn) return "skill";
`,
    replace: `  if ((profs.get(r.prof) ?? 0) < r.learn) return "skill";
  if (r.spec) { const sp = Number((globalThis.wffSpec ??= store.get("lv:spec", {}) || {})[r.prof]) || 0; if (!(sp === r.spec || REC.specs?.[sp]?.parent === r.spec)) return "spec"; } // fork: specialization (lv:spec)
`,
  },
  {
    file: "money.js",
    marker: "hidden.spec)",
    find: `  if (hidden.pattern) h.push(`,
    replace: `  if (hidden.spec) h.push(\`\${hidden.spec} need a specialization you don't have\`);
  if (hidden.pattern) h.push(`,
  },
  {
    file: "money.js",
    marker: "spec: 0",
    find: `pattern: 0, faction: 0,`,
    replace: `pattern: 0, spec: 0, faction: 0,`,
  },
  {
    // 5. Camp stations (fork-camp.js): with "Only camp stations I can make myself" ticked (off by default), a recipe
    //    that needs a Sewing Machine, Tanning Rack, Loom, … can't be used before the skill to make that station.
    file: "leveling.js",
    marker: "fork-camp.js",
    find: `from "./fishing.js";
`,
    replace: `from "./fishing.js";
import { campGate } from "./fork-camp.js"; // fork: camp stations
`,
  },
  {
    file: "leveling.js",
    marker: "campGate(REC)",
    find: `    TRENDS = await loadJson("data/trends.json?t=" + Date.now()).catch(() => null);
`,
    replace: `    campGate(REC);
    TRENDS = await loadJson("data/trends.json?t=" + Date.now()).catch(() => null);
`,
  },
  {
    file: "money.js",
    marker: "fork-camp.js",
    find: `from "./fishing.js";
`,
    replace: `from "./fishing.js";
import { campGate } from "./fork-camp.js"; // fork: camp stations
`,
  },
  {
    file: "money.js",
    marker: "campGate(rec)",
    find: `    REC = rec; ITEMS = REC.items; FISH = fish;
`,
    replace: `    campGate(rec);
    REC = rec; ITEMS = REC.items; FISH = fish;
`,
  },
  {
    // 6. "Prices updated" shows Blizzard's auction snapshot time (the oldest of the houses' Last-Modified), not the
    //    moment the bot downloaded it, which can be 10-40 minutes later.
    file: "scripts/fetch-prices.mjs",
    marker: "fork: snapshot time",
    find: `  const out = { updated: new Date().toISOString(), region: REGION.toUpperCase(),`,
    replace: `  const snapT = Object.values(factions).map(f => Date.parse(f.lastModified)).filter(Number.isFinite); // fork: snapshot time
  const out = { updated: new Date(snapT.length ? Math.min(...snapT) : Date.now()).toISOString(), region: REGION.toUpperCase(),`,
  },
  {
    // 7. The red "… only" / "QUEST" tags in sentence case, like the rest of the fork's theme (fork-theme.css) and
    //    the same tags on Craft or buy.
    file: "money.js",
    marker: "fork: sentence case",
    find: `return { short: \`\${n} only\`.toUpperCase(),`,
    replace: `return { short: \`\${n} only\` /* fork: sentence case */,`,
  },
  {
    file: "money.js",
    marker: `short: "Quest"`,
    find: `return { short: "QUEST",`,
    replace: `return { short: "Quest",`,
  },
  {
    // 8. The price bot also scans the Darkmoon Faire turn-in items (the animal parts aren't in recipes.json).
    file: "scripts/fetch-prices.mjs",
    marker: "fork: Darkmoon Faire",
    find: `  const wanted = new Set([...crateItems, ...Object.keys(recipes.items).map(Number), ...Object.keys(fishing.items).map(Number), ...WRIT_ITEM_IDS]);
`,
    replace: `  const wanted = new Set([...crateItems, ...Object.keys(recipes.items).map(Number), ...Object.keys(fishing.items).map(Number), ...WRIT_ITEM_IDS]);
  try { for (const t of JSON.parse(await readFile(new URL("../data/darkmoon.json", import.meta.url), "utf8")).turnins) wanted.add(t.item); } catch { /* no list */ } // fork: Darkmoon Faire turn-ins
`,
  },
  {
    // 9. Money making hides crafts under 1s profit by default (the author's default is 0). A saved 0 (or the old 10)
    //    moves to 1s once; after that whatever the player types is kept (mm:minProfitV3).
    file: "money.js",
    marker: "fork: 1s default",
    find: `  minProfit: (v => v === 10 && !store.get("mm:minProfitV2", false) ? 0 : v)(num(store.get("mm:minProfit", 0), 0)),`,
    replace: `  minProfit: (v => (v === 10 && !store.get("mm:minProfitV2", false)) || (v === 0 && !store.get("mm:minProfitV3", false)) ? 1 : v)(num(store.get("mm:minProfit", 1), 1)), // fork: 1s default`,
  },
  {
    file: "money.js",
    marker: `store.set("mm:minProfitV3", true)`,
    find: `  $("#minprofit").oninput = e => store.set("mm:minProfitV2", true) || set(`,
    replace: `  $("#minprofit").oninput = e => store.set("mm:minProfitV2", true) || store.set("mm:minProfitV3", true) || set(`,
  },
  {
    file: "money.html",
    marker: `id="minprofit" type="number" min="0" step="1" value="1"`,
    find: `<input id="minprofit" type="number" min="0" step="1" value="0">`,
    replace: `<input id="minprofit" type="number" min="0" step="1" value="1">`,
  },
  {
    // 21. Six spots (Azshara coast, Feralas Forgotten Coast, Jaguero Isle, Tanaris, Hinterlands coast, Bay of Storms)
    //     have Raw Summer Bass as a plain loot row in the Classic data, so it was counted all year. In December no
    //     house has a single Summer Bass listed or bought while Winter Squid has thousands: drop the off-season fish.
    file: "fishing.js",
    marker: "fork: off-season",
    find: `  const out = spot.fish.map(([id, n]) => [id, n]);`,
    replace: `  const off = seasonFish() === 13755 ? 13756 : 13755; // fork: off-season fish aren't caught
  const out = spot.fish.filter(([id]) => id !== off).map(([id, n]) => [id, n]);`,
  },
  {
    // 22. Forever-only fishing catches (fork-fish.js, data/fishing-extras.json): listed on matching spots with their
    //     AH price, not counted (no published drop rate). Chest contents need no code: tools/apply-fishing-fork.mjs
    //     puts them straight into data/fishing.json.
    file: "leveling.js",
    marker: "fork-fish.js",
    find: `from "./fork-camp.js"; // fork: camp stations
`,
    replace: `from "./fork-camp.js"; // fork: camp stations
import { extraCatches } from "./fork-fish.js"; // fork: Forever-only catches
`,
  },
  {
    file: "leveling.js",
    marker: "extraCatches(FISH, sp,",
    find: `<div class="meta">\${top}</div>\${(o => o.length ?`,
    replace: `<div class="meta">\${top}</div>\${extraCatches(FISH, sp, id => minPrice(BOOK0, id))}\${(o => o.length ?`,
  },
  {
    file: "money.js",
    marker: "fork-fish.js",
    find: `from "./fork-camp.js"; // fork: camp stations
`,
    replace: `from "./fork-camp.js"; // fork: camp stations
import { extraCatches } from "./fork-fish.js"; // fork: Forever-only catches
`,
  },
  {
    file: "money.js",
    marker: "extraCatches(FISH, sp,",
    find: `<div class="meta">\${top}</div>\${similar.length ?`,
    replace: `<div class="meta">\${top}</div>\${extraCatches(FISH, sp, id => minPrice(res.book, id))}\${similar.length ?`,
  },
  {
    // 25. Fishing schools (fork-fish.js, data/fishing-schools.json via tools/apply-fishing-fork.mjs): school spots are
    //     left out when "Fish schools" is off, and every school catch costs the time to reach the next school.
    file: "fishing.js",
    marker: "fork: schools",
    find: `import { minPrice } from "./common.js";
`,
    replace: `import { minPrice } from "./common.js";
import { schoolsOn } from "./fork-fish.js"; // fork: schools
`,
  },
  {
    file: "fishing.js",
    marker: "(!s.school || schoolsOn())",
    find: `return F.spots.filter(s => (!s.faction || s.faction === faction) && s.levels[0] <= level)`,
    replace: `return F.spots.filter(s => (!s.faction || s.faction === faction) && s.levels[0] <= level && (!s.school || schoolsOn()))`,
  },
  {
    file: "leveling.js",
    marker: "import { extraCatches, schoolTime }",
    find: `import { extraCatches } from "./fork-fish.js";`,
    replace: `import { extraCatches, schoolTime } from "./fork-fish.js";`,
  },
  {
    file: "leveling.js",
    marker: "cpp * schoolTime(sp)",
    find: `const casts = cpp / p, hours = casts * sec / 3600;`,
    replace: `const casts = cpp / p, hours = (casts * sec + cpp * schoolTime(sp)) / 3600; // fork: schools`,
  },
  {
    file: "money.js",
    marker: "import { extraCatches, schoolTime }",
    find: `import { extraCatches } from "./fork-fish.js";`,
    replace: `import { extraCatches, schoolTime } from "./fork-fish.js";`,
  },
  {
    file: "money.js",
    marker: "sec / p + schoolTime(sp)",
    find: `const catches = 3600 / sec * p * hours; // per day`,
    replace: `const catches = 3600 * hours / (sec / p + schoolTime(sp)); // per day (fork: + walking to the next school)`,
  },
  {
    // 23. The local preview proxies live price data from GitHub: this fork's NA PvE prices, not the author's EU PvP.
    file: "scripts/serve.mjs",
    marker: "Tokenclanker/wow-forever-favor/main",
    find: `const RAW = "https://raw.githubusercontent.com/AidVir/wow-forever-favor/main";`,
    replace: `const RAW = "https://raw.githubusercontent.com/Tokenclanker/wow-forever-favor/main"; // fork: NA PvE prices`,
  },
  {
    // 24. Container contents (Light Leather, gems, cloth from chests) are in spot.fish after tools/apply-fishing-fork.mjs,
    //     but they aren't fish: keep them out of the "fish" sets that "I gather my own → Fish" and cooking use.
    file: "money.js",
    marker: "fork: chest contents aren't fish",
    find: `for (const sp of FISH.spots) for (const [id] of sp.fish) FISHED.add(id);`,
    replace: `for (const sp of FISH.spots) for (const [id] of sp.fish) if (!(FISH.boxed || []).includes(id)) FISHED.add(id); // fork: chest contents aren't fish`,
  },
  {
    file: "leveling.js",
    marker: "fork: chest contents aren't fish",
    find: `FISH_IDS = new Set([...FISH.spots.flatMap(sp => sp.fish.map(f => f[0])), 13755, 13756]);`,
    replace: `FISH_IDS = new Set([...FISH.spots.flatMap(sp => sp.fish.map(f => f[0])).filter(id => !(FISH.boxed || []).includes(id)), 13755, 13756]); // fork: chest contents aren't fish`,
  },
  {
    // 26. Say where a school route's extra hours go (walking between schools) and that a school catch costs walking.
    file: "leveling.js",
    marker: "walking between schools",
    find: `\${Math.round(f.catches).toLocaleString("en-GB")} catches</small>`,
    replace: `\${Math.round(f.catches).toLocaleString("en-GB")} catches\${(w => w >= 1 / 60 ? \`, plus \${hrs(w)} walking between schools\` : "")(f.steps.reduce((a, st) => a + st.catches * schoolTime(st.sp) / 3600, 0))}</small>`,
  },
  {
    file: "money.js",
    marker: "best?.sp.school ? \" + walking",
    find: `fish a day at \${state.castSec} s a cast`,
    replace: `fish a day at \${state.castSec} s a cast\${best?.sp.school ? " + walking to the next school" : ""}`,
  },
  {
    // 27. School spots with the same catch but a different number of spawn points take different walking time: keep
    //     them in separate rows ("or N more" / "Same catch" only joins spots that really are the same).
    file: "money.js",
    marker: "sp.school?.points",
    find: `const k = sp.base + "|" + JSON.stringify(sp.fish) + "|" + sp.seasonal;`,
    replace: `const k = sp.base + "|" + JSON.stringify(sp.fish) + "|" + sp.seasonal + "|" + (sp.school?.points ?? ""); // fork: school density`,
  },
  {
    file: "fishing.js",
    marker: "x.school?.points",
    find: `const key = x => x.base + "|" + JSON.stringify(x.fish);`,
    replace: `const key = x => x.base + "|" + JSON.stringify(x.fish) + "|" + (x.school?.points ?? ""); // fork: school density`,
  },
  {
    // 28. The price bot also scans data/extra-scan.json: raid consumables the raid comp site prices (Juju Power, Juju
    //     Might) that no recipe, fishing spot or crate uses.
    file: "scripts/fetch-prices.mjs",
    marker: "fork: extra-scan",
    find: `// fork: Darkmoon Faire turn-ins
`,
    replace: `// fork: Darkmoon Faire turn-ins
  try { for (const id of JSON.parse(await readFile(new URL("../data/extra-scan.json", import.meta.url), "utf8")).items) wanted.add(id); } catch { /* no list */ } // fork: extra-scan
`,
  },
  {
    // 29. Money making: at most 100 crafts a day. Ranking by sales volume alone put crafts needing thousands a day on
    //     top (Dense Grinding Stone); more than ~100 isn't a realistic session, so profit per day uses at most that many.
    file: "money.js",
    marker: "MAX_CRAFTS_DAY",
    find: `const MAX_DEPTH = 200;        // never walk the order book for more than this many crafts
`,
    replace: `const MAX_DEPTH = 200;        // never walk the order book for more than this many crafts
const MAX_CRAFTS_DAY = 100;   // fork: most crafts a day we count; more isn't a realistic session
const MAX_GEAR_DAY = 20;      // fork: gear, weapons, bags and devices don't stack: bag space and long casts limit them
const NO_STACK = /Robes|Vests|Gauntlets|Chestguards|Gloves|Boots|Shoes|Legguards|Belts|Leggings|Cloaks|Hoods|Spaulders|Helmets|Pauldrons|Bracers|Shirts|Headgear|Weapons|Maces|Swords|Axes|Daggers|Polearms|Staves|Wands|Fist|Thrown|Off-Hands|Shields|Bags|Quivers|Pouches|Relics|Occasion|Rods|^Devices$|Gadgets|Pets/; // fork: recipe categories (camping kits stack to 20, Wowhead Forever)
`,
  },
  {
    file: "money.js",
    marker: "MAX_GEAR_DAY : MAX_CRAFTS_DAY, toVendor",
    find: `let crafts = toVendor ? VENDOR_CRAFTS : perDay * share / r.qty;`,
    replace: `let crafts = Math.min(NO_STACK.test(r.cat || "") ? MAX_GEAR_DAY : MAX_CRAFTS_DAY, toVendor ? VENDOR_CRAFTS : perDay * share / r.qty); // fork: at most 100 a day (20 that don't stack)`,
  },
  {
    file: "money.js",
    marker: "(the most we count)",
    find: `<li>Crafts per day<b>\${rate(e.crafts)}</b></li>\`;`,
    replace: `<li>Crafts per day\${e.crafts >= (NO_STACK.test(r.cat || "") ? MAX_GEAR_DAY : MAX_CRAFTS_DAY) ? (NO_STACK.test(r.cat || "") ? " (the most we count: it doesn't stack)" : " (the most we count)") : ""}<b>\${rate(e.crafts)}</b></li>\`;`,
  },
  {
    file: "money.html",
    marker: "at most 100 crafts a day",
    find: `<p><b>You sell per day</b> = sales per day × your share.`,
    replace: `<p><b>You sell per day</b> = sales per day × your share, at most 100 crafts a day (more isn't a realistic session), or 20 for gear, weapons, bags and devices, which don't stack and fill your bags.`,
  },
  {
    // 30. Show the gold a day's crafts tie up (materials at the depth bought, plus deposits) under "You sell / day",
    //     so a big stake on an undercuttable market is visible. No fixed gold limit: some single crafts cost hundreds.
    file: "money.js",
    marker: "tied up</small>",
    find: "<small>${rate(e.crafts)} craft${e.crafts === 1 ? \"\" : \"s\"} · ${dur(e.crafts * e.secs)}</small></td>",
    replace: "${r.qty > 1 ? `<small>${rate(e.crafts)} craft${e.crafts === 1 ? \"\" : \"s\"} · ${dur(e.crafts * e.secs)}</small>` : `<small>${dur(e.crafts * e.secs)} of crafting</small>`}<small title=\"Materials for a day's crafts plus AH deposits: gold you have out until they sell\">${(g => `${g < 1 ? \"under \" : \"\"}<span class=\"g\">${Math.max(1, Math.round(g)).toLocaleString(\"en-GB\")}<i>g</i></span>`)((e.cost + (e.toVendor ? 0 : (e.deposit || 0) * r.qty)) * e.crafts / 10000)} tied up</small></td>",
  },
  {
    // 31. Pattern payback: how many crafts the pattern's price takes to earn back, under the pattern cost in the row
    //     (the details already say "pays back after N crafts").
    file: "money.js",
    marker: "pays back in ",
    find: `"pattern " + gold(e.pat.cost, { short: true })}</span>`,
    replace: `"pattern " + gold(e.pat.cost, { short: true })}</span>\${!e.pat.unknown && e.pat.cost > 0 && e.profit > 0 ? (n => \` · <span class="payback">pays back in \${n0(n)} craft\${n === 1 ? "" : "s"}</span>\`)(Math.ceil(e.pat.cost / e.profit)) : ""}`,
  },
  {
    // 32. Money making rows in plain words: the line under "You get each" says what today's price is ("listed at",
    //     "avg sale") instead of "you get · sold avg", and Market spells out the days of supply on its own line.
    file: "money.js",
    marker: "avg sale ",
    find: `\`you get · \${e.st.avg != null && e.minList != null && e.st.avg < e.minList ? "sold avg" : e.minList != null ? "listed" : "sold avg"} \${gold(e.today)}\``,
    replace: `\`\${e.st.avg != null && e.minList != null && e.st.avg < e.minList ? "avg sale " : e.minList != null ? "listed at " : "avg sale "}\${gold(e.today)}\``,
  },
  {
    file: "money.js",
    marker: "of supply</small>",
    find: `<small>\${n0(e.nListed)} listed\${e.supplyDays != null && e.nListed ? \` · \${rate(e.supplyDays)} d\` : ""}</small>`,
    replace: `<small>\${n0(e.nListed)} listed</small>\${e.supplyDays != null && e.nListed ? \`<small>\${rate(e.supplyDays)} day\${e.supplyDays === 1 ? "" : "s"} of supply</small>\` : ""}`,
  },
  {
    // 33. Money making summary: the "Sales history" tile (hours of snapshots; the note under it already warns when
    //     short) becomes the best craft that ties up under 500g a day, for players who don't want a big stake.
    file: "money.js",
    marker: "LOW_STAKE",
    find: `  const profitable = rows.filter(e => e.profit > 0).length;
`,
    replace: `  const profitable = rows.filter(e => e.profit > 0).length;
  const LOW_STAKE = 500 * 10000; // fork: the "small stake" tile: gold a day's crafts tie up, at most this
  const stake = e => (e.cost + (e.toVendor ? 0 : (e.deposit || 0) * e.r.qty)) * e.crafts;
  const small = rows.find(e => e.profit > 0 && stake(e) <= LOW_STAKE);
`,
  },
  {
    file: "money.js",
    marker: "Best with under 500g tied up</span>",
    find: `    <div><span class="eyebrow">Sales history</span><b>\${SALES ? \`\${sales.hours < 10 ? sales.hours.toFixed(1) : Math.round(sales.hours)} h\` : "—"}</b><small>\${sales.ok ? "measured sales per day" : \`guessing until \${MIN_HOURS} h\`}</small></div>\`;`,
    replace: `    <div><span class="eyebrow">Best with under 500g tied up</span><b>\${small ? (state.sort === "daily" ? pl(small.daily) : state.sort === "craft" ? pl(small.profit) : pct(small.margin)) : "—"}</b><small>\${small ? \`\${esc(small.r.name)} · \${Math.max(1, Math.round(stake(small) / 10000)).toLocaleString("en-GB")}g tied up\${small.pat && !small.pat.unknown && small.pat.cost > 0 ? \`, pattern \${gold(small.pat.cost, { short: true })}\` : ""}\` : "nothing profitable with a small stake"}</small></div>\`;`,
  },

  {
    // 34. Fish schools and wreckage are modelled since fork-fish.js: the footnotes no longer say they aren't.
    file: "index.html",
    marker: "Fish schools and floating wreckage count",
    find: `Schools (pools) aren't modelled.`,
    replace: `Fish schools and floating wreckage count when "Fish schools and wreckage" is ticked (school loot from Classic server data, spawn points per zone from moonwell.su; the seconds to the next school is your estimate).`,
  },
  {
    file: "money.html",
    marker: "Fish schools and floating wreckage count",
    find: `Schools (pools), Forever's fishing camp objects and travel time aren't modelled.`,
    replace: `Fish schools and floating wreckage count when "Fish schools and wreckage" is ticked (school loot from Classic server data, spawn points per zone from moonwell.su; the seconds to the next school is your estimate). Forever's fishing camp objects and travel between zones aren't modelled.`,
  },
  {
    // 35. Leveling summary, Steps: "97s more than 'Most profit' (16 steps)" didn't say what was more. Now it says the
    //     other route nets that much more, in that many steps.
    file: "leveling.js",
    marker: "nets as much as",
    find: `: vsProfit ? (vsProfit.extra > 0 ? \`\${gold(vsProfit.extra)} more than\` : "no dearer than") + \` "Most profit" (\${vsProfit.steps} steps)\` : "fewer, longer steps"}`,
    replace: `: vsProfit ? (vsProfit.extra > 0 ? \`"Most profit" nets \${gold(vsProfit.extra)} more, in \${vsProfit.steps} steps\` : \`nets as much as "Most profit" (\${vsProfit.steps} steps)\`) : "fewer, longer steps"}`,
  },
  {
    // 36. Leveling: buying an intermediate (a bolt, a cured hide, a grinding stone) vs crafting it counted the
    //     "Time per craft" setting, 5s by default, so routes bought them even when crafting from the raw
    //     material saved silver (players with two crafting professions buy the cloth either way). Now a fixed 50c
    //     a craft. Measured 1-300 NA Horde 2026-12-15: Tailoring nets +8g (all bolts made), Engineering +20g,
    //     Leatherworking and Blacksmithing +1-2g, steps about the same.
    file: "leveling.js",
    marker: "fork: intermediates cost 50c",
    find: `const INTERMEDIATE_MIN = 100; // copper: least an intermediate craft "costs" when deciding buy vs craft`,
    replace: `const INTERMEDIATE_MIN = 50; // copper: what an intermediate craft "costs" when deciding buy vs craft (fork: intermediates cost 50c, not Time per craft)`,
  },
  {
    file: "leveling.js",
    marker: "fork: a bolt is crafted when it saves 50c",
    find: `  // Buying a reagent vs crafting it (a bolt from cloth) always counts the time per craft, in every mode, and at
  // least INTERMEDIATE_MIN: a craft that saves a copper over buying isn't worth the clicks. Skill-up steps that
  // craft bolts are separate and unaffected.
  const craftTime = Math.max(INTERMEDIATE_MIN, Math.max(0, Number(state.time) || 0) * 100);`,
    replace: `  // Buying a reagent vs crafting it (a bolt from cloth) counts INTERMEDIATE_MIN a craft, in every mode: a craft
  // that saves a copper over buying isn't worth the clicks. Skill-up steps that craft bolts are separate and unaffected.
  const craftTime = INTERMEDIATE_MIN; // fork: a bolt is crafted when it saves 50c over buying it; Time per craft (5s by default) made every route buy bolts, cured hides and grinding stones`,
  },
  {
    file: "index.html",
    marker: "Materials you can make\": a bolt",
    find: `Time per craft makes the route prefer fewer crafts, and buy a reagent like a bolt instead of crafting it when crafting saves less than that. "Least gold" ignores it.`,
    replace: `Time per craft makes the route prefer fewer crafts ("Least gold" ignores it). "Materials you can make": a bolt, cured hide or grinding stone is crafted from its raw material whenever that saves at least 50c (save gold), or bought ready-made unless crafting saves more than your Time per craft (save time).`,
  },
  {
    // 37. Leveling: "Materials you can make" (More options): make bolts, cured hides, grinding stones when that saves
    //     50c (default, patch 36), or buy them ready-made unless crafting saves more than Time per craft (the
    //     original rule). Saved as lv:makeOwn and in shared links as mk.
    file: "leveling.js",
    marker: `makeOwn: store.get`,
    find: `  time: store.get("lv:time", 5),
`,
    replace: `  time: store.get("lv:time", 5),
  makeOwn: store.get("lv:makeOwn", true) !== false, // fork: craft bolts, cured hides… when that saves gold (false: buy them, counting Time per craft)
`,
  },
  {
    file: "leveling.js",
    marker: `state.makeOwn ? INTERMEDIATE_MIN`,
    find: `  const craftTime = INTERMEDIATE_MIN; // fork: a bolt is crafted when it saves 50c over buying it; Time per craft (5s by default) made every route buy bolts, cured hides and grinding stones`,
    replace: `  const craftTime = state.makeOwn ? INTERMEDIATE_MIN : Math.max(100, Math.max(0, Number(state.time) || 0) * 100); // fork: a bolt is crafted when it saves 50c ("Materials you can make": make them), or bought unless crafting saves more than Time per craft (buy them)`,
  },
  {
    file: "leveling.js",
    marker: `$("#makeOwn").onchange`,
    find: `  $("#time").oninput = e => set("time", Math.max(0, Number(e.target.value) || 0));
`,
    replace: `  $("#time").oninput = e => set("time", Math.max(0, Number(e.target.value) || 0));
  $("#makeOwn").onchange = e => set("makeOwn", e.target.value === "make"); // fork
`,
  },
  {
    file: "leveling.js",
    marker: `$("#makeOwn").value =`,
    find: `$("#time").value = state.time; `,
    replace: `$("#time").value = state.time; $("#makeOwn").value = state.makeOwn ? "make" : "buy"; `,
  },
  {
    file: "leveling.js",
    marker: "mk: +state.makeOwn",
    find: "ot: state.otOn ? state.otPts : 0, de: state.de });",
    replace: "ot: state.otOn ? state.otPts : 0, de: state.de, mk: +state.makeOwn });",
  },
  {
    file: "leveling.js",
    marker: `put("makeOwn", bool("mk"))`,
    find: `put("level", num("lvl", 1, 60)); put("time", num("t", 0, 1e6, false));`,
    replace: `put("level", num("lvl", 1, 60)); put("time", num("t", 0, 1e6, false)); put("makeOwn", bool("mk"));`,
  },
  {
    file: "index.html",
    marker: `id="makeOwn"`,
    find: `<div class="ctl ctl-num"><label for="time">Time per craft (silver)</label><input id="time" type="number" min="0" step="1" value="5" aria-describedby="time-help"></div>`,
    replace: `<div class="ctl ctl-num"><label for="time">Time per craft (silver)</label><input id="time" type="number" min="0" step="1" value="5" aria-describedby="time-help"></div>
        <div class="ctl"><label for="makeOwn">Materials you can make</label><select id="makeOwn" aria-describedby="time-help"><option value="make">Make them to save gold</option><option value="buy">Buy them to save time</option></select></div>`,
  },
  {
    // 38-41. Craftsman's Writs after the 2026-12-08 hotfix: one-time quests, 175/225/300 reputation, Coin Pouch up to
    //     1g / 2g 50s / 6g. Reputation × the Diplomat legacy talent (+2% a rank). Route ticks never clear, a
    //     "Most gold in 30 min / 1 hour" goal (fork-writ-gold.js), pouch gold in the route summary and rows.
    file: "data/writs.js",
    marker: "WRIT_REP_BASE",
    find: "export const WRIT_REP = { Journeyman: 175, Expert: 225, Artisan: 300 }; // Blizzard hotfix notes, December 8, 2026",
    replace: "// fork: times the Diplomat legacy talent (+2% reputation a rank, 5 ranks), saved as \"wff:diplomat\" by fork-writs.js.\nexport const DIPLOMAT_RANK = (() => { try { return Math.max(0, Math.min(5, Number(JSON.parse(globalThis.localStorage?.getItem(\"wff:diplomat\") ?? \"0\")) || 0)); } catch { return 0; } })();\nexport const WRIT_REP_BASE = { Journeyman: 175, Expert: 225, Artisan: 300 }; // Blizzard hotfix notes, December 8, 2026\nexport const WRIT_REP = Object.fromEntries(Object.entries(WRIT_REP_BASE).map(([k, v]) => [k, Math.round(v * (1 + 0.02 * DIPLOMAT_RANK))]));",
  },
  {
    file: "writ-route.js",
    marker: "fork-writ-gold.js",
    find: "import { WRITS, WRIT_LEVEL } from \"./data/writs.js\";",
    replace: "import { WRITS, WRIT_LEVEL } from \"./data/writs.js\";\nimport { planGold, pouch, pouchTile } from \"./fork-writ-gold.js\"; // fork: Coin Pouch gold, \"Most gold in N minutes\"",
  },
  {
    file: "writ-route.js",
    marker: `S.goal < 0 ? planGold : planRoute`,
    find: `route = planRoute(net, cands, { start, goal: S.goal, perSec, hearth });`,
    replace: `route = (S.goal < 0 ? planGold : planRoute)(net, cands, { start, goal: S.goal, perSec, hearth }); // fork: a negative goal = most gold in that many minutes`,
  },
  {
    file: "writ-route.js",
    marker: `\${pouchTile(route)}`,
    find: `<div><span class="eyebrow">Cost</span><b>\${gold(route.cost)}</b><small>\${gold(route.cost / route.rep * 100)} per 100 rep</small></div>`,
    replace: `<div><span class="eyebrow">Cost</span><b>\${gold(route.cost)}</b><small>\${gold(route.cost / route.rep * 100)} per 100 rep</small></div>
      \${pouchTile(route)}`,
  },
  {
    file: "writ-route.js",
    marker: `rep · pouch ~`,
    find: `<span class="tier t-\${c.w.rank.toLowerCase()}">\${c.w.rank}</span> · \${c.rep} rep · `,
    replace: `<span class="tier t-\${c.w.rank.toLowerCase()}">\${c.w.rank}</span> · \${c.rep} rep · pouch ~\${gold(pouch(c.w.rank))} · `,
  },
  {
    file: "writ-route.js",
    marker: `Route kept from your first tick.`,
    find: `Route kept from your first tick today.`,
    replace: `Route kept from your first tick.`,
  },
  {
    file: "writ-route.js",
    marker: `writ done"></label>`,
    find: `aria-label="\${esc(name(c.w.item))} writ done today"></label>`,
    replace: `aria-label="\${esc(name(c.w.item))} writ done"></label>`,
  },
  {
    file: "writs.html",
    marker: `<h2 id="routeHead">Writ route</h2>`,
    find: `        <h2 id="routeHead">Daily route</h2>
        <p>The cheapest writs to hand in today, in the order that takes the least time.</p>`,
    replace: `        <h2 id="routeHead">Writ route</h2>
        <p>Writs you haven't done yet, in the order that takes the least time: the cheapest way to a reputation goal, or the most gold in 30 minutes or an hour.</p>`,
  },
  {
    file: "writs.html",
    marker: "Most gold in 30 min",
    find: "<div class=\"ctl\"><label for=\"rtGoal\">Reputation goal</label><select id=\"rtGoal\"><option>300</option>",
    replace: "<div class=\"ctl\"><label for=\"rtGoal\">Goal</label><select id=\"rtGoal\"><option value=\"-30\">Most gold in 30 min</option><option value=\"-60\">Most gold in 1 hour</option><option>300</option>",
  },
  {
    file: "writs.html",
    marker: `<b>Most gold.</b>`,
    find: `<p><b>Time is an estimate.</b>`,
    replace: `<p><b>Most gold.</b> "Most gold in 30 min" or "1 hour" picks writs whose Coin Pouch is worth more than they cost, and fits as much pouch gold minus cost as it can into that time, travel and hand-ins included. Since the 8 December hotfix a pouch pays up to 1g (Journeyman), 2g 50s (Expert) or 6g (Artisan); the route counts 87% of that, the average of the first 21 pouches we saw (an estimate). Its 30 minutes or an hour count travel and hand-ins only, not shopping or crafting before you leave, and "An hour is worth" isn't used. With "I already have them" the writs' own prices aren't counted: choose "Buy them on the AH" unless you really hold them.</p>
    <p><b>Time is an estimate.</b>`,
  },
  {
    file: "writs.html",
    marker: "into \"Mark writs you've done\" below the route",
    find: "Did some before using this page? Press \"mark done\" on them in the table.",
    replace: "Did some before using this page? Press \"mark done\" on them in the table, or paste a check-script code or chat log into \"Mark writs you've done\" below the route to tick many at once.",
  },
  {
    file: "writs.html",
    marker: "Coin Pouch of up to 1g",
    find: "(raised December 8, 2026) with the Azeroth Commerce Authority (Alliance) or Durotar Supply and Logistics (Horde), plus up to 1g, 2g 50s or 6g in coin. The costs here don't subtract that coin.",
    replace: "(raised December 8, 2026; the Diplomat legacy talent adds 2% a rank) with the Azeroth Commerce Authority (Alliance) or Durotar Supply and Logistics (Horde), plus a Coin Pouch of up to 1g, 2g 50s or 6g. The writ costs here don't subtract it; the route's \"Gold after pouches\" tile and the \"Most gold\" goals do, at an estimated 87% of the cap (from 21 pouches).",
  },
  {
    // (moved) 42. Writs after the hotfix, review fixes: no "today"/"Daily route" wording left, a clear warning when "Most
    // (moved)     gold" runs with "I already have them", an empty-route message for the gold goals, time label.
    file: "writs.js",
    marker: `receipts are for reputation beyond your writs`,
    find: `Do the day's writs first: the Daily route above is usually cheaper, and receipts are for reputation beyond it.`,
    replace: `Do your writs first: the Writ route above is usually cheaper, and receipts are for reputation beyond your writs.`,
  },
  {
    file: "writ-route.js",
    marker: `has a Coin Pouch worth more than it costs`,
    find: `"No route: no writ with a known turn-in can be priced with these settings."`,
    replace: `S.goal < 0 ? "No route: no writ you haven't done has a Coin Pouch worth more than it costs right now." : "No route: no writ with a known turn-in can be priced with these settings."`,
  },
  {
    file: "writ-route.js",
    marker: `writs' own prices aren't counted`,
    find: `const own1 = own === "have" ? \`<p class="hint">This assumes you hold every writ below.`,
    replace: `const own1 = own === "have" && S.goal < 0 ? \`<p class="warn">"I already have them" is set, so the writs' own prices aren't counted: the gold after pouches is only right if you hold every writ below. Set Writs to "Buy them on the AH" at the top to plan with buying them.</p>\` : own === "have" ? \`<p class="hint">This assumes you hold every writ below.`,
  },
  {
    file: "writ-route.js",
    marker: `Travel and hand-ins (est.)`,
    find: `<div><span class="eyebrow">Time (estimate)</span>`,
    replace: `<div><span class="eyebrow">\${S.goal < 0 ? "Travel and hand-ins (est.)" : "Time (estimate)"}</span>`,
  },
  {
    // 43. Luremaster (Legacy talent: 25% / 50% chance of an extra fish while a lure is active), set next to the pole by
    //     fork.js and counted by fork-fish.js: a lure option's catch is worth the extra fish, the route's fish counts
    //     include them, the link carries the rank ("lm"). Skill-ups are unchanged (they count catches, not fish).
    file: "leveling.js",
    marker: 'lureExtra, lureNote',
    find: 'import { extraCatches, schoolTime } from "./fork-fish.js"; // fork: Forever-only catches\n',
    replace: 'import { extraCatches, schoolTime } from "./fork-fish.js"; // fork: Forever-only catches\nimport { lureYield, lureExtra, lureNote, luremaster, setLuremaster } from "./fork-fish.js"; // fork: Luremaster\n',
  },
  {
    file: "leveling.js",
    marker: 'lureExtra(FISH, yields.get(sp)',
    find: 'value: cpp * perCatch.get(sp), lure:',
    replace: 'value: cpp * (perCatch.get(sp) + lureExtra(FISH, yields.get(sp), o.lure, id => unit(id) + bonus(id))), lure:',
  },
  {
    file: "leveling.js",
    marker: 'lureYield(FISH, yields.get(best.sp)',
    find: 'for (const [id, n] of yields.get(best.sp)) if (cookLeft.has(id))',
    replace: 'for (const [id, n] of lureYield(FISH, yields.get(best.sp), best.o.lure)) if (cookLeft.has(id))',
  },
  {
    file: "leveling.js",
    marker: 'lureYield(FISH, yields.get(st.sp)',
    find: 'for (const [id, n] of yields.get(st.sp)) { const u',
    replace: 'for (const [id, n] of lureYield(FISH, yields.get(st.sp), st.o.lure)) { const u',
  },
  {
    file: "leveling.js",
    marker: '(+${st.o.bonus}${lureNote()})',
    find: '(+${st.o.bonus})</span>',
    replace: '(+${st.o.bonus}${lureNote()})</span>',
  },
  {
    file: "leveling.js",
    marker: 'q.set("lm", luremaster())',
    find: 'q.set("cook", +state.cookCatch); }',
    replace: 'q.set("cook", +state.cookCatch); q.set("lm", luremaster()); }',
  },
  {
    file: "leveling.js",
    marker: 'setLuremaster(num("lm"',
    find: 'put("cookCatch", bool("cook"));',
    replace: 'put("cookCatch", bool("cook")); if (has("lm")) setLuremaster(num("lm", 0, 2));',
  },
  {
    file: "money.js",
    marker: 'lureYield, lureNote',
    find: 'import { extraCatches, schoolTime } from "./fork-fish.js"; // fork: Forever-only catches\n',
    replace: 'import { extraCatches, schoolTime } from "./fork-fish.js"; // fork: Forever-only catches\nimport { lureYield, lureNote } from "./fork-fish.js"; // fork: Luremaster\n',
  },
  {
    file: "money.js",
    marker: 'sell(lureYield(FISH, yieldPer, o.lure)',
    find: 'const { items, gross } = sell(yieldPer, catches, state.fishUse);',
    replace: 'const { items, gross } = sell(lureYield(FISH, yieldPer, o.lure), catches, state.fishUse);',
  },
  {
    file: "money.js",
    marker: 'lureYield(FISH, yieldPer, best.o.lure)',
    find: 'sell(yieldPer, best.catches, m)',
    replace: 'sell(lureYield(FISH, yieldPer, best.o.lure), best.catches, m)',
  },
  {
    file: "money.js",
    marker: '(+${e.o.bonus}${lureNote()})',
    find: '(+${e.o.bonus})</span>',
    replace: '(+${e.o.bonus}${lureNote()})</span>',
  },
  {
    file: "money.html",
    marker: 'extra fish from Luremaster',
    find: 'For each spot the best lure is picked: it counts only when the extra catches pay for it.',
    replace: 'For each spot the best lure is picked: it counts only when the extra catches pay for it, plus the extra fish from Luremaster if you set that Legacy talent next to the pole (on 25% or 50% of catches: the whole catch again at schools, wreckage and debris, elsewhere one more fish from that water\'s mix).',
  },
  {
    file: "index.html",
    marker: 'With the Luremaster Legacy talent',
    find: 'about 1,280 catches for 1–300.</p>',
    replace: 'about 1,280 catches for 1–300. With the Luremaster Legacy talent (set next to the pole), a lure also gives an extra on 25% or 50% of catches (the whole catch again at schools, wreckage and debris, elsewhere one more fish from that water\'s mix); it adds no skill-ups.</p>',
  },
  {
    // 44. Luremaster at schools, wreckage and debris repeats the whole catch (players' report), so spotYield marks
    //     school spots' yield (fork-fish.js lureYield / lureExtra read it).
    file: "fishing.js",
    marker: 'out.school = !!spot.school',
    find: '    if (hit) hit[1] += spot.seasonal; else out.push([id, spot.seasonal]);\n  }\n  return out;',
    replace: '    if (hit) hit[1] += spot.seasonal; else out.push([id, spot.seasonal]);\n  }\n  out.school = !!spot.school; // fork: Luremaster repeats a school catch\n  return out;',
  },
  {
    // 45. Money making: "Copy for Auctionator" in a craft's expanded view (fork-money.js): the AH items for the
    //     day's crafts, sub-craft reagents and an AH pattern included.
    file: "money.js",
    marker: 'aucShop, aucClick',
    find: 'import { lureYield, lureNote } from "./fork-fish.js"; // fork: Luremaster\n',
    replace: 'import { lureYield, lureNote } from "./fork-fish.js"; // fork: Luremaster\nimport { aucShop, aucClick } from "./fork-money.js"; // fork: Auctionator list per craft\n',
  },
  {
    file: "money.js",
    marker: "</ul>${aucShop(e, ITEMS)}\n        <h3>Time per craft</h3>",
    find: "<li class=\"muted\"><span>Top listings only</span><b>${gold(e.top.cost)}</b></li>` : \"\"}</ul>\n        <h3>Time per craft</h3>",
    replace: "<li class=\"muted\"><span>Top listings only</span><b>${gold(e.top.cost)}</b></li>` : \"\"}</ul>${aucShop(e, ITEMS)}\n        <h3>Time per craft</h3>",
  },
  {
    file: "money.js",
    marker: 'if (aucClick(e)) return;',
    find: '$("#rows").onclick = e => { if (e.target.closest("a")) return;',
    replace: '$("#rows").onclick = e => { if (e.target.closest("a")) return; if (aucClick(e)) return;',
  },
  {
    // 46. money.html explains the Auctionator button (patch 45)
    file: "money.html",
    marker: '<p><b>Copy for Auctionator.</b>',
    find: '    <p><b>Faction patterns.</b>',
    replace: '    <p><b>Copy for Auctionator.</b> A craft\'s details have a button that copies its AH items as an Auctionator shopping list, in the amounts for the crafts per day the row is priced for: reagents, what goes into parts you craft yourself, and the pattern when it comes from the AH (delete it from the list if you know it). Vendor items aren\'t included. In game: Auctionator\'s Shopping tab, Import, paste.</p>\n    <p><b>Faction patterns.</b>',
  },
  {
    // 47. Money making: "Gold to craft with" (mm:budget, 0 = no limit). Each craft's day is cut to what fits in it
    //     (materials walked down the order book plus AH deposits), so profit per day, "tied up" and the Auctionator
    //     list (patch 45) follow it; a craft whose single craft costs more is hidden. Patterns aren't counted.
    file: "money.js",
    marker: 'budget: Math.max(0, num(store.get("mm:budget"',
    find: '  share: (v => [0.1, 0.25, 0.5, 0.75, 1].includes(v) ? v : 0.5)(store.get("mm:share", 0.5)),\n',
    replace: '  share: (v => [0.1, 0.25, 0.5, 0.75, 1].includes(v) ? v : 0.5)(store.get("mm:share", 0.5)),\n  budget: Math.max(0, num(store.get("mm:budget", 0), 0)), // fork: gold to craft with a day, 0 = no limit\n',
  },
  {
    file: "money.js",
    marker: "let budgetCap = null, overBudget = false; // fork: gold to craft with",
    find: "  const cost = deep.cost / n;\n  const secs = craftSecs(r, deep.parts, n), time = timeCost(secs);",
    replace: "  let budgetCap = null, overBudget = false; // fork: gold to craft with: cut the day to what the budget buys (materials + deposits)\n  if (state.budget > 0) {\n    const dep = toVendor ? 0 : deposit * r.qty;\n    const fits = m => { const d = m === 1 ? top : reagentCost(r, m, env); return d && d.cost + dep * m <= state.budget * 10000 ? d : null; };\n    if (!fits(1)) overBudget = true; // hidden after the loss / low / risky filters, so those keep their counts\n    else if (!fits(n)) {\n      let lo = 1, hi = n;\n      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fits(m)) lo = m; else hi = m; }\n      n = budgetCap = lo; deep = fits(lo); crafts = Math.min(crafts, lo);\n    }\n  }\n  const cost = deep.cost / n;\n  const secs = craftSecs(r, deep.parts, n), time = timeCost(secs);",
  },
  {
    file: "money.js",
    marker: '["budget", "info", `Your ${n0(state.budget)}g',
    find: '  const risky = flags.some(f => f[1] === "risk");\n',
    replace: '  if (budgetCap != null) flags.push(["budget", "info", `Your ${n0(state.budget)}g covers ${budgetCap} craft${budgetCap === 1 ? "" : "s"} a day of this`]);\n  const risky = flags.some(f => f[1] === "risk");\n',
  },
  {
    file: "money.js",
    marker: 'risky: 0, low: 0, loss: 0, budget: 0 };',
    find: 'risky: 0, low: 0, loss: 0 };',
    replace: 'risky: 0, low: 0, loss: 0, budget: 0 };',
  },
  {
    file: "money.js",
    marker: 'cost more than your ${n0(state.budget)}g',
    find: '  if (hidden.risky) h.push(`${hidden.risky} unreliable markets`);\n',
    replace: '  if (hidden.risky) h.push(`${hidden.risky} unreliable markets`);\n  if (hidden.budget) h.push(`${hidden.budget} cost more than your ${n0(state.budget)}g for one craft`);\n',
  },
  {
    file: "money.js",
    marker: '<span class="eyebrow">Gold to craft with</span>',
    find: '    <div><span class="eyebrow">Best with under 500g tied up</span>',
    replace: '    ${state.budget > 0 ? `<div><span class="eyebrow">Gold to craft with</span><b>${n0(state.budget)}g</b><small>${best ? `${esc(best.r.name)} uses ${Math.max(1, Math.round(stake(best) / 10000)).toLocaleString("en-GB")}g of it` : "nothing profitable within it"}</small></div>` : ""}<div${state.budget > 0 ? " hidden" : ""}><span class="eyebrow">Best with under 500g tied up</span>',
  },
  {
    file: "money.js",
    marker: '$("#budget").oninput',
    find: '  $("#share").onchange = e => set("share", Number(e.target.value));\n',
    replace: '  $("#share").onchange = e => set("share", Number(e.target.value));\n  $("#budget").oninput = e => set("budget", Math.max(0, Number(e.target.value) || 0));\n',
  },
  {
    file: "money.js",
    marker: '$("#budget").value = state.budget',
    find: '    $("#share").value = String(state.share);\n',
    replace: '    $("#share").value = String(state.share);\n    $("#budget").value = state.budget || "";\n',
  },
  {
    file: "money.html",
    marker: 'id="budget"',
    find: '          <option value="1">100% (only seller)</option>\n        </select>\n      </div>\n',
    replace: '          <option value="1">100% (only seller)</option>\n        </select>\n      </div>\n      <div class="ctl">\n        <label for="budget">Gold to craft with</label>\n        <input id="budget" type="number" min="0" step="50" inputmode="numeric" placeholder="No limit" aria-describedby="budget-help">\n      </div>\n',
  },
  {
    file: "money.html",
    marker: "id=\"budget-help\"",
    find: "0 ignores time.</p>\n",
    replace: "0 ignores time.</p>\n    <p class=\"hint\" id=\"budget-help\">Gold to craft with: each craft's day of materials and deposits is cut to fit it, and its profit, gold tied up and Auctionator list follow. Empty means no limit.</p>\n",
  },
  {
    file: "money.html",
    marker: '<p><b>Gold to craft with.</b>',
    find: '    <p><b>Faction patterns.</b>',
    replace: '    <p><b>Gold to craft with.</b> When set, each craft is planned for as many crafts a day as that gold buys: its materials (walked down the order book, so the cheapest listings first) plus the AH deposits. Fewer crafts can make each one cheaper, so the profit per craft can rise while the profit per day falls. Crafts whose single craft costs more are hidden and counted below the list. Each row is fitted on its own, not split across several crafts, and patterns aren\'t counted.</p>\n    <p><b>Faction patterns.</b>',
  },
  {
    file: "money.js",
    marker: 'flags, risky, supplyCap, overBudget };',
    find: 'flags, risky, supplyCap };',
    replace: 'flags, risky, supplyCap, overBudget };',
  },
  {
    file: "money.js",
    marker: 'if (e.overBudget) { hidden.budget++; continue; }',
    find: '    if (e.risky && !state.risky) { hidden.risky++; continue; }\n',
    replace: '    if (e.risky && !state.risky) { hidden.risky++; continue; }\n    if (e.overBudget) { hidden.budget++; continue; } // fork: gold to craft with\n',
  },
  {
    // 48. Bartering (Legacy talent, 5% / 10% off all vendor prices): fork-barter.js lowers recipes.json and
    //     fishing.json vendor buy prices as they load, for every page; the setting is added by fork.js.
    file: "common.js",
    marker: 'import { applyBartering } from "./fork-barter.js";',
    find: '// Shared helpers for all pages.\n',
    replace: '// Shared helpers for all pages.\nimport { applyBartering } from "./fork-barter.js"; // fork: Bartering (Legacy) lowers vendor prices\n',
  },
  {
    file: "common.js",
    marker: 'applyBartering(j)',
    find: '  if (!r.ok) throw new Error(path + " " + r.status);\n  return r.json();\n}',
    replace: '  if (!r.ok) throw new Error(path + " " + r.status);\n  const j = await r.json();\n  return /^data\\/(recipes|fishing)\\.json/.test(path) ? applyBartering(j) : j; // fork: Bartering\n}',
  },
  {
    // 49. Money making: "I gather my own" removed (hidden, never counted); Blackwater stays under Reagents.
    file: "money.js",
    marker: "own: new Set(), // fork: \"I gather my own\" removed",
    find: "  own: new Set(store.get(\"mm:own\", [])),\n",
    replace: "  own: new Set(), // fork: \"I gather my own\" removed (the user does that math himself); controls hidden in money.html\n",
  },
  {
    file: "money.html",
    marker: "<fieldset class=\"ctl profs mm-own\" hidden>",
    find: "<fieldset class=\"ctl profs mm-own\">",
    replace: "<fieldset class=\"ctl profs mm-own\" hidden>",
  },
  {
    file: "money.html",
    marker: "<div class=\"ctl ctl-wide\" hidden>\n            <label for=\"ownmode\">",
    find: "<div class=\"ctl ctl-wide\">\n            <label for=\"ownmode\">",
    replace: "<div class=\"ctl ctl-wide\" hidden>\n            <label for=\"ownmode\">",
  },
  {
    file: "money.html",
    marker: "<small>recipes · filters</small>",
    find: "<small>gathering · recipes · filters</small>",
    replace: "<small>recipes · filters</small>",
  },
  {
    file: "money.html",
    marker: "<!-- fork: own gathered reagents removed -->",
    find: "    <p><b>Own gathered reagents.</b> If you tick a category under <i>I gather my own</i>, those reagents cost what you would get by selling them instead: the AH price (after the cut) for as many as the market buys a day at your share, the vendor price for the rest. So a day's worth of a common fish or herb is mostly worth its vendor price, because the AH can't absorb that many raw. That is the honest cost: farming isn't free, and crafting only pays if it beats selling the raw materials. You can switch this to <i>nothing</i> to see the profit including your farming time.</p>\n",
    replace: "    <!-- fork: own gathered reagents removed -->\n",
  },
  {
    // 50. Money making: "Only under a day of supply" filter (an auction lasts 24 h at most).
    file: "money.js",
    marker: "underserved: store.get(\"mm:underserved\"",
    find: "  rare: store.get(\"mm:rare\", false),\n",
    replace: "  rare: store.get(\"mm:rare\", false),\n  underserved: store.get(\"mm:underserved\", false), // fork: only markets with under a day of supply\n",
  },
  {
    file: "money.js",
    marker: "$(\"#underserved\").onchange",
    find: "  $(\"#rare\").onchange = e => set(\"rare\", e.target.checked);\n",
    replace: "  $(\"#rare\").onchange = e => set(\"rare\", e.target.checked);\n  $(\"#underserved\").onchange = e => set(\"underserved\", e.target.checked);\n",
  },
  {
    file: "money.js",
    marker: "$(\"#underserved\").checked = state.underserved;",
    find: "$(\"#all\").checked = state.all;",
    replace: "$(\"#all\").checked = state.all; $(\"#underserved\").checked = state.underserved;",
  },
  {
    file: "money.js",
    marker: "loss: 0, budget: 0 }; hidden.supply = 0;",
    find: "loss: 0, budget: 0 };",
    replace: "loss: 0, budget: 0 }; hidden.supply = 0; // fork: keeps patch 47's marker",
  },
  {
    file: "money.js",
    marker: "hidden.supply++; continue; }",
    find: "    if (e.overBudget) { hidden.budget++; continue; } // fork: gold to craft with\n",
    replace: "    if (e.overBudget) { hidden.budget++; continue; } // fork: gold to craft with\n    if (state.underserved && !e.toVendor && !(e.supplyDays < 1)) { hidden.supply++; continue; } // fork: an auction lasts 24 h at most\n",
  },
  {
    file: "money.js",
    marker: "with a day or more of supply on the AH",
    find: "  if (hidden.budget) h.push(",
    replace: "  if (hidden.supply) h.push(`${hidden.supply} with a day or more of supply on the AH (or no sales measured yet)`);\n  if (hidden.budget) h.push(",
  },
  {
    file: "money.html",
    marker: "<p><b>Markets.</b>",
    find: "    <h3>Patterns, stations and what",
    replace: "    <p><b>Markets.</b> <i>Reliable</i> leaves out crafts whose price you can't trust: fewer than 5 sold in the history, a price resting on one listing with nothing sold, or a price up more than 50% (possibly manipulated). <i>Fast sellers only</i> also needs what is listed to go off the AH within a day at the measured rate (days of supply under 1): an auction lasts at most 24 hours, so in a slower market your listing can expire and cost its deposit before it sells. Crafts you sell to a vendor aren't affected; crafts with no sales measured yet are left out by it. Everything hidden is counted under the list, with a link to show it.</p>\n    <h3>Patterns, stations and what",
  },
  {
    // 51. Money making: slow markets. A day's crafts take max(1, days of supply) days to sell (cap 7): lost deposits
    //     scale with it, gold tied up counts those days (and the budget checks it), details show the return on it.
    file: "money.js",
    marker: "const MAX_SELL_DAYS = 7;",
    find: "const OVER_DAYS = 3;          // above this many days of supply the market is flagged oversupplied\n",
    replace: "const OVER_DAYS = 3;          // above this many days of supply the market is flagged oversupplied\nconst MAX_SELL_DAYS = 7;      // fork: a day's crafts take at most this many days to sell (6 expired 24 h auctions)\nconst pctDay = x => !isFinite(x) ? \"∞\" : `${x >= 0.1 ? Math.round(x * 100) : (x * 100).toFixed(1)}% a day`; // fork: return on gold\n",
  },
  {
    file: "money.js",
    marker: "const relists = sellDays - 1;",
    find: "  const deposit = vend ? Math.round(vend * DEPOSIT) * (over ? 2 : 1) : 0;\n",
    replace: "  // fork: an auction lasts 24 h at most, so a day's crafts take about the days of supply on the AH to sell (at least\n  // 1, at most 7). Each day past the first is an expired listing whose deposit is lost; the last one is returned.\n  const post = vend ? Math.round(vend * DEPOSIT) : 0; // deposit posted per listing\n  const sellDays = supplyDays == null ? 1 : Math.min(MAX_SELL_DAYS, Math.max(1, supplyDays));\n  const relists = sellDays - 1;\n  const deposit = supplyDays == null ? post : Math.round(post * relists); // lost per unit sold; one when no sales measured\n",
  },
  {
    file: "money.js",
    marker: "(d.cost + dep * m) * hold <= state.budget * 10000",
    find: "    const dep = toVendor ? 0 : deposit * r.qty;\n    const fits = m => { const d = m === 1 ? top : reagentCost(r, m, env); return d && d.cost + dep * m <= state.budget * 10000 ? d : null; };\n",
    replace: "    const dep = toVendor ? 0 : post * r.qty, hold = toVendor ? 1 : sellDays; // posted deposits; gold is out until it sells\n    const fits = m => { const d = m === 1 ? top : reagentCost(r, m, env); return d && (d.cost + dep * m) * hold <= state.budget * 10000 ? d : null; };\n",
  },
  {
    file: "money.js",
    marker: "return { hold, tied, roi, sellDays, relists, post,",
    find: "  return { r, id, it, st, minList,",
    replace: "  // fork: gold out for the days it takes to sell (materials and posted deposits for each day's crafts still on the\n  // AH), and the profit a day it earns: the return on gold, so slow markets that tie gold up rank lower by it\n  const hold = toVendor ? 1 : sellDays, tied = (cost + (toVendor ? 0 : post * r.qty)) * crafts * hold, roi = tied > 0 ? daily / tied : 0;\n  return { hold, tied, roi, sellDays, relists, post, r, id, it, st, minList,",
  },
  {
    file: "money.js",
    marker: "const stake = e => e.tied; // fork",
    find: "  const stake = e => (e.cost + (e.toVendor ? 0 : (e.deposit || 0) * e.r.qty)) * e.crafts;\n",
    replace: "  const stake = e => e.tied; // fork: gold out for the days it takes to sell\n",
  },
  {
    file: "money.js",
    marker: "(e.tied / 10000)} tied up</small>${e.hold > 1",
    find: "((e.cost + (e.toVendor ? 0 : (e.deposit || 0) * r.qty)) * e.crafts / 10000)} tied up</small>",
    replace: "(e.tied / 10000)} tied up</small>${e.hold > 1 ? `<small>for ${rate(e.hold)} days</small>` : \"\"}",
  },
  {
    file: "money.js",
    marker: "<li>Lost deposits${",
    find: "<li>Lost deposit${e.over ? \" ×2 (oversupplied)\" : \"\"}<b>",
    replace: "<li>Lost deposits${e.supplyDays == null ? \" (one, no sales measured)\" : e.relists > 0 ? ` (${rate(e.relists)} expired listings)` : \" (sells within a day)\"}<b>",
  },
  {
    file: "money.js",
    marker: "<li>Return on that gold<b>",
    find: "<b>${rate(e.crafts)}</b></li>`;",
    replace: "<b>${rate(e.crafts)}</b></li>`\n    + `<li>Gold tied up${e.hold > 1 ? ` (for ${rate(e.hold)} days)` : \"\"}<b>${gold(Math.round(e.tied))}</b></li><li>Return on that gold<b>${pctDay(e.roi)}</b></li>`; // fork",
  },
  {
    file: "money.html",
    marker: "each day past the first is an expired auction",
    find: "we charge one lost deposit per unit sold, two when the market is oversupplied.",
    replace: "an auction lasts 24 hours at most, so a day's crafts take about the days of supply on the AH to sell (at least 1, at most 7) and each day past the first is an expired auction whose deposit is lost. A market that sells within a day loses none; with no sales measured yet we charge one.",
  },
  {
    file: "money.html",
    marker: "<p><b>Return on gold tied up.</b>",
    find: "    <p><b>Deposit.</b>",
    replace: "    <p><b>Return on gold tied up.</b> A day's crafts tie up their materials and posted deposits until they sell, which in a slow market is the days of supply on the AH (at least 1, at most 7), so that gold is out for that many days and \"tied up\" shows the whole of it. <i>Gold to craft with</i> is checked against it. Each craft's details show the return on that gold (profit per day ÷ gold tied up): what a slow market costs you is the gold you can't use for anything else while it sits on the AH.</p>\n    <p><b>Deposit.</b>",
  },
  {
    // 52. Money making: the Gold / hour column and sort are hidden (user's choice, 2026-12-18): cast time alone
    //     leaves out buying, posting and relisting, so fast crafts showed hourly rates no one can reach.
    file: "money.html",
    marker: "<!-- fork: no gold-per-hour sort -->",
    find: "          <option value=\"hour\">Gold per hour of crafting</option>\n",
    replace: "          <!-- fork: no gold-per-hour sort -->\n",
  },
  {
    file: "money.html",
    marker: "<!-- fork: Gold / hour column hidden -->",
    find: "<th class=\"num\" title=\"Gold you gain per hour of crafting, before counting your time, and how long one craft takes with the parts you make for it\">Gold / hour</th>",
    replace: "<!-- fork: Gold / hour column hidden -->",
  },
  {
    file: "money.html",
    marker: "Crafts per day are capped at 8 hours of crafting (<i>slow craft</i>). <!-- fork -->",
    find: "<b>Gold per hour</b> = gold gained per craft ÷ that time, before your time is charged. Crafts per day are capped at 8 hours of crafting (<i>slow craft</i>).",
    replace: "Crafts per day are capped at 8 hours of crafting (<i>slow craft</i>). <!-- fork -->",
  },
  {
    file: "money.js",
    marker: "/* fork: Gold / hour column hidden",
    find: "<td class=\"num\">${pl(e.perHour)}<small>${dur(e.secs)} each</small></td>",
    replace: "${\"\" /* fork: Gold / hour column hidden: cast time alone made fast crafts look far better than they are */}",
  },
  {
    file: "money.js",
    marker: "<tr class=\"detail\"><td colspan=\"7\" data-fork=\"7 columns\">",
    find: "<tr class=\"detail\"><td colspan=\"8\">",
    replace: "<tr class=\"detail\"><td colspan=\"7\" data-fork=\"7 columns\">",
  },
  {
    file: "money.js",
    marker: "<td colspan=\"7\" data-fork=\"7 columns\" class=\"empty\">",
    find: "<td colspan=\"8\" class=\"empty\">",
    replace: "<td colspan=\"7\" data-fork=\"7 columns\" class=\"empty\">",
  },
  {
    file: "money.js",
    marker: "[\"daily\", \"craft\", \"margin\"].includes(v) ? v : \"daily\")(store.get(\"mm:sort\", \"daily\")), // fork: no gold-per-hour sort",
    find: "[\"daily\", \"hour\", \"craft\", \"margin\"].includes(v) ? v : \"daily\")(store.get(\"mm:sort\", \"daily\")),",
    replace: "[\"daily\", \"craft\", \"margin\"].includes(v) ? v : \"daily\")(store.get(\"mm:sort\", \"daily\")), // fork: no gold-per-hour sort",
  },
  {
    // 53. Deposits at the 24-hour rate (60% of the vendor sell price, not the 12-hour 15%): the slow-market model
    //     assumes 24-hour auctions. Also used by fishing sales.
    file: "money.js",
    marker: "const DEPOSIT = 0.6;",
    find: "const DEPOSIT = 0.15;         // deposit per listing as a share of the vendor sell price (Classic faction AH, 12 h)",
    replace: "const DEPOSIT = 0.6;          // fork: deposit per 24 h listing as a share of the vendor sell price (faction AH: 5% 2 h, 20% 8 h, 60% 24 h; Wowhead's Classic formula, reported for Forever)",
  },
  {
    file: "money.html",
    marker: "the faction-AH rate for a 24-hour auction",
    find: "Assumed to be 15% of the item's vendor sell price per listing (the Classic faction-AH rate for a 12-hour auction).",
    replace: "Assumed to be 60% of the item's vendor sell price per listing: the faction-AH rate for a 24-hour auction (5% for 2 hours, 20% for 8; the Classic formula, which Forever is reported to follow, with a 1-copper minimum since November 17).",
  },
  {
    // 54. Money making refit (2026-12-18): no "An hour is worth" (time isn't charged), no per-craft profit floor or
    //     "Min units sold" (fixed at 5), one Markets choice in place of the supply and unreliable checkboxes, and a
    //     link under the list in place of "Unprofitable and filtered crafts".
    file: "money.html",
    marker: "<!-- fork: \"An hour is worth\" removed",
    find: "      <div class=\"ctl ctl-num\"><label for=\"hourval\">An hour is worth (gold)</label><input id=\"hourval\" type=\"number\" min=\"0\" max=\"1000\" step=\"1\" value=\"10\" aria-describedby=\"share-help\"></div>\n",
    replace: "      <!-- fork: \"An hour is worth\" removed: crafting time is the player's own math -->\n",
  },
  {
    file: "money.html",
    marker: "against other sellers.</p><!-- fork: no time value -->",
    find: "against other sellers. An hour: crafting time counts as a cost at this rate, parts you make yourself included; 0 ignores time.</p>",
    replace: "against other sellers.</p><!-- fork: no time value -->",
  },
  {
    file: "money.html",
    marker: "<select id=\"markets\">",
    find: "          <div class=\"ctl ctl-num\"><label for=\"minprofit\">Min profit / craft (silver)</label><input id=\"minprofit\" type=\"number\" min=\"0\" step=\"1\" value=\"1\"></div>\n          <div class=\"ctl ctl-num\"><label for=\"minmargin\">Min margin (%)</label><input id=\"minmargin\" type=\"number\" min=\"0\" step=\"1\" value=\"5\"></div>\n          <div class=\"ctl ctl-num\"><label for=\"minsales\">Min units sold</label><input id=\"minsales\" type=\"number\" min=\"0\" step=\"1\" value=\"5\"></div>\n          <div class=\"ctl\">\n            <span class=\"lbl\">Also show</span>\n            <label class=\"chk\"><input id=\"risky\" type=\"checkbox\"> Unreliable markets</label>\n            <label class=\"chk\"><input id=\"all\" type=\"checkbox\"> Unprofitable and filtered crafts</label>\n          </div>\n        </div>\n        <p class=\"hint\">Markets with fewer units sold than the minimum count as unreliable once there is enough history.</p>\n",
    replace: "          <div class=\"ctl ctl-num\"><label for=\"minmargin\">Min margin (%)</label><input id=\"minmargin\" type=\"number\" min=\"0\" step=\"1\" value=\"5\"></div>\n          <div class=\"ctl\"><label for=\"markets\">Markets</label><select id=\"markets\"><option value=\"reliable\">Reliable</option><option value=\"fast\">Fast sellers only</option><option value=\"all\">Everything (risky too)</option></select></div>\n          <span hidden><input id=\"minprofit\" type=\"number\" min=\"0\" step=\"1\" value=\"1\"><input id=\"minsales\" type=\"number\"><input id=\"hourval\" type=\"number\"><input id=\"underserved\" type=\"checkbox\"><input id=\"risky\" type=\"checkbox\"><input id=\"all\" type=\"checkbox\"></span><!-- fork: old filter inputs, hidden, so money.js's bindings still find them -->\n        </div>\n        <p class=\"hint\">Margin is profit ÷ material cost, after the AH cut and deposits. Reliable leaves out prices you can't trust (under 5 sold, one listing, or a price spike). Fast sellers only also needs what is listed to sell within a day, so your 24-hour auctions sell before they expire. Hidden crafts are counted under the list, with a link to show them.</p>\n",
  },
  {
    file: "money.html",
    marker: "title=\"After the AH cut and deposits\">Profit / craft<",
    find: "<th class=\"num\" title=\"After your crafting time, at what an hour is worth to you\">Profit / craft<",
    replace: "<th class=\"num\" title=\"After the AH cut and deposits\">Profit / craft<",
  },
  {
    file: "money.html",
    marker: "title=\"After the AH cut and deposits\">Profit / day<",
    find: "<th class=\"num\" title=\"After your crafting time, at what an hour is worth to you\">Profit / day<",
    replace: "<th class=\"num\" title=\"After the AH cut and deposits\">Profit / day<",
  },
  {
    file: "money.html",
    marker: "− reagent cost.<!-- fork: no time value -->",
    find: " = sell price × units made − reagent cost − your crafting time × what an hour is worth.",
    replace: " = sell price × units made − reagent cost.<!-- fork: no time value -->",
  },
  {
    file: "money.html",
    marker: "A part is crafted instead of bought only when that is cheaper. <!-- fork -->",
    find: "A part is crafted instead of bought only when that is cheaper with your time counted.",
    replace: "A part is crafted instead of bought only when that is cheaper. <!-- fork -->",
  },
  {
    file: "money.js",
    marker: "hourValue: 0, // fork:",
    find: "  hourValue: Math.max(0, num(store.get(\"lv:hourValue\", 10), 10)), // gold an hour of your time is worth (shared with leveling and writs)\n",
    replace: "  hourValue: 0, // fork: crafting time isn't charged (the player's own math); the leveling page keeps its own setting\n",
  },
  {
    file: "money.js",
    marker: "minSales: 5, // fork:",
    find: "  minSales: num(store.get(\"mm:minSales\", 5), 5),\n",
    replace: "  minSales: 5, // fork: fixed; \"Reliable markets\" in the Markets choice\n",
  },
  {
    file: "money.js",
    marker: "if (e.margin * 100 < state.minMargin) { hidden.low++; continue; } // fork",
    find: "if (e.profit < state.minProfit * 100 || e.margin * 100 < state.minMargin) { hidden.low++; continue; }",
    replace: "if (e.margin * 100 < state.minMargin) { hidden.low++; continue; } // fork: no per-craft floor; profit per day ranks crafts",
  },
  {
    file: "money.js",
    marker: "`above ${state.minMargin}% margin`",
    find: "`above ${state.minProfit}s and ${state.minMargin}%`",
    replace: "`above ${state.minMargin}% margin`",
  },
  {
    file: "money.js",
    marker: "below your minimum margin`",
    find: "below your minimum profit or margin`",
    replace: "below your minimum margin`",
  },
  {
    file: "money.js",
    marker: "/* fork: no time value line */",
    find: "<li class=\"muted\"><span>Worth, at ${state.hourValue}g an hour</span><b>${e.time >= 1 ? \"−\" + gold(e.time) : gold(0)}</b></li>",
    replace: "${\"\" /* fork: no time value line */}",
  },
  {
    file: "money.js",
    marker: "data-showall",
    find: "  $(\"#hidden\").innerHTML = h.length ? `Hidden: ${h.join(\" · \")}.` : \"\";",
    replace: "  $(\"#hidden\").innerHTML = h.length || state.all ? `${h.length ? `Hidden: ${h.join(\" · \")}. ` : \"\"}<a href=\"#\" data-showall>${state.all ? \"Hide unprofitable and filtered crafts\" : \"Show them\"}</a>` : \"\"; // fork: replaces the \"Also show\" checkbox",
  },
  {
    file: "money.js",
    marker: "$(\"#markets\").onchange",
    find: "  $(\"#all\").onchange = e => set(\"all\", e.target.checked);\n",
    replace: "  $(\"#all\").onchange = e => set(\"all\", e.target.checked);\n  $(\"#markets\").onchange = e => { set(\"risky\", e.target.value === \"all\"); set(\"underserved\", e.target.value === \"fast\"); }; // fork: one Markets choice\n  $(\"#hidden\").onclick = e => { if (!e.target.closest(\"[data-showall]\")) return; e.preventDefault(); set(\"all\", !state.all); };\n",
  },
  {
    file: "money.js",
    marker: "$(\"#markets\").value = state.risky",
    find: "$(\"#underserved\").checked = state.underserved;",
    replace: "$(\"#underserved\").checked = state.underserved; $(\"#markets\").value = state.risky ? \"all\" : state.underserved ? \"fast\" : \"reliable\";",
  },
  {
    // 55. Money making's More options in one compact block (user's sketch, 2026-12-18): recipes row (fork.js adds
    //     the specializations into it), a market row with Blackwater beside Min margin and Markets, one hint. The
    //     hidden "I gather my own" controls stay in the DOM for money.js's bindings.
    file: "money.html",
    marker: "<div class=\"opt-group mm-opts\">",
    find: "      <div class=\"opt-group\">\n        <h3 class=\"opt-h\">Reagents</h3>\n        <div class=\"controls\">\n          <fieldset class=\"ctl profs mm-own\" hidden>\n            <legend>I gather my own</legend>\n            <label><input type=\"checkbox\" data-own=\"herb\"> Herbs</label>\n            <label><input type=\"checkbox\" data-own=\"ore\"> Ore, stone &amp; gems</label>\n            <label><input type=\"checkbox\" data-own=\"leather\"> Leather, hides &amp; scales</label>\n            <label><input type=\"checkbox\" data-own=\"cloth\"> Cloth</label>\n            <label><input type=\"checkbox\" data-own=\"fish\"> Fish</label>\n          </fieldset>\n          <div class=\"ctl ctl-wide\" hidden>\n            <label for=\"ownmode\">Count my own reagents at</label>\n            <select id=\"ownmode\">\n              <option value=\"market\">What selling them would get (recommended)</option>\n              <option value=\"free\">Nothing (farming time is free)</option>\n            </select>\n          </div>\n          <div class=\"ctl\">\n            <span class=\"lbl\">Also buy from</span>\n            <label class=\"chk\"><input id=\"neutral\" type=\"checkbox\"> Blackwater AH (neutral)</label>\n          </div>\n        </div>\n      </div>\n      <div class=\"opt-group\">\n        <h3 class=\"opt-h\">Recipes</h3>\n        <div class=\"controls\">\n          <div class=\"ctl ctl-wide\">\n            <label for=\"patterns\">Recipes I can use</label>\n            <select id=\"patterns\">\n              <option value=\"buyable\">Trainer + patterns I can buy (AH, vendor)</option>\n              <option value=\"trainer\">Trainer only</option>\n              <option value=\"all\">Trainer + every pattern (I already own them)</option>\n            </select>\n          </div>\n          <div class=\"ctl\">\n            <span class=\"lbl\">Stations</span>\n            <label class=\"chk\"><input id=\"rare\" type=\"checkbox\"> I can use rare ones (Black Anvil, Moonwell…)</label>\n          </div>\n        </div>\n      </div>\n      <div class=\"opt-group\">\n        <h3 class=\"opt-h\">Filters</h3>\n        <div class=\"controls\">\n          <div class=\"ctl ctl-num\"><label for=\"minmargin\">Min margin (%)</label><input id=\"minmargin\" type=\"number\" min=\"0\" step=\"1\" value=\"5\"></div>\n          <div class=\"ctl\"><label for=\"markets\">Markets</label><select id=\"markets\"><option value=\"reliable\">Reliable</option><option value=\"fast\">Fast sellers only</option><option value=\"all\">Everything (risky too)</option></select></div>\n          <span hidden><input id=\"minprofit\" type=\"number\" min=\"0\" step=\"1\" value=\"1\"><input id=\"minsales\" type=\"number\"><input id=\"hourval\" type=\"number\"><input id=\"underserved\" type=\"checkbox\"><input id=\"risky\" type=\"checkbox\"><input id=\"all\" type=\"checkbox\"></span><!-- fork: old filter inputs, hidden, so money.js's bindings still find them -->\n        </div>\n        <p class=\"hint\">Margin is profit ÷ material cost, after the AH cut and deposits. Reliable leaves out prices you can't trust (under 5 sold, one listing, or a price spike). Fast sellers only also needs what is listed to sell within a day, so your 24-hour auctions sell before they expire. Hidden crafts are counted under the list, with a link to show them.</p>\n      </div>\n",
    replace: "      <div class=\"opt-group mm-opts\"><!-- fork: one compact block (recipes row, market row, one hint) -->\n        <div class=\"controls\">\n          <div class=\"ctl ctl-wide\">\n            <label for=\"patterns\">Recipes I can use</label>\n            <select id=\"patterns\">\n              <option value=\"buyable\">Trainer + patterns I can buy (AH, vendor)</option>\n              <option value=\"trainer\">Trainer only</option>\n              <option value=\"all\">Trainer + every pattern (I already own them)</option>\n            </select>\n          </div>\n        </div>\n        <div class=\"controls\">\n          <div class=\"ctl ctl-num\"><label for=\"minmargin\">Min margin (%)</label><input id=\"minmargin\" type=\"number\" min=\"0\" step=\"1\" value=\"5\"></div>\n          <div class=\"ctl\"><label for=\"markets\">Markets</label><select id=\"markets\"><option value=\"reliable\">Reliable</option><option value=\"fast\">Fast sellers only</option><option value=\"all\">Everything (risky too)</option></select></div>\n          <div class=\"ctl\">\n            <span class=\"lbl\">Reagents</span>\n            <label class=\"chk\"><input id=\"neutral\" type=\"checkbox\"> Also buy on Blackwater AH</label>\n          </div>\n          <div class=\"ctl\">\n            <span class=\"lbl\">Stations</span>\n            <label class=\"chk\"><input id=\"rare\" type=\"checkbox\"> Rare ones (Black Anvil, Moonwell…)</label>\n          </div>\n          <span hidden><input id=\"minprofit\" type=\"number\" min=\"0\" step=\"1\" value=\"1\"><input id=\"minsales\" type=\"number\"><input id=\"hourval\" type=\"number\"><input id=\"underserved\" type=\"checkbox\"><input id=\"risky\" type=\"checkbox\"><input id=\"all\" type=\"checkbox\"></span><!-- fork: old filter inputs, hidden, so money.js's bindings still find them -->\n          <div hidden><!-- fork: \"I gather my own\" (patch 49), hidden -->\n          <fieldset class=\"ctl profs mm-own\" hidden>\n            <legend>I gather my own</legend>\n            <label><input type=\"checkbox\" data-own=\"herb\"> Herbs</label>\n            <label><input type=\"checkbox\" data-own=\"ore\"> Ore, stone &amp; gems</label>\n            <label><input type=\"checkbox\" data-own=\"leather\"> Leather, hides &amp; scales</label>\n            <label><input type=\"checkbox\" data-own=\"cloth\"> Cloth</label>\n            <label><input type=\"checkbox\" data-own=\"fish\"> Fish</label>\n          </fieldset>\n          <div class=\"ctl ctl-wide\" hidden>\n            <label for=\"ownmode\">Count my own reagents at</label>\n            <select id=\"ownmode\">\n              <option value=\"market\">What selling them would get (recommended)</option>\n              <option value=\"free\">Nothing (farming time is free)</option>\n            </select>\n          </div>\n          </div>\n        </div>\n        <p class=\"hint\">Specializations: crafts needing one you didn't pick are left out (same setting as leveling). Margin = profit ÷ material cost, after the AH cut and deposits. Reliable skips prices you can't trust (under 5 sold, one listing, a price spike); Fast sellers only also needs the listed stock to sell within a day. Hidden crafts are counted under the list.</p>\n      </div>\n",
  },
  {
    // 56. Leveling: Working Overtime is one select (None, Rank 1–5) instead of a checkbox plus a points select.
    file: "index.html",
    marker: "<select id=\"otSel\">",
    find: "          <div class=\"ctl\" id=\"otCtl\">\n            <span class=\"lbl\">Legacy perk</span>\n            <label class=\"chk\"><input id=\"otOn\" type=\"checkbox\"> Working Overtime</label>\n          </div>\n          <div class=\"ctl ctl-num\" id=\"otPtsCtl\">",
    replace: "          <div class=\"ctl\" id=\"otCtl\">\n            <label for=\"otSel\">Working Overtime (Legacy)</label><select id=\"otSel\"><option value=\"0\">None</option><option value=\"1\">Rank 1 (+4%)</option><option value=\"2\">Rank 2 (+8%)</option><option value=\"3\">Rank 3 (+12%)</option><option value=\"4\">Rank 4 (+16%)</option><option value=\"5\">Rank 5 (+20%)</option></select><input id=\"otOn\" type=\"checkbox\" hidden><!-- fork: one choice for the perk and its rank -->\n          </div>\n          <div class=\"ctl ctl-num\" id=\"otPtsCtl\" style=\"display:none\">",
  },
  {
    file: "leveling.js",
    marker: "$(\"#otSel\").onchange",
    find: "  $(\"#otPts\").onchange = e => set(\"otPts\", Number(e.target.value));\n",
    replace: "  $(\"#otPts\").onchange = e => set(\"otPts\", Number(e.target.value));\n  $(\"#otSel\").onchange = e => { const v = Number(e.target.value); if (v) set(\"otPts\", v); set(\"otOn\", v > 0); }; // fork: one choice\n",
  },
  {
    file: "leveling.js",
    marker: "$(\"#otSel\").value = state.otOn",
    find: "$(\"#otOn\").checked = state.otOn; $(\"#otPts\").value = String(state.otPts);",
    replace: "$(\"#otOn\").checked = state.otOn; $(\"#otPts\").value = String(state.otPts); $(\"#otSel\").value = state.otOn ? String(state.otPts) : \"0\";",
  },
  {
    // 57. Blackwater AH removed from Leveling and Money making (user, 2026-12-18): its listings are almost always
    //     dearer; with it on, leveling routes saved at most ~7g (Tailoring) and some got dearer. Controls hidden,
    //     state forced off, a link's bw= ignored. Patterns only the other faction can buy still show as such.
    file: "leveling.js",
    marker: "neutral: false, // fork: Blackwater removed",
    find: "  neutral: store.get(\"neutral\", false),\n",
    replace: "  neutral: false, // fork: Blackwater removed (user, 2026-12-18: almost always dearer; a saved choice is ignored)\n",
  },
  {
    file: "money.js",
    marker: "neutral: false, // fork: Blackwater removed",
    find: "  neutral: store.get(\"neutral\", false),\n",
    replace: "  neutral: false, // fork: Blackwater removed (user, 2026-12-18: almost always dearer; a saved choice is ignored)\n",
  },
  {
    file: "leveling.js",
    marker: "/* fork: bw= ignored",
    find: "put(\"neutral\", bool(\"bw\"), \"neutral\");",
    replace: "/* fork: bw= ignored (Blackwater removed) */",
  },
  {
    file: "leveling.js",
    marker: "state.neutral ? \"\" : \"\" /* fork: no Blackwater tip */",
    find: "state.neutral ? \"\" : \"Blackwater\",",
    replace: "state.neutral ? \"\" : \"\" /* fork: no Blackwater tip */,",
  },
  {
    file: "index.html",
    marker: "<label class=\"chk\" hidden><input id=\"neutral\"",
    find: "<label class=\"chk\"><input id=\"neutral\" type=\"checkbox\"> Buy from Blackwater AH (neutral)</label>",
    replace: "<label class=\"chk\" hidden><input id=\"neutral\" type=\"checkbox\"> Buy from Blackwater AH (neutral)</label><!-- fork: Blackwater removed -->",
  },
  {
    file: "money.html",
    marker: "<div class=\"ctl\" hidden><!-- fork: Blackwater removed -->",
    find: "          <div class=\"ctl\">\n            <span class=\"lbl\">Reagents</span>\n            <label class=\"chk\"><input id=\"neutral\" type=\"checkbox\"> Also buy on Blackwater AH</label>",
    replace: "          <div class=\"ctl\" hidden><!-- fork: Blackwater removed -->\n            <span class=\"lbl\">Reagents</span>\n            <label class=\"chk\"><input id=\"neutral\" type=\"checkbox\"> Also buy on Blackwater AH</label>",
  },
  {
    // 58. Leveling: smelting bars follows the Mining skill set on Money making (mm:profs.Mining) instead of the
    //     "Smelt bars (Mining)" checkbox, and only bars that skill can smelt are used. A link's mine= still applies.
    file: "leveling.js",
    marker: "miningSkill: Number((store.get(\"mm:profs\"",
    find: "  mining: store.get(\"lv:mining\", false),\n",
    replace: "  // fork: smelting follows the Mining skill set on Money making (its \"Mining (smelting)\" profession), not a checkbox\n  miningSkill: Number((store.get(\"mm:profs\", {}) || {}).Mining) || 0,\n  mining: (Number((store.get(\"mm:profs\", {}) || {}).Mining) || 0) > 0,\n",
  },
  {
    file: "leveling.js",
    marker: ".filter(r => r.learn <= (state.miningSkill || 300)) || [] : []; // fork",
    find: "const helpers = state.mining && prof.name !== \"Mining\" ? REC.professions.find(p => p.name === \"Mining\")?.recipes || [] : [];",
    replace: "const helpers = state.mining && prof.name !== \"Mining\" ? REC.professions.find(p => p.name === \"Mining\")?.recipes.filter(r => r.learn <= (state.miningSkill || 300)) || [] : []; // fork: only bars your Mining skill smelts",
  },
  {
    file: "leveling.js",
    marker: ".recipes.filter(r => r.learn <= (state.miningSkill || 300)).map(r => ({ ...r, helper: true }))",
    find: "const helpers = state.mining && prof.name !== \"Mining\" ? REC.professions.find(p => p.name === \"Mining\").recipes.map(r => ({ ...r, helper: true })) : [];",
    replace: "const helpers = state.mining && prof.name !== \"Mining\" ? REC.professions.find(p => p.name === \"Mining\").recipes.filter(r => r.learn <= (state.miningSkill || 300)).map(r => ({ ...r, helper: true })) : []; // fork: only bars your Mining skill smelts",
  },
  {
    file: "leveling.js",
    marker: "'Mining (smelting) on Money making'",
    find: "!state.mining ? '\"I can smelt\"' : \"\"",
    replace: "!state.mining ? 'Mining (smelting) on Money making' : \"\"",
  },
  {
    file: "index.html",
    marker: "<div class=\"ctl\" hidden><!-- fork: smelting follows Money making's Mining -->",
    find: "          <div class=\"ctl\">\n            <span class=\"lbl\">I can also</span>",
    replace: "          <div class=\"ctl\" hidden><!-- fork: smelting follows Money making's Mining -->\n            <span class=\"lbl\">I can also</span>",
  },
];

let applied = 0, failed = 0;
const files = {};
for (const p of PATCHES) {
  const text = (files[p.file] ??= readFileSync(p.file, "utf8"));
  if (text.includes(p.marker)) continue;
  const n = text.split(p.find).length - 1;
  if (n !== 1) { console.error(`::error::fork patch for ${p.file} (${p.marker}): anchor found ${n} times; redo this fix by hand`); failed++; continue; }
  // a patch whose marker isn't in its own replacement would apply again on every run (the daily sync re-runs this)
  if (!p.replace.includes(p.marker)) { console.error(`::error::fork patch for ${p.file} (${p.marker}): the marker isn't in the replacement, so it would apply again on every run`); failed++; continue; }
  files[p.file] = text.replace(p.find, p.replace);
  applied++;
}
// a later patch that rewrites an earlier patch's marker makes the earlier one apply again on the next run
for (const p of PATCHES) if (!files[p.file].includes(p.marker)) { console.error(`::error::fork patch for ${p.file} (${p.marker}): its marker is gone after all patches (a later patch removed it), so it would apply again on the next run`); failed++; }
for (const [f, t] of Object.entries(files)) if (t !== readFileSync(f, "utf8")) writeFileSync(f, t);
console.log(`fork patches: ${applied} applied, ${PATCHES.length - applied - failed} already in place, ${failed} failed`);
if (failed) process.exit(1);
