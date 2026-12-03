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
for (const [page, label] of [["disenchant.html", "Disenchanting"], ["craft.html", "Craft or buy"]]) {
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

// "My specializations" (leveling and Money making pages): recipes that need a specialization (recipe.spec, from
// data/specs.json) are only used when that specialization is picked here. Saved as wff:specs (spell ids), read by
// the fork patch in leveling.js / money.js through globalThis.wffSpecs. Master smiths also count as Weaponsmith.
const SPEC_OPTS = {
  Leatherworking: [[10656, "Dragonscale"], [10658, "Elemental"], [10660, "Tribal"]],
  Blacksmithing: [[9788, "Armorsmith"], [9787, "Weaponsmith"], [17041, "Master Axesmith"], [17040, "Master Hammersmith"], [17039, "Master Swordsmith"]],
  Engineering: [[20219, "Gnomish"], [20222, "Goblin"]],
};
const MASTER = new Set([17039, 17040, 17041]);
const patternsSel = document.getElementById("patterns");
if (patternsSel) {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem("wff:specs") || "[]"); } catch {}
  const specs = (globalThis.wffSpecs ??= new Set(saved));
  const box = document.createElement("div");
  box.className = "ctl ctl-wide spec-ctl";
  box.innerHTML = `<span class="lbl">My specializations</span><div class="spec-row">${Object.entries(SPEC_OPTS).map(([prof, opts]) =>
    `<label class="spec-pick" data-prof="${prof}"><span>${prof}</span><select data-spec-prof="${prof}"><option value="">None</option>${
      opts.map(([id, n]) => `<option value="${id}"${specs.has(id) ? " selected" : ""}>${n}</option>`).join("")}</select></label>`).join("")}</div>
    <p class="hint">Recipes that need a specialization you didn't pick (Devilsaur gear for Tribal, Black Dragonscale for Dragonscale, …) are left out.</p>`;
  patternsSel.closest(".ctl").after(box);
  box.addEventListener("change", e => {
    const sel = e.target.closest("select[data-spec-prof]");
    if (!sel) return;
    for (const [id] of SPEC_OPTS[sel.dataset.specProf]) specs.delete(id);
    const v = Number(sel.value);
    if (v) { specs.add(v); if (MASTER.has(v)) specs.add(9787); }
    try { localStorage.setItem("wff:specs", JSON.stringify([...specs])); } catch {}
    patternsSel.dispatchEvent(new Event("change")); // re-plan with the same "Recipes I can use" value
  });
  // On the leveling page show only the picker for the chosen profession (none for others).
  const profSel = document.getElementById("prof");
  const showFor = () => {
    if (!profSel) return;
    const p = profSel.value || "";
    let any = false;
    for (const l of box.querySelectorAll(".spec-pick")) { const on = p.includes(l.dataset.prof); l.hidden = !on; any ||= on; }
    box.hidden = !any;
  };
  profSel?.addEventListener("change", showFor);
  new MutationObserver(showFor).observe(profSel || box, { childList: true });
  showFor();
}

// "Someone else puts down camp stations for me" (leveling + Money making): off = a recipe that needs a camp station
// (Sewing Machine, Tanning Rack, Loom, …) waits for the skill to make that station yourself (fork-camp.js).
const campAnchor = document.getElementById("neutral")?.closest(".ctl") || document.getElementById("rare")?.closest(".ctl");
if (campAnchor) {
  let on = false;
  try { on = JSON.parse(localStorage.getItem("wff:campBorrow") || "false"); } catch {}
  const l = document.createElement("label");
  l.className = "chk";
  l.title = "Off: recipes that need a Sewing Machine (300), Tanning Rack (140), Loom (300), … wait until you can make that station yourself.";
  l.innerHTML = `<input type="checkbox" id="campBorrow"${on ? " checked" : ""}> Someone else puts down camp stations for me`;
  campAnchor.append(l);
  l.querySelector("input").addEventListener("change", e => {
    try { localStorage.setItem("wff:campBorrow", JSON.stringify(e.target.checked)); } catch {}
    location.reload(); // station skills are applied when recipes load
  });
}
