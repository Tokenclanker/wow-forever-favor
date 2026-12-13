// Fork-only add-on (Tokenclanker/wow-forever-favor): after every Wowhead item link, add a small ↗ link to
// that item's price history on wowauctions.net (NA Normal, for the faction picked in the header).
// Kept out of the original site's files so the daily sync with upstream (tools/sync-upstream.sh) never
// conflicts with it; the sync re-adds the <script> tag to the pages if an upstream change drops it.
const BASE = "https://www.wowauctions.net/auctionHouse/forever-us/pve-forever-us/";
const SEL = 'a[href*="wowhead.com/forever/item="]';

const css = document.createElement("link");
css.rel = "stylesheet";
css.href = "fork.css";
document.head.append(css);

// Fork-only pages in the header tabs and footer tool list of every page.
for (const [page, label] of [["craft.html", "Craft or buy"], ["darkmoon.html", "Darkmoon Faire"]]) {
  for (const nav of document.querySelectorAll("nav.tabs, .site-foot nav ul")) {
    if (nav.querySelector(`a[href="${page}"]`)) continue;
    const a = Object.assign(document.createElement("a"), { href: page, textContent: label });
    if (nav.tagName === "UL") { const li = document.createElement("li"); li.append(a); nav.append(li); } else nav.append(a);
  }
}

// Shorter header tab labels so all six tabs fit (the footer and page titles keep the full names).
const SHORT = { "Profession leveling": "Leveling", "Craftsman's Writs": "Writs" };
for (const a of document.querySelectorAll("nav.tabs a")) if (SHORT[a.textContent.trim()]) a.textContent = SHORT[a.textContent.trim()];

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
  box.innerHTML = `<span class="lbl">My specializations</span><div class="spec-row">${Object.entries(SPEC_OPTS).map(([prof, opts]) =>
    `<label class="spec-pick"><span>${prof}</span><select data-spec-prof="${prof}"><option value="0">None</option>${
      opts.map(([id, n]) => `<option value="${id}"${Number(cur[prof]) === id ? " selected" : ""}>${n}</option>`).join("")}</select></label>`).join("")}</div>
    <p class="hint">Crafts that need a specialization you didn't pick are left out. Same setting as the leveling page.</p>`;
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
if (campAnchor) {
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
