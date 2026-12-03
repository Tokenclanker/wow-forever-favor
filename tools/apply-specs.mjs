// Fork-only: copy data/specs.json (built by tools/build-specs.mjs) into data/recipes.json as recipe.spec, the
// specialization spell id a recipe needs. Run by the "Build specialization data" job and by tools/sync-upstream.sh
// after every merge, so an upstream rebuild of recipes.json keeps the field. Round-trips the minified file exactly.
import { readFileSync, writeFileSync } from "node:fs";

const path = "data/recipes.json";
const text = readFileSync(path, "utf8");
const rec = JSON.parse(text);
const specs = JSON.parse(readFileSync("data/specs.json", "utf8")).recipes;
let n = 0;
for (const p of rec.professions) for (const r of p.recipes) {
  const s = specs[r.id];
  if (s && r.spec !== s) { r.spec = s; n++; } else if (!s && r.spec) { delete r.spec; n++; }
}
const out = JSON.stringify(rec) + (text.endsWith("\n") ? "\n" : "");
if (out !== text) writeFileSync(path, out);
console.log(`specializations: ${Object.keys(specs).length} recipes on file, ${n} changed in ${path}`);
