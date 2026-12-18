// Fork: "Favor recipes that sell" on the Merchant's Favor page. Which recipes the Favor vendors teach earn gold
// on your faction's AH, ranked by gold a day with the Money making tab's rules (its share, profit and margin
// settings). The Favor itself is a one-time price, so it isn't counted. Recipe list: data/favor-recipes.json
// (by hand, sources inside); items, reagents and prices: recipes.json and the price bot. Loads when the section
// scrolls near, because sales.json is large.
import { store, esc, gold, makeBook, listed, minPrice, loadPrices, loadJson, acquire, salesStats, marketTrend, projectPrice, wh, ago } from "./common.js";

// --- the Money making tab's rules (money.js; keep in step) ---
const AH_CUT = 0.95, DEPOSIT = 0.6 /* 24 h listing, as money.js */, MIN_HOURS = 6, GUESS_ABSORB = 0.25, CROWD_DAYS = 2, OVER_DAYS = 3, SELL_DAYS = 1, SPIKE = 1.5;
const MAX_CRAFTS_DAY = 100, MAX_GEAR_DAY = 20, MAX_DEPTH = 200;
const NO_STACK = /Robes|Vests|Gauntlets|Chestguards|Gloves|Boots|Shoes|Legguards|Belts|Leggings|Cloaks|Hoods|Spaulders|Helmets|Pauldrons|Bracers|Shirts|Headgear|Weapons|Maces|Swords|Axes|Daggers|Polearms|Staves|Wands|Fist|Thrown|Off-Hands|Shields|Bags|Quivers|Pouches|Relics|Occasion|Rods|^Devices$|Gadgets|Pets/;

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const pl = c => c == null || !isFinite(c) ? "—"
  : `<span class="${Math.round(c) > 0 ? "pos" : Math.round(c) < 0 ? "neg" : ""}">${Math.round(c) > 0 ? "+" : ""}${gold(c)}</span>`;
const rate = n => !isFinite(n) ? "∞" : n >= 10 ? Math.round(n).toLocaleString("en-GB") : n >= 1 ? n.toFixed(1) : n > 0 ? n.toFixed(2) : "0";
const n0 = x => Math.round(x).toLocaleString("en-GB");
const SHORT = { Alchemy: "Alch", Blacksmithing: "BS", Enchanting: "Ench", Engineering: "Eng", Leatherworking: "LW", Tailoring: "Tail", Cooking: "Cook" };

const sec = document.createElement("section");
sec.className = "panel ff";
sec.id = "favor-recipes";
sec.innerHTML = `<div class="panel-head"><div><h2>Favor recipes that sell</h2>
  <p id="ffIntro">Which recipes the Favor vendors teach earn gold on your auction house.</p></div></div>
  <div id="ffBody"><p class="empty">Loading prices and a week of sales…</p></div>`;
const crates = [...document.querySelectorAll("main section.panel")].find(s => s.querySelector("#rows"));
if (crates) crates.after(sec);


let LIST, REC, ITEMS, PRICES, SALES, TRENDS, BY_NAME, started = false;
const open = new Set();
const MIN_DAY = 5 * 10000; // a recipe earning under 5g a day isn't shown as a pick (folded with the losers)
const THIN_LISTED = 5;     // fewer listed than this: "thin market" tag
const CAMP = { horde: "Durotar Supply and Logistics, outside the Crossroads in the Barrens", alliance: "the Azeroth Commerce Authority at Three Corners in Redridge" };
// Names compare without case, spaces or punctuation: the game data spells "Off-Hand" where guides write "Off Hand".
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

async function start() {
  if (started) return; started = true;
  const t = "?t=" + Math.floor(Date.now() / 300000);
  try {
    [LIST, REC, PRICES, SALES, TRENDS] = await Promise.all([loadJson("data/favor-recipes.json" + t), loadJson("data/recipes.json"), loadPrices(),
      loadJson("data/sales.json" + t), loadJson("data/trends.json" + t).catch(() => null)]);
  } catch (e) {
    sec.querySelector("#ffBody").innerHTML = `<p class="empty">Couldn't load prices or sales right now. Reload the page to try again.</p>`;
    return;
  }
  ITEMS = REC.items;
  BY_NAME = new Map();
  for (const p of REC.professions) for (const r of p.recipes) BY_NAME.set(p.name + "|" + norm(r.name), { ...r, prof: p.name });
  render();
  new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ["data-faction"] });
  // other settings on this page (the Blackwater AH box) change reagent prices too
  document.querySelector("main")?.addEventListener("change", ev => { if (!sec.contains(ev.target)) requestAnimationFrame(render); });
}
if (crates) {
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: "800px 0px" });
  io.observe(sec);
}

const findRecipe = (prof, name) => BY_NAME.get(prof + "|" + norm(name)) || null;

function evaluate(r, env) {
  const id = r.item, it = ITEMS[id] || {};
  const st = env.sales.stat(id);
  const minList = minPrice(env.sellBook, id), nListed = listed(env.sellBook, id), levels = env.sellBook[id]?.length || 0;
  const vend = it.s > 0 ? it.s : null;
  if (minList == null && st.avg == null) return { kind: "unlisted" };
  const tr = marketTrend(TRENDS, SALES, env.faction, id);
  const today = minList != null && st.avg != null ? Math.min(minList, st.avg) : (minList ?? st.avg);
  const gross = projectPrice(today, tr, SELL_DAYS);
  const guess = !env.sales.ok;
  const perDay = guess ? nListed * GUESS_ABSORB : st.perDay;
  const supplyDays = guess ? null : perDay > 0 ? nListed / perDay : nListed > 0 ? Infinity : 0;
  const over = supplyDays != null && supplyDays > OVER_DAYS;
  const deposit = vend ? Math.round(vend * DEPOSIT) * (over ? 2 : 1) : 0;
  const ahNet = Math.floor(gross * AH_CUT) - deposit;
  if (vend != null && ahNet <= vend) return { kind: "vendor" };
  // Money making's "risky" flags: these rows are hidden there unless "show risky" is ticked
  let risk = null;
  if (!guess && st.units < env.minSales) risk = `only ${n0(st.units)} sold in ${Math.round(env.sales.hours / 24)} days`;
  if (st.units === 0 && levels <= 1) risk = "one listing and nothing sold";
  if (tr && tr.pct > SPIKE - 1) risk = `price up ${Math.round(tr.pct * 100)}%, possibly manipulated`;
  let share = env.share;
  if (supplyDays != null && supplyDays > CROWD_DAYS) share *= CROWD_DAYS / supplyDays;
  const cap = NO_STACK.test(r.cat || "") ? MAX_GEAR_DAY : MAX_CRAFTS_DAY;
  let crafts = Math.min(cap, perDay * share / r.qty);
  const capped = crafts === cap;
  const mats = n => {
    let cost = 0; const parts = [];
    for (const [rid, q] of r.reagents) {
      const a = acquire(env.ctx, rid, q * n);
      if (!a) return null;
      cost += a.cost; parts.push({ id: rid, q, each: a.cost / n, how: a.plan[0]?.[0] });
    }
    return { cost, parts };
  };
  const one = mats(1);
  if (!one) return { kind: "noreagents" };
  let n = Math.min(MAX_DEPTH, Math.max(1, Math.ceil(crafts))), deep = n === 1 ? one : mats(n);
  if (!deep) {
    let lo = 1, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (mats(m)) lo = m; else hi = m; }
    n = lo; deep = lo === 1 ? one : mats(lo); crafts = Math.min(crafts, lo);
  }
  const cost = deep.cost / n;
  const profit = ahNet * r.qty - cost - env.hourCopper * (r.t || 0); // crafting time at what an hour is worth, as money.js
  const margin = cost > 0 ? profit / cost : profit > 0 ? Infinity : 0;
  return { kind: "sells", st, minList, nListed, today, ahNet, deposit, perDay, supplyDays, share, crafts, cost, parts: deep.parts, profit, margin, capped,
    daily: profit * crafts, guess, risk, soldAvg: st.avg != null && minList != null && st.avg < minList };
}

function render() {
  if (!LIST) return;
  const focusKey = document.activeElement?.closest?.("#favor-recipes tr.ff-row")?.dataset.k;
  const faction = document.body.dataset.faction || store.get("faction", "horde");
  const profsSaved = Object.fromEntries(Object.entries((v => v && typeof v === "object" ? v : {})(store.get("mm:profs", {}))).filter(([, s]) => num(s, 0) > 0));
  const mine = Object.keys(profsSaved);
  const share = (v => [0.1, 0.25, 0.5, 0.75, 1].includes(v) ? v : 0.5)(store.get("mm:share", 0.5));
  // as money.js reads them (an old saved 10s or 0s minimum moves to 1s once there)
  const minProfit = (v => (v === 10 && !store.get("mm:minProfitV2", false)) || (v === 0 && !store.get("mm:minProfitV3", false)) ? 1 : v)(num(store.get("mm:minProfit", 1), 1));
  const minMargin = num(store.get("mm:minMargin", 5), 5), showRisky = !!store.get("mm:risky", false);
  const book = makeBook(PRICES, faction, store.get("neutral", false)), sellBook = makeBook(PRICES, faction, false);
  const sales = salesStats(SALES, [faction], MIN_HOURS);
  const makers = new Map();
  for (const p of REC.professions) for (const r of p.recipes)
    if (r.item && (!mine.length || (p.name in profsSaved && (r.learn || 0) <= num(profsSaved[p.name], 300)))) (makers.get(r.item) || makers.set(r.item, []).get(r.item)).push(r);
  const hourCopper = Math.max(0, num(store.get("lv:hourValue", 10), 10)) * 10000 / 3600; // copper per second of crafting (money.js "An hour is worth")
  const ctx = { book, makers, items: ITEMS, can: () => true, timeCost: r2 => hourCopper * (r2.t || 0) };
  const env = { faction, sellBook, sales, ctx, share, hourCopper, minSales: num(store.get("mm:minSales", 5), 5) };

  const now = [], later = [], weak = [], gear = [], enchants = [], missing = [];
  for (const [prof, name, skill, favor, rep] of LIST.recipes) {
    if (mine.length && !(prof in profsSaved)) continue;
    const r = findRecipe(prof, name);
    const row = { prof, name, skill, favor, rep, r, mySkill: mine.length ? num(profsSaved[prof], 300) : null, unconfirmed: (LIST.unconfirmed || []).includes(name) };
    if (!r) { missing.push(row); continue; }
    if (!r.item) { enchants.push(row); continue; }
    const e = evaluate(r, env);
    row.e = e;
    if (e.kind === "unlisted") (NO_STACK.test(r.cat || "") ? gear : weak).push(row);
    else if (e.kind === "sells" && (!e.risk || showRisky) && e.profit >= minProfit * 100 && e.margin * 100 >= minMargin && e.daily >= MIN_DAY)
      (row.mySkill != null && skill > row.mySkill ? later : now).push(row);
    else weak.push(row);
  }
  now.sort((a, b) => b.e.daily - a.e.daily);
  later.sort((a, b) => b.e.daily - a.e.daily);
  const val = x => x.e.kind === "sells" ? x.e.daily : -1e12;
  weak.sort((a, b) => val(b) - val(a));

  const profsText = mine.length
    ? `For your professions on Money making: ${mine.map(p => `${esc(p)} ${num(profsSaved[p], 300)}`).join(", ")} · <a href="money.html">change</a>.`
    : `For every profession · <a href="money.html">pick yours on Money making</a> to see only those.`;
  sec.querySelector("#ffIntro").innerHTML = `Which recipes the Favor vendors teach earn gold on your auction house, best first: at least 5g a day at your ${Math.round(share * 100)}% share of what leaves the AH, with Money making's rules. The Favor is a one-time price, so it isn't counted. Buy them from ${CAMP[faction] || CAMP.horde}; Friendly and Honored are your reputation with that camp. ${profsText}`;

  const favorTxt = x => `${x.favor} Favor${x.unconfirmed ? " (unconfirmed)" : ""}`;
  const needs = x => `${SHORT[x.prof] || esc(x.prof)} ${x.skill}${x.rep ? ` · ${x.rep}` : ""} · ${favorTxt(x)}`;
  const key = x => x.prof + "|" + x.name;
  const detail = x => {
    const e = x.e;
    const priceWhy = e.soldAvg ? `the average sale this week; the cheapest listing is ${gold(e.minList)}` : e.minList != null ? "the cheapest listing" : "the average sale this week";
    return `<tr class="detail"><td colspan="4"><div class="ff-detail">
      <p><b>Sells for</b> ${gold(e.today)}, ${priceWhy}. You get ${gold(e.ahNet)} each after the 5% cut${e.deposit ? ` and the ${gold(e.deposit)} deposit` : ""}${x.r.qty > 1 ? `, ${x.r.qty} per craft` : ""}.</p>
      <p><b>Materials</b> ${gold(e.cost)} a craft: ${e.parts.map(p => `${p.q} × ${wh(p.id, ITEMS[p.id]?.n || "Item " + p.id)} ${gold(p.each)}${p.how === "vendor" ? " (vendor)" : p.how === "craft" ? " (crafted)" : ""}`).join(", ")}.</p>
      <p><b>Market</b> ${rate(e.perDay)} off the AH per day, ${n0(e.nListed)} listed${e.supplyDays != null && e.nListed ? ` (${rate(e.supplyDays)} days of supply)` : ""}. We count ${rate(e.crafts)} craft${e.crafts === 1 ? "" : "s"} a day: ${e.capped ? "the most we count in a day (your share would be more)" : `your ${Math.round(e.share * 100)}% share${e.share < env.share ? ", cut because the market is crowded" : ""}`}.${e.risk ? ` <span class="neg">Risky: ${esc(e.risk)}.</span>` : ""}</p>
    </div></td></tr>`;
  };
  const rowHtml = x => {
    const k = key(x), isOpen = open.has(k), e = x.e;
    const above = x.mySkill != null && x.skill > x.mySkill;
    return `<tr class="ff-row${isOpen ? " open" : ""}" data-k="${esc(k)}" tabindex="0" aria-expanded="${isOpen}">
      <td class="c-name"><div class="crate"><span class="caret" aria-hidden="true">▸</span><div><b>${wh(x.r.item, x.name)}</b><div class="meta">${needs(x)}${above ? ` · <span class="ff-later">needs ${SHORT[x.prof] || esc(x.prof)} ${x.skill}, you have ${x.mySkill}</span>` : ""}${e.nListed < THIN_LISTED ? ` <span class="tag ff-thin" title="So few listed that the price could move with one sale">thin market</span>` : ""}</div></div></div></td>
      <td class="num ff-p" data-label="Profit each">${pl(e.profit)}</td>
      <td class="num ff-o" data-label="Off the AH">${rate(e.perDay)}/day<small>${n0(e.nListed)} listed</small></td>
      <td class="num pf ff-d" data-label="A day"><b>${pl(e.daily)}</b><small>${rate(e.crafts)} craft${e.crafts === 1 ? "" : "s"}</small></td>
    </tr>${isOpen ? detail(x) : ""}`;
  };
  const table = rows => `<div class="table-scroll"><table class="rank cards ff-table">
      <thead><tr><th>Recipe</th><th class="num">Profit each</th><th class="num">Off the AH</th><th class="num">A day</th></tr></thead>
      <tbody>${rows.map(rowHtml).join("")}</tbody></table></div>`;
  const days = Math.max(1, Math.round(sales.hours / 24));
  const weakWhy = x => {
    const e = x.e;
    if (e.kind === "unlisted") return `nobody has listed it in ${days} days`;
    if (e.kind === "vendor") return "the vendor pays more than the AH";
    if (e.kind === "noreagents") return "its materials aren't on the AH";
    if (e.profit < 0) return `${pl(e.profit)} each`;
    if (e.risk && !showRisky) return `${pl(e.profit)} each, but ${esc(e.risk)}`;
    if (e.profit < minProfit * 100) return `${pl(e.profit)} each, under your ${minProfit}s minimum`;
    if (e.margin * 100 < minMargin) return `${pl(e.profit)} each (${pl(e.daily)} a day), but only a ${Math.max(0, Math.round(e.margin * 100))}% margin on ${gold(e.cost)} of materials; your minimum is ${minMargin}%`;
    if (e.daily <= 0) return `${pl(e.profit)} each, but nothing sold this week`;
    return `${pl(e.profit)} each, ${pl(e.daily)} a day`;
  };
  const nameList = rows => rows.map(x => `${x.r ? wh(x.r.item || 0, x.name) : esc(x.name)} <span class="faint">${SHORT[x.prof] || esc(x.prof)} ${x.skill}${x.rep ? " · " + x.rep : ""}${x.unconfirmed ? " · Favor unconfirmed" : ""}</span>`);
  const fold = (title, items) => `<details class="more ff-more"><summary>${title}</summary><ul class="ff-list">${items.map(i => `<li>${i}</li>`).join("")}</ul></details>`;
  const lostNames = mine.length ? "your professions'" : "the";

  sec.querySelector("#ffBody").innerHTML = `
    ${now.length ? table(now) : `<p class="empty">None of ${lostNames} Favor recipes ${later.length ? "you can learn now " : ""}earns 5g a day on the ${faction === "horde" ? "Horde" : "Alliance"} AH right now.</p>`}
    ${later.length ? `<h3 class="ff-sub">Once your skill is higher</h3>${table(later)}` : ""}
    ${weak.length ? fold(`${weak.length} more lose money or earn under 5g a day at today's prices`, weak.map(x => `${wh(x.r.item, x.name)} <span class="faint">${SHORT[x.prof] || esc(x.prof)} ${x.skill}${x.rep ? " · " + x.rep : ""}</span>: ${weakWhy(x)}`)) : ""}
    ${gear.length ? fold(`${gear.length} gear recipe${gear.length === 1 ? "" : "s"}: buy to wear, not to sell`, [`Nobody has listed what these make in ${days} day${days === 1 ? "" : "s"}. We checked 5 on Wowhead (Thorium Greatmace, Netherlight Cuffs, Stormrider's Leather Kilt, Enriched Thorium Helm, Stalker's Mail Belt): all bind on pickup, and the rest are probably the same.`, ...nameList(gear)]) : ""}
    ${enchants.length ? fold(`${enchants.length} enchant${enchants.length === 1 ? "" : "s"}: can't go on the AH, only sold as a service`, nameList(enchants)) : ""}
    <ul class="ff-notes">
      ${missing.length ? `<li>Not in the game data yet, so not priced: ${missing.map(x => esc(x.name)).join(", ")}.</li>` : ""}
      <li class="faint">Recipe list checked ${esc(LIST.checked)} from guide sites (timesaver.gg, wow-professions.com, method.gg); both camps sell the same recipes. Prices updated ${ago(PRICES.updated)}.</li>
    </ul>`;
  for (const tr of sec.querySelectorAll("tr.ff-row")) {
    const toggle = ev => { if (ev.target.closest("a")) return; const k = tr.dataset.k; open.has(k) ? open.delete(k) : open.add(k); render(); };
    tr.onclick = toggle;
    tr.onkeydown = ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggle(ev); } };
  }
  if (focusKey) [...sec.querySelectorAll("tr.ff-row")].find(t => t.dataset.k === focusKey)?.focus();
}
