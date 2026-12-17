// Bartering (Legacy talent, Professions tree): "Reduces the gold price of items from all vendors by 5%" per rank
// (2 ranks, in-game tooltip). Set on Money making, Leveling, Writs and Craft or buy (fork.js), saved as
// wff:bartering. common.js loadJson (fork patch 48) lowers every vendor buy price ("v") in recipes.json and
// fishing.json as they load, so all pages compare the AH with the price you pay. Rounded to the copper (the
// game's rounding is not known). Selling to a vendor ("s") is unchanged. No import of common.js (it imports this).
export function bartering() {
  try { return Math.max(0, Math.min(2, Math.round(Number(JSON.parse(localStorage.getItem("wff:bartering") ?? "0")) || 0))); } catch { return 0; }
}
export function applyBartering(data) {
  const m = 1 - 0.05 * bartering();
  if (m === 1 || !data?.items) return data;
  for (const it of Object.values(data.items)) if (it && typeof it.v === "number") it.v = Math.max(1, Math.round(it.v * m));
  return data;
}
