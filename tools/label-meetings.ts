// Label the meetings already on the company side (meeting-labels.ts): who was there, subjects, decisions, action
// items. New meetings are labelled as they're filed; this does the ones from before. Run on the server.
//   bun tools/label-meetings.ts            dry run: which meetings would be labelled
//   bun tools/label-meetings.ts --apply    labels them (one model call each) and writes the pages through GBrain
import { join } from "node:path";
import { readFileSync } from "node:fs";
import * as gb from "../app/gbrain.ts";
import * as boards from "../app/board.ts";
import * as labels from "../app/meeting-labels.ts";
import { libraries, peopleNow } from "../app/identity.ts";
import { loadCatalog, withEngine } from "../app/librarian.ts";

const apply = process.argv.includes("--apply");
const meetings = await boards.teamMeetings(await loadCatalog(), 500);
const libs = new Map((await libraries()).map((l) => [l.id, l]));
let done = 0, skipped = 0;
for (const m of meetings) {
  const at = m.id.indexOf(":"); const lib = libs.get(m.id.slice(0, at)); const slug = m.id.slice(at + 1); if (!lib) continue;
  let md = ""; try { md = readFileSync(join(lib.dir, `${slug}.md`), "utf8"); } catch { continue; }
  if (labels.labelled(md)) { skipped++; continue; }
  console.log(`${apply ? "label" : "would label"}  ${m.date}  ${m.title.slice(0, 70)}`);
  if (!apply) { done++; continue; }
  const l = await withEngine({ kind: "claude" } as any, () => labels.labelMeeting(m.title, md, labels.named(md)));
  if (!l) { console.log("   (model gave no labels; left as it was)"); continue; }
  const rec = Object.values(peopleNow().people).find((r) => r.id === lib.id); const source = rec ? rec.source ?? rec.id : lib.person.source;
  await gb.putPage(gb.scopeFor(source), slug, labels.withLabels(md, l)); done++;
  console.log(`   with ${l.attendees.join(", ") || "—"} · ${l.topics.join(", ")}`);
}
console.log(`${done} ${apply ? "labelled" : "to label"}, ${skipped} already labelled.`);
