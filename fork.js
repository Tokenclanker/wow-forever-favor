// Cloudflare Web Analytics (cookieless page views; the token is public, it is in every page's source). Only on the
// live site, so local previews don't count. Every page loads fork.js, so this covers every tab.
if (location.hostname.endsWith("github.io")) {
  const s = document.createElement("script");
  s.type = "module";
  s.src = "https://static.cloudflareinsights.com/beacon.min.js";
  s.setAttribute("data-cf-beacon", '{"token": "7c1810e8753346adbe2849866f7908d0"}');
  document.head.appendChild(s);
}

// Fork-only add-on (Tokenclanker/wow-forever-favor): after every Wowhead item link, add a small ↗ link to
// that item's price history on wowauctions.net (NA Normal, for the faction picked in the header).
// Kept out of the original site's files so the daily sync with upstream (tools/sync-upstream.sh) never
// conflicts with it; the sync re-adds the <script> tag to the pages if an upstream change drops it.
const BASE = "https://www.wowauctions.net/auctionHouse/forever-us/pve-forever-us/";
const SEL = 'a[href*="wowhead.com/forever/item="]';

const css = document.createElement("link");
css.rel = "stylesheet";
css.href = "fork.css?v=2026-12-18a"; // bump when fork.css changes
document.head.append(css);

// Fork-only pages in the header tabs and footer tool list of every page.
for (const [page, label] of [["craft.html", "Craft or buy"], ["darkmoon.html", "Darkmoon Faire"]]) {
  for (const nav of document.querySelectorAll("nav.tabs, .site-foot nav ul")) {
    if (nav.querySelector(`a[href="${page}"]`)) continue;
    const a = Object.assign(document.createElement("a"), { href: page, textContent: label });
    if (nav.tagName === "UL") { const li = document.createElement("li"); li.append(a); nav.append(li); } else nav.append(a);
  }
}

// Shorter header tab labels so all six tabs fit (the footer and page titles keep the full names). On phones an
// even shorter one (fork-theme.css swaps .tab-long for .tab-short), so no tab hides off the edge.
const SHORT = { "Profession leveling": "Leveling", "Craftsman's Writs": "Writs" };
const PHONE = { "Merchant's Favor": "Favor", "Money making": "Money", "Craft or buy": "Craft", "Darkmoon Faire": "Faire" };
for (const a of document.querySelectorAll("nav.tabs a")) {
  const full = a.textContent.trim(), long = SHORT[full] || full, short = PHONE[full] || long;
  if (a.querySelector(".tab-long")) continue;
  a.title = full;
  a.replaceChildren(Object.assign(document.createElement("span"), { className: "tab-long", textContent: long }),
    Object.assign(document.createElement("span"), { className: "tab-short", textContent: short }));
}

const faction = () => (document.body.dataset.faction === "alliance" ? "alliance" : "horde");
const href = id => `${BASE}${faction()}/item-${id}`;

function addLinks() {
  for (const a of document.querySelectorAll(SEL)) {
    if (a.nextElementSibling?.classList.contains("ah-hist")) continue;
    const id = a.href.match(/item=(\d+)/)?.[1];
    if (!id) continue;
    const h = document.createElement("a");
    h.className = "ah-hist";
    h.dataset.id = id;
    h.href = href(id);
    h.target = "_blank";
    h.rel = "noopener";
    h.title = "Price history on wowauctions.net";
    h.setAttribute("aria-label", `${a.textContent} price history on wowauctions.net`);
    h.textContent = "↗";
    a.after(h);
  }
}

let queued = false;
new MutationObserver(muts => {
  if (muts.some(m => m.type === "attributes")) {
    document.querySelectorAll("a.ah-hist").forEach(h => { h.href = href(h.dataset.id); });
  }
  if (!queued && muts.some(m => m.type === "childList")) {
    queued = true;
    requestAnimationFrame(() => { queued = false; addLinks(); });
  }
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-faction"] });

addLinks();

// Specializations. The original site's leveling page has a Specialization select, saved as lv:spec =
// {profession: spell id} (a Master smith also counts as Weaponsmith). The Money making page has none, so this fork
// adds "My specializations" there with the same lv:spec; the fork patch in money.js and craft.js read it.
const SPEC_OPTS = {
  Leatherworking: [[10656, "Dragonscale"], [10658, "Elemental"], [10660, "Tribal"]],
  Blacksmithing: [[9788, "Armorsmith"], [9787, "Weaponsmith"], [17041, "Master Axesmith"], [17040, "Master Hammersmith"], [17039, "Master Swordsmith"]],
  Engineering: [[20219, "Gnomish"], [20222, "Goblin"]],
};
const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
// One-time move of this fork's old choice (wff:specs, a list of ids) into lv:spec.
(() => {
  const old = readJson("wff:specs", null);
  if (!Array.isArray(old)) return;
  const cur = readJson("wff:lv:spec", {}) || {};
  for (const [prof, opts] of Object.entries(SPEC_OPTS)) {
    if (cur[prof]) continue;
    const ids = opts.map(([id]) => id).filter(id => old.includes(id));
    if (ids.length) cur[prof] = ids.find(id => id >= 17039 && id <= 17041) || ids[0];
  }
  try { localStorage.setItem("wff:lv:spec", JSON.stringify(cur)); localStorage.removeItem("wff:specs"); } catch {}
})();

const patternsSel = document.getElementById("patterns");
if (patternsSel && !document.getElementById("spec")) {
  const cur = readJson("wff:lv:spec", {}) || {};
  globalThis.wffSpec = cur;
  const box = document.createElement("div");
  box.className = "ctl ctl-wide spec-ctl";
  box.innerHTML = `${document.getElementById("markets") ? "" : `<span class="lbl">My specializations</span>`}<div class="spec-row">${Object.entries(SPEC_OPTS).map(([prof, opts]) =>
    `<label class="spec-pick"><span>${prof}</span><select data-spec-prof="${prof}"><option value="0">None</option>${
      opts.map(([id, n]) => `<option value="${id}"${Number(cur[prof]) === id ? " selected" : ""}>${n}</option>`).join("")}</select></label>`).join("")}</div>
    ${document.getElementById("markets") ? "" : `<p class="hint">Crafts that need a specialization you didn't pick are left out. Same setting as the leveling page.</p>`}`; // Money making explains it in its one hint
  patternsSel.closest(".ctl").after(box);
  box.addEventListener("change", e => {
    const sel = e.target.closest("select[data-spec-prof]");
    if (!sel) return;
    cur[sel.dataset.specProf] = Number(sel.value) || 0;
    try { localStorage.setItem("wff:lv:spec", JSON.stringify(cur)); } catch {}
    patternsSel.dispatchEvent(new Event("change")); // re-rank with the same "Recipes I can use" value
  });
}

// "Only camp stations I can make myself" (leveling + Money making), off by default: on = a recipe that needs a camp
// station (Sewing Machine, Tanning Rack, Loom, …) waits for the skill to make that station yourself (fork-camp.js).
// Off, those recipes stay in and the author's ⚠ station warnings show where they're needed.
const campAnchor = document.getElementById("neutral")?.closest(".ctl") || document.getElementById("rare")?.closest(".ctl");
if (campAnchor && !document.getElementById("markets")) { // not on Money making (removed there, 2026-12-18; fork-camp.js skips it)
  let on = false;
  try { on = JSON.parse(localStorage.getItem("wff:campOwn") || "false"); } catch {}
  const l = document.createElement("label");
  l.className = "chk";
  l.title = "On: recipes that need a Sewing Machine (300), Tanning Rack (140), Loom (300), … wait until you can make that station yourself. Off: they're used, with a ⚠ station warning.";
  l.innerHTML = `<input type="checkbox" id="campOwn"${on ? " checked" : ""}> Only camp stations I can make myself`;
  campAnchor.append(l);
  l.querySelector("input").addEventListener("change", e => {
    try { localStorage.setItem("wff:campOwn", JSON.stringify(e.target.checked)); } catch {}
    location.reload(); // station skills are applied when recipes load
  });
}

// Fishing schools (leveling + Money making, next to "Seconds per cast"): on by default. School spots come from
// data/fishing-schools.json (tools/apply-fishing-fork.mjs); each catch there also costs the walk to the next school,
// this many seconds shared by the catches one school gives (fork-fish.js). Spawns are random, so it's an estimate.
const castSec = document.getElementById("castsec");
if (castSec) {
  let on = true, gap = 60;
  try { on = JSON.parse(localStorage.getItem("wff:fishSchools") ?? "true"); gap = JSON.parse(localStorage.getItem("wff:fishSchoolGap") ?? "60"); } catch {}
  const box = document.createElement("div");
  box.className = "ctl ctl-num";
  box.innerHTML = `<label for="schoolGap" title="How long it takes you to reach the next school in a zone with 10 spawn points for that school type. Zones with more spawn points take less, with fewer take more (spawn points from moonwell.su).">Seconds to the next school</label><input id="schoolGap" type="number" min="0" max="900" step="15" value="${Number(gap) || 0}"${on ? "" : " disabled"}>
    <label class="chk" title="Schools, floating wreckage and debris: their own catch, a few casts each, then a walk to the next one. Patches of Elemental Water are left out: players report they're rarely up."><input type="checkbox" id="fishSchools"${on ? " checked" : ""}> Fish schools and wreckage</label>`;
  castSec.closest(".ctl").after(box);
  const rerender = () => castSec.dispatchEvent(new Event("input", { bubbles: true }));
  box.querySelector("#fishSchools").addEventListener("change", e => {
    try { localStorage.setItem("wff:fishSchools", JSON.stringify(e.target.checked)); } catch {}
    box.querySelector("#schoolGap").disabled = !e.target.checked;
    rerender();
  });
  box.querySelector("#schoolGap").addEventListener("input", e => {
    if (e.target.value === "") return; // mid-edit: keep the last number
    try { localStorage.setItem("wff:fishSchoolGap", JSON.stringify(Math.max(0, Math.min(900, Number(e.target.value) || 0)))); } catch {}
    rerender();
  });
}

// Bartering (Legacy talent): 5% / 10% off every vendor price, and Honored reputation: 10% more. fork-barter.js applies it as the data loads, so a
// change reloads the page. Shown on Money making, Leveling, Writs and Craft or buy; saved as wff:bartering.
const barterAt = document.getElementById("budget") || document.getElementById("otPtsCtl") || document.getElementById("bonus") || document.getElementById("qty");
if (barterAt) {
  let rank = 0;
  try { rank = Math.max(0, Math.min(2, Math.round(Number(JSON.parse(localStorage.getItem("wff:bartering") ?? "0")) || 0))); } catch {}
  const box = document.createElement("div");
  box.className = "ctl";
  box.innerHTML = `<label for="bartering" title="Legacy talent (Professions tree): reduces the gold price of items from all vendors by 5% per rank. Every vendor price on the site is lowered by it; the page reloads when you change it.">Bartering (Legacy)</label><select id="bartering"><option value="0">None</option><option value="1">Rank 1 (5% off vendors)</option><option value="2">Rank 2 (10% off vendors)</option></select>`;
  const sel = box.querySelector("select");
  sel.value = String(rank);
  // reputation: Honored with the vendor's faction takes another 10% off (fork-barter.js)
  let hon = false;
  try { hon = JSON.parse(localStorage.getItem("wff:vendorHonored") ?? "false") === true; } catch {}
  const rep = document.createElement("div");
  rep.className = "ctl";
  rep.innerHTML = `<label for="vendorHonored" title="Honored or above with a vendor's faction takes 10% off its prices. The site can't tell which faction each vendor belongs to, so this assumes you buy where you are Honored, such as your home city.">Vendor reputation</label><select id="vendorHonored"><option value="0">Below Honored</option><option value="1">Honored or above (10% off)</option></select>`;
  const repSel = rep.querySelector("select");
  repSel.value = hon ? "1" : "0";
  (barterAt.classList.contains("ctl") ? barterAt : barterAt.closest(".ctl")).after(box, rep);
  sel.addEventListener("change", e => {
    try { localStorage.setItem("wff:bartering", JSON.stringify(Number(e.target.value))); } catch {}
    location.reload(); // vendor prices are lowered as the data loads
  });
  repSel.addEventListener("change", e => {
    try { localStorage.setItem("wff:vendorHonored", JSON.stringify(e.target.value === "1")); } catch {}
    location.reload();
  });
}

// Luremaster (Legacy talent) next to the fishing pole (leveling + Money making): with a lure active, 25% / 50% of
// catches give one more fish (fork-fish.js counts them). Saved as wff:luremaster; the leveling link carries it ("lm").
const poleSel = document.getElementById("pole");
if (poleSel) {
  let rank = 0;
  try { rank = Math.max(0, Math.min(2, Math.round(Number(JSON.parse(localStorage.getItem("wff:luremaster") ?? "0")) || 0))); } catch {}
  const box = document.createElement("div");
  box.className = "ctl";
  box.innerHTML = `<label for="luremaster" title="Legacy talent (Professions tree): while fishing with a lure active, a 25% (rank 1) or 50% (rank 2) chance to catch an extra fish. Counted only when a lure is in use.">Luremaster (Legacy)</label><select id="luremaster"><option value="0">None</option><option value="1">Rank 1 (+25% fish)</option><option value="2">Rank 2 (+50% fish)</option></select>`;
  const sel = box.querySelector("select");
  sel.value = String(rank);
  poleSel.closest(".ctl").after(box);
  sel.addEventListener("change", e => {
    try { localStorage.setItem("wff:luremaster", JSON.stringify(Number(e.target.value))); } catch {}
    // redraw (and update the leveling link) the way the schools setting does: a pole "change" would save the pole
    // the select shows, which can be the fitted one for a lower level rather than your saved pole
    document.getElementById("castsec")?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// Money making: the profession picker folds to one line ("Leatherworking 300 · Tailoring 300 · change") once you have
// picked professions, so the answer is on screen without scrolling past ten checkboxes. Open when nothing is picked.
(() => {
  const fs = document.querySelector("fieldset.mm-profs"), grid = document.getElementById("profs");
  if (!fs || !grid) return;
  const box = Object.assign(document.createElement("details"), { className: "more mm-profs-box" });
  const sum = document.createElement("summary");
  fs.before(box);
  box.append(sum, fs);
  let decided = false;
  const paint = () => {
    const picked = [...grid.querySelectorAll("input[data-prof]:checked")].map(c => {
      const sk = grid.querySelector(`[data-skill="${CSS.escape(c.dataset.prof)}"]`);
      return `${c.dataset.prof} ${Math.max(1, Math.min(300, Number(sk?.value) || 1))}`; // as money.js clamps it
    });
    if (!grid.children.length) return;
    sum.innerHTML = "";
    sum.append("My professions ", Object.assign(document.createElement("small"), {
      textContent: picked.length ? `${picked.join(" · ")} · change` : "none picked: showing every profession at 300",
    }));
    if (!decided) { decided = true; box.open = !picked.length; }
  };
  new MutationObserver(paint).observe(grid, { childList: true });
  grid.addEventListener("input", () => requestAnimationFrame(paint));
  paint();
})();

// Leveling: "Copy link to this plan" next to the plan it shares, instead of alone at the bottom of the settings.
(() => {
  const row = document.getElementById("shareLink")?.closest(".share-row"), sum = document.getElementById("summary");
  if (!row || !sum || !document.getElementById("stepsTable")) return;
  row.classList.add("by-sum");
  // Fishing-only plans hide the route panel: then the link goes under the fishing summary.
  const route = document.getElementById("routePanel"), fish = document.getElementById("fishSummary");
  const place = () => { const at = route?.hidden && fish ? fish : sum; if (at.nextElementSibling !== row) at.after(row); };
  if (route) new MutationObserver(place).observe(route, { attributes: true, attributeFilter: ["hidden"] });
  place();
})();

// Merchant's Favor page: "Favor recipes that sell" (fork-favor.js), under the crate table.
if (document.querySelector('script[src^="app.js"]')) import("./fork-favor.js");

// Writs page: "/way" waypoint buttons on the daily route (fork-writs.js).
if (document.querySelector('script[src^="writs.js"]')) import("./fork-writs.js");
