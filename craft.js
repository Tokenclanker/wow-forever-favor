// Craft or buy (fork-only page): for every craftable item on the auction house, is it cheaper to buy it or to
// craft it, and if you already have the materials, are they worth more sold than the item costs to buy?
// Prices: data/prices.json (order book on your faction's house, Blackwater optional); recipes: data/recipes.json;
// "off the AH per day": data/sales.json.
import { $, store, esc, gold, makeBook, buyCost, listed, minPrice, loadPrices, loadJson, ago, bindFaction, wh, salesStats } from "./common.js";

const AH_CUT = 0.95;
const MAX_ROWS = 300;
const state = {
  faction: store.get("faction", "horde"),
  neutral: store.get("neutral", false),
  have: store.get("cb:have", false),     // true: I already have the materials
  prof: store.get("cb:prof", ""),
  mats: store.get("cb:matsOnly", false), // only items other recipes use (off: everything you can craft, food included)
  qty: store.get("cb:qty", 10),
  min: store.get("cb:min", 100),
  sort: store.get("cb:sort", "save"),
  q: "",
  open: new Set(),
};
let PRICES, REC, SALES, ITEMS, RECIPES, USED;

const name = id => ITEMS[id]?.n || `Item ${id}`;
const qcls = id => `q-${ITEMS[id]?.q || "C"}`;
const link = id => `<span class="${qcls(id)}">${wh(id, name(id))}</span>`;
const plus = c => `<span class="${c >= 0 ? "pos" : "neg"}">${c >= 0 ? "+" : "−"}${gold(Math.abs(Math.round(c)))}</span>`;

// Cost of n units bought: the auction house order book or a vendor, whichever is cheaper. null = not enough listed.
function buyN(book, id, n) {
  const ah = buyCost(book, id, n), v = ITEMS[id]?.v ? ITEMS[id].v * n : null;
  if (ah == null) return v;
  return v == null ? ah : Math.min(ah, v);
}
// What one unit you already own is worth: vendor-sold materials cost their vendor price to replace; anything else
// what it sells for on your auction house (cheapest listing, −5% cut) or to a vendor, whichever is more.
function ownValue(book, id) {
  const it = ITEMS[id] || {};
  if (it.v) return it.v;
  const ah = minPrice(book, id);
  return Math.max(ah ? ah * AH_CUT : 0, it.s || 0);
}

function rows() {
  const book = makeBook(PRICES, state.faction, state.neutral);
  const mySpec = store.get("lv:spec", {}) || {};   // specialization per profession (leveling page / "My specializations")
  const specOk = r => { const m = Number(mySpec[r.prof]) || 0; return !!m && (m === r.spec || REC.specs?.[m]?.parent === r.spec); };
  const q = state.q.trim().toLowerCase();
  const best = new Map();
  for (const r of RECIPES) {
    if (!r.item || !r.reagents?.length) continue;
    if (state.prof && r.prof !== state.prof) continue;
    if (state.mats && !USED.has(r.item)) continue;
    if (r.spec && !specOk(r)) continue;
    if (q && !name(r.item).toLowerCase().includes(q)) continue;
    if (!book[r.item]?.length) continue;                       // only items you could buy instead
    const Q = state.qty, out = r.qty || 1, crafts = Math.ceil(Q / out), made = crafts * out;
    const buy = buyN(book, r.item, Q);
    let mats = 0, own = 0, short = false;
    const parts = r.reagents.map(([id, n]) => {
      const need = n * crafts, c = buyN(book, id, need), o = ownValue(book, id) * need;
      if (c == null) short = true;
      mats += c || 0; own += o;
      return { id, n, need, cost: c, own: o };
    });
    const craftUnit = short ? null : mats / made, ownUnit = own / made, buyUnit = buy == null ? null : buy / Q;
    // The comparison: buying the item vs crafting it (materials bought, or the sale value of materials you have).
    const craftCmp = state.have ? ownUnit : craftUnit;
    if (buyUnit == null && craftCmp == null) continue;
    let verdict, save;
    if (craftCmp == null) { verdict = "buy"; save = null; }
    else if (buyUnit == null) { verdict = "craft"; save = null; }
    else if (buyUnit < craftCmp) { verdict = "buy"; save = (craftCmp - buyUnit) * Q; }
    else { verdict = "craft"; save = (buyUnit - craftCmp) * Q; }
    const row = { key: `${r.id}`, r, out, crafts, made, buy, buyUnit, craftUnit, ownUnit, parts, short, verdict, save };
    const prev = best.get(r.item);                             // several recipes for one item: keep the cheaper craft
    if (!prev || (craftCmp ?? Infinity) < ((state.have ? prev.ownUnit : prev.craftUnit) ?? Infinity)) best.set(r.item, row);
  }
  const sort = SORTS[state.sort] || SORTS.save;
  // A search shows the item whatever it saves: you asked for it.
  return [...best.values()].filter(x => q || x.save == null || x.save >= state.min).sort(sort.cmp);
}

// "Sort by" (also the column headers). Rows with no price for that column go last.
const last = v => v ?? Infinity;
const bySave = (a, b) => (b.save ?? -1) - (a.save ?? -1);
const SORTS = {
  save: { label: "Biggest saving", head: "Biggest savings first", cmp: bySave },
  name: { label: "Item name (A–Z)", head: "By item name", cmp: (a, b) => name(a.r.item).localeCompare(name(b.r.item)) },
  buy: { label: "Cheapest to buy", head: "Cheapest to buy first", cmp: (a, b) => last(a.buyUnit) - last(b.buyUnit) || bySave(a, b) },
  craft: { label: "Cheapest to craft", head: "Cheapest to craft first", cmp: (a, b) => last(a.craftUnit) - last(b.craftUnit) || bySave(a, b) },
  own: { label: "Materials worth most", head: "Most valuable materials first", cmp: (a, b) => b.ownUnit - a.ownUnit || bySave(a, b) },
  verdict: { label: "Craft it first, then buy it", head: "Craft it first, then buy it", cmp: (a, b) => (a.verdict === b.verdict ? 0 : a.verdict === "craft" ? -1 : 1) || bySave(a, b) },
  prof: { label: "Profession", head: "By profession", cmp: (a, b) => a.r.prof.localeCompare(b.r.prof) || bySave(a, b) },
};

const VERDICT = {
  buy: have => have ? "Sell the materials, buy it" : "Buy it",
  craft: () => "Craft it",
};
const verdictHtml = x => `<span class="cb-v cb-${x.verdict}">${VERDICT[x.verdict](state.have)}</span>`;
const unit = c => c == null ? `<span class="muted">not enough listed</span>` : gold(Math.round(c));

function detail(x, stats) {
  const book = makeBook(PRICES, state.faction, state.neutral);
  const perDay = id => { const s = stats.ok ? stats.stat(id) : null; return s && s.units ? ` · ~${s.perDay < 10 ? s.perDay.toFixed(1) : Math.round(s.perDay)} off the AH per day` : ""; };
  const mats = x.parts.map(p => {
    const it = ITEMS[p.id] || {};
    const ah = minPrice(book, p.id);
    const src = it.v ? `vendor ${gold(it.v)}` : ah ? `AH from ${gold(ah)}, ${listed(book, p.id)} listed` : `<span class="muted">not on your AH</span>`;
    return `<li>${p.need} × ${link(p.id)} (${p.n} per craft): ${src}${perDay(p.id)}. Buying them: ${p.cost == null ? `<span class="muted">not enough listed</span>` : gold(p.cost)}; yours are worth ${gold(Math.round(p.own))}${it.v ? " (vendor price)" : " sold"}.</li>`;
  }).join("");
  const r = x.r;
  return `<tr class="detail"><td colspan="6">
    <p>${esc(r.prof)} ${r.learn}${r.needs ? ` · needs ${esc(r.needs)}` : ""} · makes ${x.out} per craft, so ${state.qty} take${x.crafts === 1 ? "s" : ""} ${x.crafts} craft${x.crafts === 1 ? "" : "s"}${x.made > state.qty ? ` (${x.made} made)` : ""}.</p>
    <ul>${mats}</ul>
    <p>Buying ${state.qty} × ${link(r.item)}: ${x.buy == null ? `only ${listed(book, r.item)} listed` : gold(x.buy)}${perDay(r.item)}.</p>
  </td></tr>`;
}

function render() {
  if (!PRICES) return;
  const house = PRICES.factions[state.faction].house.name;
  $("#market").textContent = `${PRICES.region} · ${PRICES.ruleset.name} · ${house}${state.neutral ? " + Blackwater" : ""}`;
  const stats = salesStats(SALES, [state.faction]);
  const all = rows();
  const top = all.find(x => x.save != null);
  const what = x => `${VERDICT[x.verdict](state.have).toLowerCase()}: ${state.qty} × ${esc(name(x.r.item))}`;
  $("#hero").innerHTML = top
    ? `<div class="hero-main"><div class="eyebrow">Biggest saving for ${state.qty} of an item${state.have ? ", with your own materials" : ""}</div>
        <div class="hero-val"><b class="pos">+${gold(Math.round(top.save))}</b> <span>saved if you ${VERDICT[top.verdict](state.have).toLowerCase()}</span></div>
        <div class="hero-what">${link(top.r.item)}: buy ${unit(top.buyUnit)} each · craft ${unit(state.have ? top.ownUnit : top.craftUnit)} each${state.have ? " (your materials' sale value)" : ""}</div></div>
       <div class="hero-alt"><div class="eyebrow">Next</div>${all.filter(x => x.save != null).slice(1, 5).map(x =>
        `<div class="alt"><span><span class="${qcls(x.r.item)}">${esc(name(x.r.item))}</span><small>${what(x)}</small></span><b class="pos">+${gold(Math.round(x.save))}</b></div>`).join("") || `<div class="alt"><span>No others above your filter</span></div>`}</div>`
    : `<div class="hero-main"><div class="eyebrow">Craft or buy</div><div class="hero-val">Nothing <span>matches these settings</span></div>
        <div class="hero-what">Try another profession, "Show all", or untick "Only crafting materials".</div></div>`;

  // Top 10 where buying beats crafting (with "I already have them": selling the materials and buying the item).
  const buys = all.filter(x => x.verdict === "buy" && x.save != null).sort(bySave).slice(0, 10);
  $("#topBuyHead").textContent = state.have ? "Top 10: sell your materials and buy it instead" : "Top 10: buy it instead of crafting";
  $("#topBuyNote").textContent = state.have
    ? `Your materials sell for more than the item costs. Savings for ${state.qty} of each.`
    : `The materials cost more than the finished item. Savings for ${state.qty} of each.`;
  $("#topBuy").innerHTML = buys.map((x, i) => `<tr>
      <td class="c-rank">${i + 1}</td>
      <td class="c-name"><b>${link(x.r.item)}</b> <small class="muted">${esc(x.r.prof)}${x.out > 1 ? ` · makes ${x.out}` : ""}</small></td>
      <td class="num c-buy" data-label="Buy">${unit(x.buyUnit)}</td>
      <td class="num c-craft" data-label="${state.have ? "Mats sell for" : "Craft"}">${unit(state.have ? x.ownUnit : x.craftUnit)}</td>
      <td class="num pf"><span class="pos">+${gold(Math.round(x.save))}</span></td></tr>`).join("")
    || `<tr><td colspan="5" class="empty">Nothing is cheaper to buy than to craft with these settings.</td></tr>`;
  $("#topBuyCraftHead").textContent = state.have ? "Your materials sell for (each)" : "Craft each";
  $("#sortHead").textContent = (SORTS[state.sort] || SORTS.save).head;
  for (const th of document.querySelectorAll("table.cb th[data-sort]")) th.setAttribute("aria-sort", th.dataset.sort === state.sort ? (state.sort === "name" || state.sort === "buy" || state.sort === "craft" ? "ascending" : "descending") : "none");
  $("#rows").innerHTML = all.slice(0, MAX_ROWS).map(x => {
    const open = state.open.has(x.key);
    return `<tr class="row${open ? " open" : ""}" data-key="${x.key}" tabindex="0" aria-expanded="${open}">
      <td class="c-name"><span class="caret" aria-hidden="true">▸</span> <b>${link(x.r.item)}</b> <small class="muted">${esc(x.r.prof)}${x.out > 1 ? ` · makes ${x.out}` : ""}</small></td>
      <td class="num c-buy" data-label="Buy">${unit(x.buyUnit)}</td>
      <td class="num c-craft" data-label="Craft">${unit(x.craftUnit)}</td>
      <td class="num c-own" data-label="Mats sell for">${gold(Math.round(x.ownUnit))}</td>
      <td class="c-best">${verdictHtml(x)}</td>
      <td class="num pf">${x.save == null ? `<span class="muted">—</span>` : `<span class="pos">+${gold(Math.round(x.save))}</span>`}</td>
    </tr>${open ? detail(x, stats) : ""}`;
  }).join("")
    + (all.length > MAX_ROWS ? `<tr><td colspan="6" class="empty">Showing the first ${MAX_ROWS} of ${all.length}. Pick a profession or search to narrow it down.</td></tr>` : "")
    || `<tr><td colspan="6" class="empty">Nothing matches these settings.</td></tr>`;
}

function bind() {
  bindFaction(state, render);
  const profs = [...new Set(RECIPES.map(r => r.prof))].sort();
  const pf = $("#prof");
  pf.innerHTML = `<option value="">All professions</option>` + profs.map(p => `<option>${esc(p)}</option>`).join("");
  pf.value = state.prof; if (pf.value !== state.prof) state.prof = "";
  pf.onchange = () => { state.prof = pf.value; store.set("cb:prof", state.prof); render(); };
  const hv = $("#have"); hv.value = state.have ? "have" : "buy";
  hv.onchange = () => { state.have = hv.value === "have"; store.set("cb:have", state.have); render(); };
  const qt = $("#qty"); qt.value = state.qty;
  qt.oninput = () => { if (!qt.value) return; state.qty = Math.max(1, Math.min(1000, qt.value | 0)); store.set("cb:qty", state.qty); render(); };
  const mn = $("#min"); mn.value = String(state.min); if (mn.value !== String(state.min)) { state.min = 100; mn.value = "100"; }
  mn.onchange = () => { state.min = Number(mn.value); store.set("cb:min", state.min); render(); };
  const so = $("#sort");
  so.innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("");
  so.value = state.sort; if (so.value !== state.sort) { state.sort = "save"; so.value = "save"; }
  const setSort = k => { state.sort = k; so.value = k; store.set("cb:sort", k); render(); };
  so.onchange = () => setSort(so.value);
  for (const th of document.querySelectorAll("table.cb th[data-sort]")) {
    th.tabIndex = 0;
    th.onclick = () => setSort(th.dataset.sort);
    th.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSort(th.dataset.sort); } };
  }
  const mt = $("#mats"); mt.checked = state.mats;
  mt.onchange = () => { state.mats = mt.checked; store.set("cb:matsOnly", state.mats); render(); };
  const nt = $("#neutral"); nt.checked = state.neutral;
  nt.onchange = () => { state.neutral = nt.checked; store.set("neutral", state.neutral); render(); };
  const s = $("#search"); s.oninput = () => { state.q = s.value; render(); };
  const toggle = tr => { const k = tr.dataset.key; state.open.has(k) ? state.open.delete(k) : state.open.add(k); render(); };
  $("#rows").onclick = e => { const tr = e.target.closest("tr.row"); if (tr && !e.target.closest("a")) toggle(tr); };
  $("#rows").onkeydown = e => { const tr = e.target.closest("tr.row"); if (tr && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(tr); } };
}

const status = () => { $("#status").innerHTML = `Prices updated <b>${ago(PRICES.updated)}</b>`; };

async function refresh() {
  try {
    const p = await loadPrices();
    if (p.updated !== PRICES?.updated) { PRICES = p; SALES = await loadJson("data/sales.json?t=" + Date.now()).catch(() => SALES); render(); }
  } catch { /* keep what we have */ }
  if (PRICES) status();
}

async function load() {
  try {
    const [p, rec, sales] = await Promise.all([loadPrices(), loadJson("data/recipes.json"), loadJson("data/sales.json?t=" + Date.now()).catch(() => null)]);
    PRICES = p; REC = rec; SALES = sales; ITEMS = rec.items;
    RECIPES = rec.professions.flatMap(pr => pr.recipes.map(r => ({ ...r, prof: pr.name })));
    USED = new Set(RECIPES.flatMap(r => (r.reagents || []).map(([id]) => +id)));
    status();
    bind(); render();
    setInterval(refresh, 10 * 60 * 1000);
  } catch (e) {
    console.error(e);
    $("#status").textContent = "Could not load data. Try again shortly.";
    $("#status").classList.add("err");
  }
}
load();
