// Fork-only (Tokenclanker/wow-forever-favor): fishing additions the author's model doesn't have, all data built into
// data/fishing.json by tools/apply-fishing-fork.mjs. Called from fishing.js, leveling.js and money.js through
// tools/fork-patches.mjs, and the setting is added by fork.js.
//  - Forever-only catches (data/fishing-extras.json): counted at Wowhead Forever's per-zone sample rate; extraCatches()
//    says where the rate comes from.
//  - Schools (data/fishing-schools.json): spots with `school: {per}`. A school disappears after `per` catches, so each
//    catch also costs the time to reach the next school: schoolGap() seconds (setting, an estimate) / per.
import { gold, wh, store } from "./common.js";

export const SCHOOL_GAP = 60; // default seconds from one school to the next (estimate; spawns are random)
export const SCHOOL_REF = 10; // the setting is for a zone with this many spawn points for the school type
export const schoolsOn = () => store.get("fishSchools", true);
export const schoolGap = () => Math.max(0, Number(store.get("fishSchoolGap", SCHOOL_GAP)) || 0);
// Seconds to the next school of this type here: the setting, scaled by how many spawn points the zone has for it
// (moonwell.su counts, shared between the school types that use them), at most 4× shorter or longer.
export const zoneGap = sp => schoolGap() * Math.min(4, Math.max(0.25, SCHOOL_REF / (sp.school.points || SCHOOL_REF)));
// Extra seconds per catch at this spot: the walk to the next school, shared by the catches a school gives.
export const schoolTime = sp => sp.school ? zoneGap(sp) / sp.school.per : 0;

// "Feralas: The Forgotten Coast" -> "Feralas"
const zoneOf = sp => sp.name.split(":")[0].trim();

// `<div class="meta">` lines for a spot, or "". `price(id)`: cheapest AH listing in copper, or null.
export function extraCatches(F, sp, price) {
  if (sp.school) {
    const [main, n] = sp.fish.reduce((a, f) => f[1] > a[1] ? f : a, [0, 0]);
    const what = /Wreckage|Debris/.test(sp.name) ? "Trunks (cloth, leather), rum and Stranglekelp: a few items a catch. " : n >= 0.5 ? `Mostly ${wh(main, F.items[main]?.n || main)}. ` : "";
    return `<div class="meta">${what}About ${sp.school.per} catches per school (Classic data), then ~${Math.round(zoneGap(sp))} s to the next one: ${sp.school.spawn} spawn points here${sp.school.shared > 1 ? ` shared by ${sp.school.shared} school types` : ""}, against your ${schoolGap()} s for ${SCHOOL_REF} points. Other fishers and respawn waits aren't counted.</div>`;
  }
  const lines = [];
  for (const x of F.extras || []) {
    const r = x.rates?.[zoneOf(sp)];
    if (!r) continue;
    const p = price(x.id);
    lines.push(`${wh(x.id, x.n)}${p != null ? ` (${gold(p)} on the AH)` : ""}: about 1 in ${Math.round(r[1] / r[0]).toLocaleString("en-GB")} catches (Wowhead Forever sample: ${r[0]} in ${r[1].toLocaleString("en-GB")})`);
  }
  return lines.length ? `<div class="meta">Counts ${lines.join(", ")}</div>` : "";
}

// Luremaster (Legacy talent, Professions tree): "While fishing with a Lure active, you have a 25% / 50% chance to catch
// an extra fish" (ranks 1 and 2, in-game tooltip). Set next to the fishing pole (fork.js), saved as wff:luremaster.
// Players see the extra repeat the catch at schools, wreckage and debris, so there the whole catch counts again
// (a wreckage catch's trunk contents included). In open water the extra isn't always the same fish: it's counted as
// one more fish from that water's mix (chest contents, junk and gear aren't doubled). It doesn't add skill-ups:
// fishing skill counts catches, not fish. `y.school` is set by spotYield (fork patch) for school spots.
const FISH_NAME = /fish|snapper|catfish|redgill|grouper|\seel\b|mightfish|salmon|lobster|mackerel|albacore|blackmouth|trout|\bcod\b|yellowtail|bass|squid|frenzy|racer|queenfish/i;
export const luremaster = () => Math.max(0, Math.min(2, Math.round(Number(store.get("luremaster", 0)) || 0)));
export function setLuremaster(rank) {
  store.set("luremaster", Math.max(0, Math.min(2, Math.round(Number(rank) || 0))));
  const sel = document.getElementById("luremaster");
  if (sel) sel.value = String(luremaster());
}
const lureRate = () => luremaster() * 0.25;
const boxedSet = new WeakMap();
const isFish = (F, id) => {
  let b = boxedSet.get(F);
  if (!b) boxedSet.set(F, b = new Set(F.boxed || []));
  return !b.has(id) && FISH_NAME.test(F.items[id]?.n || "");
};
// A spot's yield per catch with a lure active (`lured`): fish (at schools everything) times 1.25 or 1.5. Returns `y` itself without Luremaster.
export function lureYield(F, y, lured) {
  const r = lured ? lureRate() : 0;
  return r ? y.map(([id, n]) => [id, y.school || isFish(F, id) ? n * (1 + r) : n]) : y;
}
// The extra worth per catch from Luremaster with a lure active, `val(id)` = worth of one unit (0 without it).
export function lureExtra(F, y, lured, val) {
  const r = lured ? lureRate() : 0;
  return r ? y.reduce((a, [id, n]) => a + (y.school || isFish(F, id) ? n * r * val(id) : 0), 0) : 0;
}
// ", Luremaster +50% catch" after the lure's name, or "".
export const lureNote = () => luremaster() ? `, Luremaster +${luremaster() * 25}% catch` : "";
