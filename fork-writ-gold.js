// Fork: Coin Pouch gold and the "Most gold in N minutes" route for Craftsman's Writs.
// Since the 2026-12-08 hotfix writs are one-time quests that pay "up to" 1g (Journeyman), 2g 50s (Expert) and
// 6g (Artisan) (Blizzard's hotfix notes). A pouch is random up to that cap; 21 pouches opened by one player on
// 2026-12-15 averaged about 87% of the cap (Artisan 4g 95s-5g 84s, Expert 1g 77s-2g 50s, Journeyman 91s), so the
// estimate is 87% of the cap. writ-route.js imports this file (fork patch) for planGold() and pouch().
import { tour, describe, HANDIN } from "./writ-route.js";
import { gold } from "./common.js";

export const POUCH_CAP = { Journeyman: 10000, Expert: 25000, Artisan: 60000 }; // copper, Blizzard's "up to"
export const POUCH_SHARE = 0.87; // average share of the cap seen so far (21 pouches): an estimate
export const pouch = rank => Math.round((POUCH_CAP[rank] || 0) * POUCH_SHARE);

const routePouch = r => r.set.reduce((s, c) => s + pouch(c.w.rank), 0);
const pl = c => `<span class="${Math.round(c) > 0 ? "pos" : Math.round(c) < 0 ? "neg" : ""}">${Math.round(c) > 0 ? "+" : Math.round(c) < 0 ? "−" : ""}${gold(Math.abs(c))}</span>`;

// The summary tile: pouches minus what the route costs.
export function pouchTile(route) {
  const p = routePouch(route);
  return `<div><span class="eyebrow">Gold after pouches (est.)</span><b>${pl(p - route.cost)}</b><small>~${gold(p)} in Coin Pouches − ${gold(route.cost)} cost</small></div>`;
}

// goal < 0: the writs with the most pouch gold minus cost that fit in -goal minutes (travel + hand-ins), in the
// order that takes the least time. Greedy: add the NPC (all its profitable writs) with the most gold per added
// second, from several starting NPCs, re-ordering as it goes; keep the most gold. A heuristic like planRoute.
export function planGold(net, cands, { start, goal, hearth = -1 }) {
  const budget = -goal * 60;
  const travel = order => tour(net, start, hearth, order).t;
  const byNpc = new Map();
  for (const c of cands) {
    if (!isFinite(net.time(start, c.npc))) continue;
    const g = pouch(c.w.rank) - c.cost;
    if (g <= 0) continue;
    (byNpc.get(c.npc) || byNpc.set(c.npc, []).get(c.npc)).push({ ...c, g });
  }
  if (!byNpc.size) return null;
  const npcs = [...byNpc.keys()], gainOf = n => byNpc.get(n).reduce((s, c) => s + c.g, 0);
  const secs = (order, nWrits) => travel(order) + HANDIN * nWrits;
  const insert = (order, npc) => {
    let best = null, bt = Infinity;
    for (let i = 0; i <= order.length; i++) { const o = order.toSpliced(i, 0, npc), t = travel(o); if (t < bt) { bt = t; best = o; } }
    return best;
  };
  const polish = order => { // move or reverse runs of NPCs while that saves time
    for (let better = true; better;) {
      better = false;
      let t = travel(order);
      for (let i = 0; i < order.length; i++) for (let n = 1; n <= 4 && i + n <= order.length; n++) {
        const run = order.slice(i, i + n), rest = order.toSpliced(i, n);
        for (let j = 0; j <= rest.length; j++) for (const r of [run, run.toReversed()]) {
          const o = rest.toSpliced(j, 0, ...r), ot = travel(o);
          if (ot < t - 0.5) { order = o; t = ot; better = true; }
        }
      }
    }
    return order;
  };
  const grow = order => {
    for (;;) {
      const have = order.reduce((s, n) => s + byNpc.get(n).length, 0), t0 = secs(order, have);
      let pick = null, ps = -Infinity;
      for (const n of npcs) {
        if (order.includes(n)) continue;
        const o = insert(order, n), t = secs(o, have + byNpc.get(n).length);
        if (t > budget) continue;
        const s = gainOf(n) / Math.max(1, t - t0);
        if (s > ps) { ps = s; pick = o; }
      }
      if (!pick) return polish(order);
      order = polish(pick);
    }
  };
  // seeds: nothing, then the 12 NPCs with the most gold that fit on their own
  const seeds = [[], ...npcs.filter(n => secs([n], byNpc.get(n).length) <= budget).sort((a, b) => gainOf(b) - gainOf(a)).slice(0, 12).map(n => [n])];
  let best = null, bg = 0;
  for (const s of seeds) {
    const order = grow(s), g = order.reduce((x, n) => x + gainOf(n), 0);
    if (g > bg) { bg = g; best = order; }
  }
  if (!best) return null;
  const set = best.flatMap(n => byNpc.get(n));
  return { ...describe(net, { set, order: best }, start, hearth), next: null };
}
