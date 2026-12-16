// Projects from trends, for what's already filed: every "Which project is this for?" card about one item goes back
// into the pool organize.ts reads (its "New: …" option, if it had one, becomes the hint), then the pool is grouped
// into a few "these N notes look like one project" questions. Stop the app first (it shares these files), set
// RECALL_DATA as the app had it, then start the app again.
//
//   RECALL_DATA=… bun tools/regroup-unplaced.ts <person id> [--dry-run]
import { join } from "node:path";
import { DATA } from "../app/paths.ts";
import * as store from "../app/store.ts";
import * as organize from "../app/organize.ts";
import * as projects from "../app/projects.ts";
import { loadCatalog, withEngine } from "../app/librarian.ts";
import type { Cue } from "../app/cues.ts";

const id = process.argv[2];
if (!id || id.startsWith("--")) { console.error("usage: RECALL_DATA=… bun tools/regroup-unplaced.ts <person id> [--dry-run]"); process.exit(2); }
const dry = process.argv.includes("--dry-run");
const dir = id === "default" ? join(DATA, "library") : join(DATA, "libraries", id);
const pages = new Map(projects.scanPages(dir).map((p) => [p.id, p]));

const cuesFile = join(dir, "cues.json");
const all = store.read<Cue[]>(cuesFile, []);
const loose = all.filter((c) => c.kind === "project" && !c.items && c.question === "Which project is this for?" && pages.has(c.item) && !pages.get(c.item)!.project);
console.log(`${loose.length} "Which project?" cards about one item each${dry ? " (dry run)" : ""}`);
if (dry) process.exit(0);

for (const c of loose) {
  const p = pages.get(c.item)!;
  const hint = c.options.find((o) => o.id.startsWith("new:"))?.id.slice(4);
  await organize.note(dir, { id: p.id, title: p.title, summary: p.summary, tags: p.tags, kind: "note", hint, said: p.saved?.slice(0, 10) });
}
const gone = new Set(loose.map((c) => c.id));
await store.update<Cue[]>(cuesFile, [], (l) => l.filter((c) => !gone.has(c.id)));

// Group now, a round at a time, until nothing more groups (each item gets two looks, as in the app).
let asked = 0;
for (let round = 0; round < 6 && organize.waiting(dir) >= 3; round++) {
  const catalog = await loadCatalog();
  const n = await withEngine({ kind: "claude" } as any, () => organize.organize(dir, catalog));
  console.log(`round ${round + 1}: ${n} question${n === 1 ? "" : "s"}`); asked += n;
}
console.log(`${asked} project questions in Clarify; ${organize.waiting(dir)} items still waiting for a trend.`);
