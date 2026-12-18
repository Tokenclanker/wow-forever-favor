// Fork-only (Tokenclanker/wow-forever-favor): camp crafting stations.
// In Forever, stations like the Sewing Machine, Tanning Rack, Loom or Alchemy Laboratory are camping objects the
// crafter makes with their own profession, and each has its own skill requirement (Sewing Machine: Leatherworking 300).
// A recipe that needs one can't be crafted before you can make the station yourself, unless someone else puts one
// down for you. campGate() raises such recipes' learn skill to the station's, once, right after recipes.json loads
// (called from leveling.js and money.js through tools/fork-patches.mjs). Off by default: only "Only camp stations I
// can make myself" (fork.js, saved as wff:campOwn) turns it on. Off, the author's ⚠ station warnings cover it.
import { store } from "./common.js";

// Stations that also stand in towns (any anvil works) or that anyone can light.
const NOT_CAMP_ONLY = new Set(["Anvil", "Cooking Fire", "Forge"]);

export function campGate(rec) {
  return 0; // the "Only camp stations I can make myself" option was removed (user, 2026-12-18): the author's ⚠ station
  // warnings cover it. Kept as a no-op so the fork patches that import it stay put; a saved wff:campOwn is ignored.
  let n = 0;
  for (const p of rec.professions) {
    const camp = p.recipes.filter(r => r.cat === "Camping").map(r => [r.name.toLowerCase(), r.learn]);
    if (!camp.length) continue;
    for (const r of p.recipes) {
      if (!r.needs || NOT_CAMP_ONLY.has(r.needs)) continue;
      const need = r.needs.toLowerCase();
      const skill = camp.find(([name]) => name === need || name.startsWith(need + " ") || name.startsWith(need))?.[1];
      if (!skill || skill <= r.learn) continue;
      r.ownLearn = r.learn; // the recipe's own requirement, before the station
      r.learn = skill;
      r.yellow = Math.max(r.yellow, skill);
      r.green = Math.max(r.green, Math.floor((r.yellow + r.grey) / 2));
      if (skill >= r.grey) r.noSkill = 1;
      n++;
    }
  }
  return n;
}
