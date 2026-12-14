// Darkmoon Faire (fork-only page, Tokenclanker/wow-forever-favor): the cheapest way to a number of Darkmoon Prize
// Tickets from the repeatable turn-ins, priced on your auction house (buying the items, or crafting them from bought
// materials when that's cheaper). Data: data/darkmoon.json (Wowhead Forever guide). The animal parts are scanned by
// the price bot through a fork patch (tools/fork-patches.mjs).
//
// The catch is reputation: every turn-in gives 100 Darkmoon Faire reputation and each tier stops at a cutoff (Tier 1
// at 500 Neutral … Tier 5 at 5999 Friendly), so cheap low tiers use up the early turn-ins. plan() tries every mix of
// tier counts that fits the cutoffs (low tiers first) and keeps the cheapest that reaches the goal.
import { $, store, esc, gold, makeBook, buyCost, loadPrices, loadJson, ago, bindFaction, wh } from "./common.js";

const state = {
  faction: store.get("faction", "horde"),
  goal: store.get("dm:goal", 50),
  have: store.get("dm:have", 0),
  level: store.get("dm:level", 60),
  standing: store.get("dm:standing", "neutral"),
  rep: store.get("dm:rep", 0),
  crafts: store.get("dm:crafts", ["Blacksmithing", "Engineering", "Leatherworking"]), // professions you (or an alt) can craft with
  neutral: store.get("dm:neutral", false),
};
let PRICES, REC, DM, ITEMS, BY_ITEM;

const name = id => ITEMS[id]?.n || DM.turnins.find(t => t.item === id)?.name || `Item ${id}`;
const link = id => wh(id, name(id));
const repTotal = () => (state.standing === "friendly" ? 3000 : 0) + Math.max(0, Math.min(state.standing === "friendly" ? 5999 : 2999, state.rep | 0));
const repText = r => r >= 3000 ? `Friendly ${r - 3000}/6000` : `Neutral ${r}/3000`;
const buyN = (book, id, n) => { const ah = buyCost(book, id, n), v = ITEMS[id]?.v ? ITEMS[id].v * n : null; return ah == null ? v : v == null ? ah : Math.min(ah, v); };

// Walking up your AH listings for n units: { cost, top } (top = the most you pay for one), or null if too few listed.
function walk(book, id, n) {
  let left = n, cost = 0, top = 0;
  for (const [p, q] of book[id] || []) { const k = Math.min(left, q); cost += k * p; top = p; left -= k; if (!left) return { cost, top }; }
  return null;
}
// Cost of n of an item, from the AH or (for a profession you ticked) crafted from bought materials: { cost, how, r }.
// Turn-in items are priced on the AH only: the one with a vendor price (Green Firework) is a festival vendor's.
// Both ways for n of an item: { buy: cost|null, craft: { cost, r, ok }|null } (ok = you ticked that profession).
function bothN(book, id, n) {
  const buy = buyCost(book, id, n);
  let craft = null;
  for (const r of BY_ITEM.get(id) || []) {
    const crafts = Math.ceil(n / (r.qty || 1));
    let c = 0;
    for (const [rid, k] of r.reagents) { const x = buyN(book, rid, k * crafts); if (x == null) { c = null; break; } c += x; }
    const ok = state.crafts.includes(r.prof);
    if (c != null && (!craft || (ok && !craft.ok) || (ok === craft.ok && c < craft.cost))) craft = { cost: c, r, ok };
  }
  return { buy, craft };
}
function getN(book, id, n) {
  const { buy, craft } = bothN(book, id, n);
  let best = buy != null ? { cost: buy, how: "buy" } : null;
  if (craft?.ok && (!best || craft.cost < best.cost)) best = { cost: craft.cost, how: "craft", r: craft.r };
  if (best) best.alt = best.how === "buy" ? (craft ? { how: "craft", cost: craft.cost, r: craft.r, ok: craft.ok } : null) : buy != null ? { how: "buy", cost: buy } : null;
  return best;
}

// For each turn-in: cum[m] = cheapest cost of m turn-ins (Infinity when the AH can't supply them).
function priceTurnins(book, maxM) {
  return DM.turnins.map(t => {
    const cum = [0], how = [null];
    for (let m = 1; m <= maxM; m++) {
      const g = cum[m - 1] === Infinity ? null : getN(book, t.item, m * t.qty);
      cum.push(g ? g.cost : Infinity); how.push(g);
    }
    for (let m = 1; m <= maxM; m++) cum[m] = Math.max(cum[m], cum[m - 1]); // never cheaper to do more
    return { ...t, tix: DM.tiers[t.tier].tickets, cum, how, one: bothN(book, t.item, t.qty) };
  });
}

// Cheapest split of n turn-ins of one tier among its NPCs: cost[n] and the split.
function tierCosts(opts, maxN) {
  let f = Array.from({ length: maxN + 1 }, (_, n) => (n ? Infinity : 0)), pick = f.map(() => []);
  for (const o of opts) {
    const g = f.slice(), gp = pick.map(p => p.slice());
    for (let n = 1; n <= maxN; n++) for (let k = 1; k <= n && k < o.cum.length; k++) {
      const c = f[n - k] + o.cum[k];
      if (c < g[n]) { g[n] = c; gp[n] = [...pick[n - k], [o, k]]; }
    }
    f = g; pick = gp;
  }
  return { cost: f, pick };
}

// The plan: how many turn-ins of each tier, lowest cost that reaches `need` tickets.
function plan(priced, need) {
  const R = repTotal(), per = DM.repPerTurnin;
  const tiers = [1, 2, 3, 4, 5].map(t => {
    const T = DM.tiers[t];
    const slots = state.level >= T.level ? Math.max(0, Math.ceil((T.cutoff - R) / per)) : 0; // turn-ins left before the cutoff
    const tc = tierCosts(priced.filter(o => o.tier === t), slots);
    return { t, tix: T.tickets, slots, ...tc };
  });
  const [t1, t2, t3, t4, t5] = tiers;
  // A tier's turn-ins, done after the lower tiers', must all fit before its cutoff: count + turn-ins before ≤ slots.
  // A tier with no slots (closed, or above your level) takes none, without limiting the tiers below it.
  const room = (t, before) => (t.slots > 0 ? Math.max(0, t.slots - before) : 0);
  let best = null, maxTix = 0;
  for (let a = 0; a <= room(t1, 0); a++) { if (t1.cost[a] === Infinity) break;
    for (let b = 0; b <= room(t2, a); b++) { if (t2.cost[b] === Infinity) break;
      for (let c = 0; c <= room(t3, a + b); c++) { if (t3.cost[c] === Infinity) break;
        for (let d = 0; d <= room(t4, a + b + c); d++) { if (t4.cost[d] === Infinity) break;
          const used = a + b + c + d, base = a * t1.tix + b * t2.tix + c * t3.tix + d * t4.tix;
          const top0 = room(t5, used);
          let top = top0; while (top > 0 && t5.cost[top] === Infinity) top--;
          maxTix = Math.max(maxTix, base + top * t5.tix);
          const e = Math.max(0, Math.ceil((need - base) / t5.tix));
          if (e > top) continue;
          const cost = t1.cost[a] + t2.cost[b] + t3.cost[c] + t4.cost[d] + t5.cost[e];
          if (!best || cost < best.cost) best = { cost, n: [a, b, c, d, e], tix: base + e * t5.tix };
        }
      }
    }
  }
  if (best) best.steps = best.n.flatMap((n, i) => tiers[i].pick[n].map(([o, k]) => ({ o, k })));
  return { best, maxTix, tiers };
}

// Everything a plan buys, merged: [{ id, n, cost, top, vendor }].
function shopping(book, steps) {
  const need = new Map(), direct = new Set();
  const add = (id, n) => need.set(id, (need.get(id) || 0) + n);
  for (const { o, k } of steps) {
    const g = o.how[k], n = k * o.qty;
    if (g?.how === "craft") { const crafts = Math.ceil(n / (g.r.qty || 1)); for (const [rid, m] of g.r.reagents) add(rid, m * crafts); }
    else { add(o.item, n); direct.add(o.item); }
  }
  return [...need].map(([id, n]) => {
    const w = walk(book, id, n), v = direct.has(id) ? null : ITEMS[id]?.v; // turn-in items: AH only, as in the plan
    return v && (!w || v * n <= w.cost) ? { id, n, cost: v * n, vendor: true } : { id, n, cost: w?.cost ?? null, top: w?.top ?? null };
  }).sort((a, b) => (b.cost || 0) - (a.cost || 0));
}

function schedule() {
  const today = new Date().toISOString().slice(0, 10);
  const fmt = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const now = DM.schedule.find(s => s.from <= today && today <= s.to);
  const next = DM.schedule.find(s => s.from > today);
  // The Faire alternates between an Alliance zone (Elwynn Forest) and a Horde one (Mulgore); its own NPCs serve both.
  const side = z => { const home = /Elwynn/.test(z) ? "alliance" : /Mulgore/.test(z) ? "horde" : null;
    return home && home !== state.faction ? ` (${home === "alliance" ? "Alliance" : "Horde"} territory; the Faire itself serves both factions)` : ""; };
  return [now ? `<b>Open now in ${esc(now.zone)}</b>${side(now.zone)} until Sunday, ${fmt(now.to)}.` : "The Faire is closed right now.",
    next ? `Next: ${esc(next.zone)}${side(next.zone)}, ${fmt(next.from)}–${fmt(next.to)} (it arrives the Friday before and sets up over the weekend).` : ""].join(" ");
}

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
function stepText(s, zone) {
  const o = s.o, n = s.k * o.qty, g = o.how[s.k];
  const how = !g ? "" : g.how === "craft"
    ? `craft them (needs ${esc(g.r.prof)} ${esc(g.r.learn)}${g.r.source === "item" ? ", recipe from a pattern" : ""}${g.r.qty > 1 ? `; ${g.r.qty} per craft` : ""}), materials ${gold(Math.round(g.cost))}`
    : `buy them, ${gold(Math.round(g.cost))}`;
  const a = g?.alt, alt = !a ? "" : a.how === "buy" ? ` (buying them: ${gold(Math.round(a.cost))})`
    : ` (crafting: ${gold(Math.round(a.cost))} in materials, needs ${esc(a.r.prof)} ${esc(a.r.learn)}${a.ok ? "" : ", not ticked"})`;
  return `<li><b>${s.k} × ${esc(o.quest)}</b> (Tier ${o.tier}) to ${esc(o.npc)}${zone && DM.npcs[o.npc]?.[zone] ? ` (${esc(DM.npcs[o.npc][zone])} in ${zone === "elwynn" ? "Elwynn Forest" : "Mulgore"})` : ""}: ${n} × ${link(o.item)}, ${how}${alt}. <span class="pos">+${plural(s.k * o.tix, "ticket")}</span></li>`;
}

// The Craft cell: material cost, the skill needed, and whether the recipe comes from a pattern.
function craftCell(c) {
  if (!c) return `<span class="muted">—</span>`;
  return `${gold(Math.round(c.cost))}<br><small class="muted">${esc(c.r.prof)} ${esc(c.r.learn)}${c.r.source === "item" ? ", pattern" : ""}${c.ok ? "" : " · not ticked"}</small>`;
}

function render() {
  const book = makeBook(PRICES, state.faction, state.neutral);
  const need = Math.max(0, state.goal - state.have);
  const priced = priceTurnins(book, 90);
  const P = plan(priced, need);
  const today = new Date().toISOString().slice(0, 10);
  const open = DM.schedule.find(s => s.from <= today && today <= s.to);
  const zone = open ? (open.zone.startsWith("Elwynn") ? "elwynn" : "mulgore") : null;
  const prizes = DM.prizes.filter(p => p.tickets === state.goal), prize = prizes.map(p => p.name).join(" or ");
  const lowLevel = prizes.length && prizes.every(p => p.level > state.level) ? Math.min(...prizes.map(p => p.level)) : 0;
  const left = P.tiers[4].slots || Math.max(...P.tiers.map(t => t.slots));            // turn-ins left before the last cutoff
  const used = P.best ? P.best.n.reduce((a, b) => a + b, 0) : 0;
  const animal = P.best?.steps.some(s => s.o.npc === "Yebb Neblegear");
  const shop = P.best ? shopping(book, P.best.steps) : [];

  $("#sched").innerHTML = schedule();
  $("#hero").innerHTML = !need
    ? `<div class="hero-main"><div class="eyebrow">Darkmoon Prize Tickets</div><div class="hero-val">Done <span>you have enough</span></div><div class="hero-what">You already have ${state.have} of ${state.goal} tickets.</div></div>`
    : P.best ? `<div class="hero-main"><div class="eyebrow">Cheapest way to ${need} more ticket${need === 1 ? "" : "s"}${prize ? ` (${esc(prize)})` : ""}</div>
        <div class="hero-val">${gold(Math.round(P.best.cost))} <span>· ${gold(Math.round(P.best.cost / P.best.tix))} per ticket</span></div>
        <div class="hero-what">${plural(used, "turn-in")} for ${plural(P.best.tix, "ticket")}: ${used} of the ${left} turn-ins your reputation has left (${repText(repTotal())} → ${repText(Math.min(8999, repTotal() + used * DM.repPerTurnin))}).${lowLevel ? ` <span class="neg">${esc(prize)} needs level ${lowLevel}.</span>` : ""}</div></div>
      <ol class="dm-plan">${P.best.steps.map(s => stepText(s, zone)).join("")}</ol>
      <p class="hint">Hand in the lower tiers first: they stop at a lower reputation.${animal ? " Animal parts can also be farmed for free." : ""} Reputation spent here is gone for later goals: Tier 5 gives the most tickets per turn-in.</p>
      ${shop.length ? `<details class="dm-shop"><summary>Shopping list (${shop.length} item${shop.length === 1 ? "" : "s"}${shop.every(x => x.cost != null) ? `, ${gold(Math.round(shop.reduce((a, x) => a + x.cost, 0)))} in all` : ""})</summary><ul>${shop.map(x => `<li>${x.n} × ${link(x.id)}: ${x.cost == null ? `<span class="neg">not enough listed</span>` : x.vendor ? `vendor, ${gold(x.cost)}` : `${gold(x.cost)}, pay up to ${gold(x.top)} each`}</li>`).join("")}</ul></details>` : ""}`
    : `<div class="hero-main"><div class="eyebrow">Darkmoon Prize Tickets</div><div class="hero-val">Not reachable <span>at most ${P.maxTix} more</span></div>
        <div class="hero-what">From ${repText(repTotal())} at level ${state.level}, the turn-ins left before the reputation cutoffs${P.maxTix ? ` (with what your AH has listed)` : ""} give at most ${plural(P.maxTix, "ticket")}.${state.level < 40 && repTotal() < DM.tiers[5].cutoff ? " Tier 5 (20 tickets each) opens at level 40." : ""}</div></div>`;

  // Every turn-in, cheapest gold per ticket first.
  const R = repTotal();
  const rows = priced.map(o => {
    const T = DM.tiers[o.tier], g = o.how[1];
    const why = state.level < T.level ? `level ${T.level}` : R >= T.cutoff ? `stops at ${repText(T.cutoff)}` : "";
    return { o, g, why, per: g ? g.cost / o.tix : Infinity };
  }).sort((a, b) => (!!a.why - !!b.why) || a.per - b.per || a.o.tier - b.o.tier);
  $("#rows").innerHTML = rows.map(({ o, g, why, per }) => `<tr${why ? ' class="muted"' : ""}>
      <td class="c-name" data-label="Turn-in"><b>${esc(o.quest)}</b> <small class="muted">Tier ${o.tier} · ${esc(o.npc)}</small>${why ? ` <span class="tag">${esc(why)}</span>` : ""}</td>
      <td data-label="Hand in">${o.qty} × ${link(o.item)}${o.tip ? `<br><small class="muted">${esc(o.tip)}</small>` : ""}</td>
      <td class="num" data-label="Tickets">${o.tix}</td>
      <td class="num${g?.how === "buy" ? " dm-best" : ""}" data-label="Buy">${o.one.buy != null ? gold(Math.round(o.one.buy)) : `<span class="muted">not on your AH</span>`}</td>
      <td class="num${g?.how === "craft" ? " dm-best" : ""}" data-label="Craft">${craftCell(o.one.craft)}</td>
      <td class="num" data-label="Per ticket">${g ? gold(Math.round(per)) : "—"}</td></tr>`).join("");

  $("#prizes").innerHTML = DM.prizes.map(p => `<li><b>${p.tickets}</b><span>${esc(p.name)}<small class="muted">level ${p.level}${p.note ? ` · ${esc(p.note)}` : ""}</small></span></li>`).join("");
  $("#status").innerHTML = `Prices updated <b>${ago(PRICES.updated)}</b>`;
  $("#market").textContent = `${PRICES.region} · ${PRICES.ruleset.name} · ${PRICES.factions[state.faction].house.name}${state.neutral ? " + Blackwater" : ""}`;
}

function bind() {
  const goal = $("#goal"), custom = $("#goalN");
  const seen = new Set();
  goal.innerHTML = DM.prizes.filter(p => !seen.has(p.tickets) && seen.add(p.tickets)).map(p => {
    const names = DM.prizes.filter(q => q.tickets === p.tickets).map(q => q.name).join(" / ");
    return `<option value="${p.tickets}">${p.tickets}: ${esc(names)}</option>`;
  }).join("") + `<option value="custom">Other amount</option>`;
  const isPrize = DM.prizes.some(p => p.tickets === state.goal);
  goal.value = isPrize ? String(state.goal) : "custom";
  custom.value = state.goal; custom.hidden = isPrize;
  const save = () => { for (const k of ["goal", "have", "level", "standing", "rep", "crafts", "neutral"]) store.set("dm:" + k, state[k]); render(); };
  goal.addEventListener("change", () => { custom.hidden = goal.value !== "custom"; if (goal.value !== "custom") state.goal = +goal.value; else custom.focus(); save(); });
  custom.addEventListener("input", () => { state.goal = Math.max(1, Math.min(5000, +custom.value || 1)); save(); });
  for (const [id, k, lo, hi] of [["have", "have", 0, 5000], ["level", "level", 1, 60], ["rep", "rep", 0, 5999]]) {
    const el = $("#" + id); el.value = state[k];
    el.addEventListener("input", () => { state[k] = Math.max(lo, Math.min(id === "rep" && state.standing === "neutral" ? 2999 : hi, +el.value || 0)); save(); });
  }
  state.rep = Math.max(0, Math.min(state.standing === "friendly" ? 5999 : 2999, state.rep | 0)); $("#rep").value = state.rep;
  const st = $("#standing"); st.value = state.standing;
  st.addEventListener("change", () => { state.standing = st.value; state.rep = Math.min(state.rep, st.value === "friendly" ? 5999 : 2999); $("#rep").value = state.rep; save(); });
  const nt = $("#neutral"); nt.checked = state.neutral; nt.addEventListener("change", () => { state.neutral = nt.checked; save(); });
  for (const el of document.querySelectorAll("input[data-prof]")) {
    el.checked = state.crafts.includes(el.dataset.prof);
    el.addEventListener("change", () => { state.crafts = [...document.querySelectorAll("input[data-prof]:checked")].map(x => x.dataset.prof); save(); });
  }
  bindFaction(state, render);
}

(async () => {
  try {
    const [p, rec, dm] = await Promise.all([loadPrices(), loadJson("data/recipes.json"), loadJson("data/darkmoon.json")]);
    PRICES = p; REC = rec; DM = dm; ITEMS = rec.items;
    BY_ITEM = new Map();
    for (const pr of rec.professions) for (const r of pr.recipes) if (r.item && r.reagents?.length && !r.spec) {
      const list = BY_ITEM.get(r.item) || []; list.push({ ...r, prof: pr.name }); BY_ITEM.set(r.item, list);
    }
    bind(); render();
  } catch (e) {
    console.error(e);
    $("#status").textContent = "Couldn't load the prices. Try reloading.";
  }
  setInterval(async () => {
    const p = await loadPrices().catch(() => null);
    if (p && p.updated !== PRICES?.updated) { PRICES = p; render(); }
  }, 10 * 60 * 1000);
})();
