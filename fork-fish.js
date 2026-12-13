// Fork-only (Tokenclanker/wow-forever-favor): Forever-only fishing catches (data/fishing-extras.json, copied into
// data/fishing.json by tools/apply-fishing-fork.mjs). Where Wowhead Forever has a sample for the zone, the catch is
// already in the spot's table (so it's counted); this adds a line saying where the rate comes from, with today's AH
// price. Called from leveling.js and money.js through tools/fork-patches.mjs.
import { gold, wh } from "./common.js";

// "Feralas: The Forgotten Coast" -> "Feralas"
const zoneOf = sp => sp.name.split(":")[0].trim();

// One `<div class="meta">` line for a spot, or "" when nothing Forever-only is caught there.
// `price(id)`: cheapest AH listing in copper, or null.
export function extraCatches(F, sp, price) {
  const lines = [];
  for (const x of F.extras || []) {
    const r = x.rates?.[zoneOf(sp)];
    if (!r) continue;
    const p = price(x.id);
    lines.push(`${wh(x.id, x.n)}${p != null ? ` (${gold(p)} on the AH)` : ""}: about 1 in ${Math.round(r[1] / r[0]).toLocaleString("en-GB")} catches (Wowhead Forever sample: ${r[0]} in ${r[1].toLocaleString("en-GB")})`);
  }
  return lines.length ? `<div class="meta">Counts ${lines.join(", ")}</div>` : "";
}
