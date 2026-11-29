// Puts a few sample items into a library's New tab, to try the screen on the twin. Never run against a real library.
//   RECALL_DATA=<twin data> bun tools/intake-sample.ts <person id>
import { writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TWIN } from "../app/paths.ts";
import { personById } from "../app/identity.ts";
import * as intake from "../app/intake.ts";
if (!TWIN) { console.error("Only for the twin (set RECALL_DATA)."); process.exit(1); }
const p = await personById(process.argv[2] ?? "twin"); if (!p) { console.error("No such person."); process.exit(1); }
const dir = mkdtempSync(join(tmpdir(), "intake-sample-"));
const f = (n: string, t: string) => { const x = join(dir, n); writeFileSync(x, t); return x; };
await intake.offer(p, { notes: "From Google Drive: Lounge photo shoot plan", files: [f("Lounge photo shoot plan.txt", "Shot list for the Zero Proof Lounge: the bar at golden hour, the back wall mural, hands pouring a mocktail. Book Saturday morning.")], source: "drive:sample1" });
await intake.offer(p, { notes: "From Google Drive: Journal 2024", files: [f("Journal 2024.txt", "x")], source: "drive:sample2", sections: [
  { title: "Ideas for the album", text: "Ten songs about mornings. Record the first one in the lounge with the window open." },
  { title: "Money, March", text: "Rent, the car payment, what's left for the studio." },
  { title: "Old chapter notes", text: "Notes from before the move." },
  { title: "Brand voice", text: "Say exactly what it is. No clever lines." } ] });
await intake.offer(p, { notes: "Meeting from Granola: Weekly with the team (2026-11-25).", files: [f("Weekly.md", "# Weekly\n\n## Notes\n\nDecided the lounge opening date. Next: send the invite list.")], source: "meeting:granola" });
console.log(`3 sample items waiting for ${p.id}.`);
