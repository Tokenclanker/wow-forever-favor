// Compare the vendor sell price (items[id].s) and, for items a vendor sells, the vendor buy price (items[id].v) in
// data/recipes.json with Blizzard's current WoW Forever item data (sell_price; purchase_price per purchase_quantity),
// for the given ids (IDS), or every tracked item with IDS=all.
import { readFileSync, writeFileSync } from "node:fs";
const REGION = process.env.REGION || "us";
const HOST = `https://${REGION}.api.blizzard.com`, NS = `static-forever-${REGION}`;
const id = process.env.BLIZZARD_CLIENT_ID, secret = process.env.BLIZZARD_CLIENT_SECRET;
const tr = await fetch("https://oauth.battle.net/token", {
  method: "POST",
  headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
  body: "grant_type=client_credentials",
});
const TOKEN = (await tr.json()).access_token;
const REC = JSON.parse(readFileSync("data/recipes.json", "utf8")), ITEMS = REC.items;
// Patterns a vendor sells, with the price the recipe data gives (recipe.src.cost), by pattern item id.
const SRC_COST = {};
for (const p of REC.professions) for (const r of p.recipes) if (r.src?.k === "vendor" && r.src.item && r.src.cost) SRC_COST[r.src.item] = r.src.cost;
const ALL = process.env.IDS?.trim() === "all";
const ids = new Set(ALL ? [...Object.keys(ITEMS), ...Object.keys(SRC_COST)] : (process.env.IDS || "").split(/[ ,]+/).filter(Boolean));
console.log(`Checking ${ids.size} items against ${NS}\n`);
let diff = 0, buyDiff = 0;
const fix = {}, buyFix = {};
let prevFix = {}, prevBuy = {};
try { const p = JSON.parse(readFileSync("data/vendor-fix.json", "utf8")); prevFix = p.items || {}; prevBuy = p.buy || {}; } catch {}
for (const iid of ids) {
  const r = await fetch(`${HOST}/data/wow/item/${iid}?namespace=${NS}&locale=en_US`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const j = r.ok ? await r.json() : null;
  const api = j?.sell_price, ours = ITEMS[iid]?.s;
  const flag = api == null ? `HTTP ${r.status}` : !ITEMS[iid] ? "same" : api !== ours ? "DIFFERENT" : "same"; // a pattern only in recipe sources has no sell price of ours
  if (flag !== "same") diff++;
  if (ITEMS[iid] && api != null && (api !== ours || prevFix[iid] != null)) fix[iid] = api;
  // Buy price, only for items the data says a vendor sells (v); per unit when a vendor sells them in stacks.
  const oursBuy = ITEMS[iid]?.v ?? SRC_COST[iid], qty = j?.purchase_quantity || 1;
  const apiBuy = j?.purchase_price ? Math.round(j.purchase_price / qty) : null;
  const buyFlag = oursBuy == null || apiBuy == null ? "" : apiBuy !== oursBuy ? "BUY DIFFERENT" : "";
  if (buyFlag) buyDiff++;
  if (oursBuy != null && apiBuy != null && (apiBuy !== oursBuy || prevBuy[iid] != null)) buyFix[iid] = apiBuy;
  if (ALL && flag === "same" && !buyFlag) continue;
  console.log(`${iid.padStart(6)} ${(ITEMS[iid]?.n || j?.name || "?").padEnd(32)} ours ${String(ours).padStart(6)}  api ${String(api).padStart(6)}  buy ours ${oursBuy ?? "-"} api ${j?.purchase_price ?? "-"}${qty > 1 ? ` per ${qty}` : ""}  ${[flag === "same" ? "" : flag, buyFlag].filter(Boolean).join(", ") || "same"}`);
}
console.log(`\n${diff} of ${ids.size} differ in sell price; ${buyDiff} vendor buy prices differ`);
// WRITE=1 (with IDS=all): save the corrections (fork-only data/vendor-fix.json); tools/apply-vendor-fix.mjs patches them into recipes.json.
if (process.env.WRITE === "1" && ALL) {
  const sorted = o => Object.fromEntries(Object.entries(o).sort((a, b) => a[0] - b[0]));
  const items = sorted(fix), buy = sorted(buyFix);
  const path = "data/vendor-fix.json";
  let prev = null; try { prev = JSON.parse(readFileSync(path, "utf8")); } catch {}
  if (JSON.stringify(prev?.items) === JSON.stringify(items) && JSON.stringify(prev?.buy || {}) === JSON.stringify(buy)) { console.log("data/vendor-fix.json unchanged"); process.exit(0); }
  writeFileSync(path, JSON.stringify({ _note: "Vendor prices (copper) where Blizzard's WoW Forever item data differs from the original author's data/recipes.json: items = sell price (s), buy = vendor buy price per unit (v). Written by tools/check-vendor.mjs; patched into recipes.json by tools/apply-vendor-fix.mjs.", checked: new Date().toISOString(), items, buy }, null, 1) + "\n");
  console.log(`wrote ${path} (${Object.keys(items).length} sell, ${Object.keys(buy).length} buy prices)`);
}
