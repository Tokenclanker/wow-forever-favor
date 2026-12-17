// Bartering (Legacy talent, Professions tree): "Reduces the gold price of items from all vendors by 5%" per rank
// (2 ranks, in-game tooltip). Set on Money making, Leveling, Writs and Craft or buy (fork.js), saved as
// wff:bartering. common.js loadJson (fork patch 48) lowers every vendor buy price ("v") in recipes.json and
// fishing.json as they load, so all pages compare the AH with the price you pay. Rounded to the copper (the
// game's rounding is not known). Selling to a vendor ("s") is unchanged. No import of common.js (it imports this).
// Reputation: Honored or above with a vendor's faction takes 10% off its prices, the only discount confirmed for
// Forever (games.gg, gamertagmythras.com, Blizzard's Nov 2026 hotfix notes for riding). The data doesn't say which
// faction each vendor belongs to, so the setting assumes you shop where you are Honored (your home city by 60).
// The two discounts are multiplied (an estimate: 10% + 10% = 19% off; 50s Rune Thread becomes 40s 50c).
export function bartering() {
  try { return Math.max(0, Math.min(2, Math.round(Number(JSON.parse(localStorage.getItem("wff:bartering") ?? "0")) || 0))); } catch { return 0; }
}
export function honored() {
  try { return JSON.parse(localStorage.getItem("wff:vendorHonored") ?? "false") === true; } catch { return false; }
}
export function applyBartering(data) {
  const m = (1 - 0.05 * bartering()) * (honored() ? 0.9 : 1);
  if (m === 1 || !data?.items) return data;
  for (const it of Object.values(data.items)) if (it && typeof it.v === "number") it.v = Math.max(1, Math.round(it.v * m));
  return data;
}
