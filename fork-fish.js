// Fork-only (Tokenclanker/wow-forever-favor): Forever-only fishing catches (data/fishing-extras.json, copied into
// data/fishing.json as `extras` by tools/apply-fishing-fork.mjs). No drop rate is published, so they are listed on the
// spots whose zone Wowhead names, with today's AH price, and never counted in a total. Called from leveling.js and
// money.js through tools/fork-patches.mjs.
import { gold, wh } from "./common.js";

// "Feralas: The Forgotten Coast" -> "Feralas"
const zoneOf = sp => sp.name.split(":")[0].trim();

// One `<div class="meta">` line for a spot, or "" when nothing Forever-only is caught there.
// `price(id)`: cheapest AH listing in copper, or null.
export function extraCatches(F, sp, price) {
  const list = (F.extras || []).filter(x => x.zones.includes(zoneOf(sp)));
  if (!list.length) return "";
  const parts = list.map(x => { const p = price(x.id); return `${wh(x.id, x.n)}${p != null ? ` (${gold(p)} on the AH)` : ""}`; });
  return `<div class="meta">Can also catch ${parts.join(", ")}: drop rate unknown, not counted</div>`;
}
