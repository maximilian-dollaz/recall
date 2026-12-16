// One-time, after the 16 Dec 2026 rule ("only meetings that are True Nature related and actual meetings"): meetings that
// were sent to the Company Brain automatically (company_why: meeting) are judged again with the new rule. Those that
// don't pass get `company: false` with `company_why: rule`; nobody's hand flips are touched. Run on the server.
//   bun tools/rejudge-meetings.ts            dry run: counts and titles, changes nothing
//   bun tools/rejudge-meetings.ts --apply    writes the pages through GBrain
import { join } from "node:path";
import { readFileSync } from "node:fs";
import * as gb from "../app/gbrain.ts";
import * as company from "../app/company.ts";
import * as boards from "../app/board.ts";
import { libraries, peopleNow } from "../app/identity.ts";
import { scanPages, invalidate } from "../app/projects.ts";
import { loadCatalog } from "../app/librarian.ts";

const apply = process.argv.includes("--apply");
const rules = company.rules(); const facts = boards.companyFacts(await loadCatalog());
console.log(`company projects: ${[...facts.projects].join(", ")} · names: ${facts.names.join(", ")}`);
let kept = 0, out = 0;
for (const lib of await libraries()) {
  for (const it of scanPages(lib.dir)) {
    let md = ""; try { md = readFileSync(join(lib.dir, `${it.id}.md`), "utf8"); } catch { continue; }
    const now = company.read(md); if (now.company !== true || now.why !== "meeting") continue;
    if (company.meetingIn({ title: it.title, text: md, project: it.project, saver: lib.person.name, shelf: it.id.split("/")[0] }, rules, facts)) { kept++; continue; }
    out++; console.log(`out  ${lib.id}: ${it.title}`);
    const rec = Object.values(peopleNow().people).find((r) => r.id === lib.id); const source = rec ? rec.source ?? rec.id : lib.person.source; // an alias library keeps its own source (identity.ts)
    if (apply) await gb.putPage(gb.scopeFor(source), it.id, company.mark(md, false, "rule"));
  }
  invalidate(lib.dir);
}
console.log(`${kept} stay in the Company Brain, ${out} ${apply ? "taken out" : "would be taken out (dry run)"}.`);
