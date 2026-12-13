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
