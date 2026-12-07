// Craft or buy (fork-only page): for every craftable item on the auction house, is it cheaper to buy it or to
// craft it, and if you already have the materials, are they worth more sold than the item costs to buy?
// Prices: data/prices.json (order book on your faction's house, Blackwater optional); recipes: data/recipes.json;
// "off the AH per day": data/sales.json.
import { $, store, esc, gold, makeBook, buyCost, listed, minPrice, loadPrices, loadJson, ago, bindFaction, wh, salesStats, marketTrend, stockNote, RARE_STATIONS, stationNote, stationWhere } from "./common.js";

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
let PRICES, REC, SALES, TRENDS, ITEMS, RECIPES, USED, specHidden = new Set();

// Market trends, as on Money making (same thresholds): data/trends.json from the price bot, sales.json as fallback.
const FALLING = -0.05;   // price falling 5%+ a day
const SUPPLY_UP = 0.5;   // 50%+ more units listed than 24 h ago
const OVER_DAYS = 3;     // more than 3 days of supply listed
const rate = n => !isFinite(n) ? "∞" : n >= 10 ? Math.round(n).toLocaleString("en-GB") : n >= 1 ? n.toFixed(1) : n > 0 ? n.toFixed(2) : "0";
// Listings counted on your faction's house only (Blackwater left out, as on Money making), to match its sales and trends.
let OWN_BOOK = null;
function market(book, stats, id) {
  const t = marketTrend(TRENDS, SALES, state.faction, id), n = listed(OWN_BOOK || book, id);
  const perDay = stats.ok ? stats.stat(id).perDay : null;
  const days = perDay == null ? null : perDay > 0 ? n / perDay : n > 0 ? Infinity : 0;
  const flags = [];
  if (t && t.perDay <= FALLING) flags.push(["price falling", `Down about ${Math.round(-t.perDay * 100)}% a day (${t.src})`]);
  if (t?.supply != null && t.supply >= SUPPLY_UP) flags.push(["supply rising", `${Math.round(t.supply * 100)}% more listed than 24 h ago: others are making it too`]);
  if (days != null && days > OVER_DAYS) flags.push(["oversupplied", `${days === Infinity ? "Nothing went off the AH" : rate(days) + " days of supply"} listed`]);
  return { t, n, perDay, days, flags };
}
const arrow = t => !t || Math.abs(t.pct) < 0.1 ? ""
  : ` <span class="cb-trend ${t.pct > 0 ? "up" : "down"}" title="${esc(t.src)}: ${t.pct > 0 ? "+" : ""}${Math.round(t.pct * 100)}%">${t.pct > 0 ? "▲" : "▼"}${Math.abs(Math.round(t.pct * 100))}%</span>`;
const flagChips = m => m.flags.map(([t, why]) => ` <span class="cb-flag" title="${esc(why)}">${esc(t)}</span>`).join("");
// "275 listed, 30% more than 24 h ago · ~12 off the AH per day · 23 days of supply · price ▲12%" (days only for what you'd sell)
const marketLine = (m, sell = true) => [
  `${m.n.toLocaleString("en-GB")} listed${m.t?.supply != null && Math.abs(m.t.supply) >= 0.1 ? `, ${Math.round(Math.abs(m.t.supply) * 100)}% ${m.t.supply > 0 ? "more" : "fewer"} than 24 h ago` : ""}`,
  m.perDay != null && m.perDay > 0 ? `~${rate(m.perDay)} off the AH per day` : "",
  sell && m.days != null && m.n ? `${rate(m.days)} day${m.days === 1 ? "" : "s"} of supply` : "",
  m.t && Math.abs(m.t.pct) >= 0.01 ? `price ${m.t.pct > 0 ? "▲" : "▼"}${Math.abs(Math.round(m.t.pct * 100))}% (${esc(m.t.src)})` : "",
].filter(Boolean).join(" · ");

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
// What the pattern costs, for recipes learned from one (as on Money making): the cheaper of your auction house and
// the vendor, unless the vendor or quest is the other faction's. { cost: null, unknown: true } = not for sale.
const otherFaction = r => { const f = r.src?.faction; return !!f && f !== "Both" && f.toLowerCase() !== state.faction; };
function patternCost(book, r) {
  if (r.source !== "item") return null;
  let best = null;
  const vendorOk = !otherFaction(r);
  const ids = r.recipeItems?.length ? r.recipeItems : r.src?.item ? [r.src.item] : [];
  const take = (cost, id, from) => { if (cost != null && (!best || cost < best.cost)) best = { cost, id, from }; };
  for (const id of ids) { take(minPrice(book, id), id, "ah"); if (vendorOk) take(ITEMS[id]?.v ?? null, id, "vendor"); }
  if (vendorOk && srcOk(r) && r.src.k === "vendor" && r.src.cost) take(r.src.cost, r.src.item ?? ids[0], "vendor"); // the vendor's price in the recipe data
  return best || { cost: null, unknown: true, ids };
}
// The recipe's source (vendor, quest, drop) is trusted only when it names the recipe's own pattern item, or the
// recipe has none: a few point at another game version's copy (Flask of Distilled Wisdom → a Burning Crusade vendor).
const srcOk = r => !!r.src && (!r.src.item || !r.recipeItems?.length || r.recipeItems.includes(r.src.item));
// Why a pattern has no price, in words.
function patternWhere(r) {
  const s = srcOk(r) ? r.src : {};
  if (s.k === "quest") return `a reward from the quest "${esc(s.quest)}"${otherFaction(r) ? ` (a ${esc(s.faction)} quest)` : ""}`;
  if (s.k === "vendor") return otherFaction(r) ? `sold by ${esc(s.npc || "a vendor")}, a ${esc(s.faction)} vendor: buy it on the AH when someone lists one` : `sold by ${esc(s.npc || "a vendor")}`;
  if (s.k === "drop") return `a drop${s.from ? ` (${esc(s.from)})` : ""}`;
  return s.k === "new" ? "source not known yet (new in Forever)" : "source not known";
}
// Warnings next to the name, as on Money making: red when a quest comes first (a specialization, or a pattern only a
// quest gives), yellow for the crafting station (red for a rare one like the Black Anvil).
function gateTag(r, pat) {
  const gates = [];
  if (r.spec) { const n = REC.specs?.[r.spec]?.name || "Specialization"; gates.push({ short: `${n} only`, long: `Needs the ${n} specialization, learned from a quest chain` }); }
  if (r.src?.k === "quest" && srcOk(r) && (!pat || pat.unknown)) gates.push({ short: otherFaction(r) ? `${r.src.faction} quest` : "Quest", long: `The pattern is a reward from the quest "${r.src.quest}"${otherFaction(r) ? `, which only ${r.src.faction} can do` : ""}` });
  return gates.map(g => ` <span class="tag gate" title="${esc(g.long)}">⚠ ${esc(g.short)}</span>`).join("");
}
// No chip for the stations everyone can use (town anvils and forges, a campfire); the details still name them.
const EVERYWHERE = new Set(["Anvil", "Forge", "Cooking Fire"]);
const stationChip = n => !n || EVERYWHERE.has(n) ? "" : ` <span class="tag ${RARE_STATIONS.has(n) ? "gate" : "station"}" title="${esc(stationNote(n))}">⚠ ${esc(n)}</span>`;
// A camp station (Sewing Machine, Loom, …) is itself crafted: who makes it, and what it and its blueprint cost.
function campWhere(book, n) {
  const want = n.toLowerCase(), c = RECIPES.find(x => x.cat === "Camping" && x.name.toLowerCase().startsWith(want)); // "Alchemy Lab" → Alchemy Laboratory
  if (!c) return esc(stationWhere(n));
  const own = c.item && minPrice(book, c.item), bp = (c.recipeItems || []).map(id => [id, minPrice(book, id)]).find(([, v]) => v);
  return `a camp station you place: ${esc(c.prof)} ${c.learn} makes it${bp ? ` from ${wh(bp[0], name(bp[0]))} (${gold(bp[1])} on your AH)` : ""}${own ? `, or buy one for ${gold(own)}` : ""}. Or use one someone puts down.`;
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
  specHidden = new Set();
  for (const r of RECIPES) {
    if (!r.item || !r.reagents?.length) continue;
    if (state.prof && r.prof !== state.prof) continue;
    if (state.mats && !USED.has(r.item)) continue;
    if (q && !name(r.item).toLowerCase().includes(q)) continue;
    if (!book[r.item]?.length) continue;                       // only items you could buy instead
    if (r.spec && !specOk(r)) { if (!Number(mySpec[r.prof])) specHidden.add(r.item); continue; } // counted only where no specialization is picked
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
    const row = { key: `${r.id}`, r, out, crafts, made, buy, buyUnit, craftUnit, ownUnit, parts, short, verdict, save, pat: patternCost(book, r) };
    const prev = best.get(r.item);                             // several recipes for one item: keep the cheaper craft
    if (!prev || (craftCmp ?? Infinity) < ((state.have ? prev.ownUnit : prev.craftUnit) ?? Infinity)) best.set(r.item, row);
  }
  for (const id of best.keys()) specHidden.delete(id);       // shown through another recipe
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
  const mats = x.parts.map(p => {
    const it = ITEMS[p.id] || {};
    const ah = minPrice(book, p.id);
    const src = it.v ? `vendor ${gold(it.v)}` : ah ? `AH from ${gold(ah)} · ${marketLine(market(book, stats, p.id), false)}` : `<span class="muted">not on your AH</span>`;
    return `<li>${p.need} × ${link(p.id)} (${p.n} per craft): ${src}. Buying them: ${p.cost == null ? `<span class="muted">not enough listed</span>` : gold(p.cost)}; yours are worth ${gold(Math.round(p.own))}${it.v ? " (vendor price)" : " sold"}.</li>`;
  }).join("");
  const r = x.r, pat = x.pat;
  const perItem = x.verdict === "craft" && x.save > 0 ? x.save / state.qty : 0;
  const patLine = !pat ? "" : `<p>${pat.unknown
    ? `Pattern: not on your AH or at a vendor you can use: ${patternWhere(r)}${pat.ids?.length ? " · " + pat.ids.map(id => wh(id, ITEMS[id] ? name(id) : "the pattern")).join(", ") : ""}.`
    : `${wh(pat.id, ITEMS[pat.id] ? name(pat.id) : "The pattern")} costs ${gold(pat.cost)} ${pat.from === "ah" ? `on your AH (${listed(book, pat.id)} listed)` : `from ${esc((srcOk(r) && r.src.npc) || "a vendor")}`}${r.src?.k === "vendor" && stockNote(ITEMS[r.src.item ?? pat.id]) ? ` · <span class="neg">the vendor has ${stockNote(ITEMS[r.src.item ?? pat.id])}</span>` : ""}. "Craft it" doesn't include it${perItem ? `: it pays back after ${Math.ceil(pat.cost / perItem)} crafted${Math.ceil(pat.cost / perItem) > state.qty ? `, <span class="neg">more than the ${state.qty} you're making</span>` : ""}` : ""}, unless you already know the recipe.`}</p>`;
  const spec = r.spec ? `<p class="neg">Needs the ${esc(REC.specs?.[r.spec]?.name || "a specialization")} specialization (a quest chain).</p>` : "";
  return `<tr class="detail"><td colspan="6">
    ${spec}${r.needs ? `<p><b>${EVERYWHERE.has(r.needs) ? "" : "⚠ "}Crafting station: ${esc(r.needs)}</b> · ${EVERYWHERE.has(r.needs) ? esc(stationWhere(r.needs)) : campWhere(book, r.needs)}</p>` : ""}${patLine}
    <p>${esc(r.prof)} ${r.learn} · makes ${x.out} per craft, so ${state.qty} take${x.crafts === 1 ? "s" : ""} ${x.crafts} craft${x.crafts === 1 ? "" : "s"}${x.made > state.qty ? ` (${x.made} made)` : ""}.</p>
    <ul>${mats}</ul>
    <p>Buying ${state.qty} × ${link(r.item)}: ${x.buy == null ? `only ${listed(book, r.item)} listed` : gold(x.buy)}. On your AH: ${marketLine(x.m)}.</p>
    ${x.m.flags.length ? `<ul class="cb-flags">${x.m.flags.map(([t, why]) => `<li><b>${esc(t)}</b>: ${esc(why)}${t === "price falling" ? (x.verdict === "buy" ? ". Buying a bit later may be cheaper" : ". Crafted ones you sell may fetch less tomorrow") : ""}.</li>`).join("")}</ul>` : ""}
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
        <div class="hero-what">${link(top.r.item)}: buy ${unit(top.buyUnit)} each · craft ${unit(state.have ? top.ownUnit : top.craftUnit)} each${state.have ? " (your materials' sale value)" : ""}${top.verdict === "craft" && top.pat && top.save > 0 ? (pb => ` · ${top.pat.unknown ? "pattern: no price" : `pattern ${gold(top.pat.cost)}, pays back after ${pb} crafted${pb > state.qty ? ` <span class="neg">(more than ${state.qty})</span>` : ""}`}, if you don't know it yet`)(top.pat.unknown ? 0 : Math.ceil(top.pat.cost / (top.save / state.qty))) : ""}</div></div>
       <div class="hero-alt"><div class="eyebrow">Next</div>${all.filter(x => x.save != null).slice(1, 5).map(x =>
        `<div class="alt"><span><span class="${qcls(x.r.item)}">${esc(name(x.r.item))}</span><small>${what(x)}</small></span><b class="pos">+${gold(Math.round(x.save))}</b></div>`).join("") || `<div class="alt"><span>No others above your filter</span></div>`}</div>`
    : all.length ? `<div class="hero-main"><div class="eyebrow">Craft or buy</div><div class="hero-val">No comparison <span>for these</span></div>
        <div class="hero-what">The item or some of its materials aren't listed on your AH, so buying and crafting can't both be priced. Open a row below to see what's missing.</div></div>`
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
  $("#specNote").innerHTML = specHidden.size ? `${specHidden.size} item${specHidden.size === 1 ? " needs" : "s need"} a specialization (Armorsmith, Tribal Leatherworking, …), so ${specHidden.size === 1 ? "it's" : "they're"} hidden until you pick yours on <a href="money.html">Money making</a> or the leveling page.` : "";
  for (const th of document.querySelectorAll("table.cb th[data-sort]")) th.setAttribute("aria-sort", th.dataset.sort === state.sort ? (state.sort === "name" || state.sort === "buy" || state.sort === "craft" ? "ascending" : "descending") : "none");
  const book = makeBook(PRICES, state.faction, state.neutral);
  OWN_BOOK = state.neutral ? makeBook(PRICES, state.faction, false) : book;
  $("#rows").innerHTML = all.slice(0, MAX_ROWS).map(x => {
    const open = state.open.has(x.key);
    x.m = market(book, stats, x.r.item);
    return `<tr class="row${open ? " open" : ""}" data-key="${x.key}" tabindex="0" aria-expanded="${open}">
      <td class="c-name"><div class="crate"><span class="caret" aria-hidden="true">▸</span><div><b>${link(x.r.item)}</b>${gateTag(x.r, x.pat)}${stationChip(x.r.needs)}<div class="meta">${[esc(x.r.prof), x.out > 1 ? `makes ${x.out}` : "",
        x.pat ? `<span class="pat-txt" title="Learned from a pattern">${x.pat.unknown ? "pattern: no price" : "pattern " + gold(x.pat.cost, { short: true })}</span>` : ""].filter(Boolean).join(" · ")}${flagChips(x.m)}</div></div></div></td>
      <td class="num c-buy" data-label="Buy">${unit(x.buyUnit)}${arrow(x.m.t)}</td>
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
    if (p.updated !== PRICES?.updated) {
      PRICES = p;
      [SALES, TRENDS] = await Promise.all([loadJson("data/sales.json?t=" + Date.now()).catch(() => SALES), loadJson("data/trends.json?t=" + Date.now()).catch(() => TRENDS)]);
      render();
    }
  } catch { /* keep what we have */ }
  if (PRICES) status();
}

async function load() {
  try {
    const [p, rec, sales, trends] = await Promise.all([loadPrices(), loadJson("data/recipes.json"), loadJson("data/sales.json?t=" + Date.now()).catch(() => null), loadJson("data/trends.json?t=" + Date.now()).catch(() => null)]);
    PRICES = p; REC = rec; SALES = sales; TRENDS = trends; ITEMS = rec.items;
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
