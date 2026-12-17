// Money making, a craft's expanded view: "Copy for Auctionator" copies the AH items for the day's crafts (the
// count the row is priced for) as an Auctionator shopping list, sub-craft reagents included (an Elixir of Greater
// Strength you make adds its herbs), plus the pattern when it comes from the AH. Vendor items are left out, as on
// the other pages. Format: aucList() in common.js. Hooked into money.js by fork patch 45.
import { esc, aucList, copyToClipboard } from "./common.js";

export function aucShop(e, ITEMS) {
  const need = new Map();
  for (const p of e.deep?.parts || []) for (const [kind, id, q] of p.plan) if (kind === "ah") need.set(id, (need.get(id) || 0) + q);
  const v = e.pat && !e.pat.unknown ? ITEMS[e.pat.id]?.v : undefined;
  const pat = e.pat && !e.pat.unknown && e.pat.cost > 0 && (v == null || e.pat.cost !== v) ? e.pat.id : null;
  const items = [...(pat ? [[ITEMS[pat]?.n, 1, ITEMS[pat]?.rnd]] : []), ...[...need].map(([id, q]) => [ITEMS[id]?.n, Math.ceil(q), ITEMS[id]?.rnd])];
  const str = aucList(`WFF ${e.r.name} x${e.n}`, items);
  if (!str) return "";
  return `<p class="mm-auc"><button type="button" class="chip" data-auc="${esc(str)}" title="Paste in Auctionator: Shopping tab → Import">Copy for Auctionator</button> <small class="muted">AH items for ${e.n} craft${e.n === 1 ? "" : "s"}${pat ? ", plus the pattern (delete it if you know it)" : ""}; vendor items aren't included</small></p>`;
}

// Click handler for those buttons; true when the click was one (so the row doesn't fold).
export function aucClick(ev) {
  const b = ev.target.closest("[data-auc]");
  if (!b) return false;
  copyToClipboard(b.dataset.auc).then(ok => {
    b.textContent = ok ? "Copied: Shopping tab → Import" : "Copy failed";
    clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = "Copy for Auctionator"; }, 2500);
  });
  return true;
}
