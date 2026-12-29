// The QA twin: Recall's real code, run against a throwaway library with a fake AI model and a fake library server,
// so every screen can be driven by a browser with no keys, no network and no cost. Used by the Playwright suite
// (qa/playwright.config.ts starts it) and by hand:
//   bun qa/boot.ts                 http://localhost:4504, seeded with sample saves, Clarify cards and projects
//   bun qa/boot.ts --empty         the same, with a brand-new empty library (first-run screens)
//   QA_PORT=4604 bun qa/boot.ts    another port (the app uses QA_PORT, +1, +2; fakes +14, +15, +17; ready signal +16)
// Data lives in a new temp folder each run (printed at start) and is deleted on exit.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLANNING } from "./fake-roam.ts";

const CODE = join(import.meta.dir, "..");
const PORT = Number(Bun.env.QA_PORT ?? 4504);
const EMPTY = Bun.argv.includes("--empty") || Bun.env.QA_EMPTY === "1";
const DATA = Bun.env.QA_DATA ?? mkdtempSync(join(tmpdir(), "recall-qa-"));
const OWNER = "qa@example.com";
const BRAIN = PORT + 14, MODEL = PORT + 15, ROAM = PORT + 17;

// The catalog: made-up projects shaped like a real library (life areas, businesses, one very long name), so layouts
// are tested with realistic names and counts. Never real names: this repository is public.
mkdirSync(join(DATA, "library"), { recursive: true });
writeFileSync(join(DATA, "library/categories.json"), JSON.stringify({
  version: 1,
  // The item shelves Recall uses (projects.ts ITEM_SHELVES). notes/ is kept for synced Apple Notes, never for saves.
  shelves: [["projects", "Work for a project"], ["inspiration", "Things that sparked something"], ["reference", "Things to look up"], ["links", "Links"], ["people", "Notes about people"]]
    .map(([id, description]) => ({ id, name: id[0].toUpperCase() + id.slice(1), type: id, description })),
  proposed: [], corrections: [],
  projects: EMPTY ? [] : ["Northwind Studio", "Riverside School", "The Long Table Collective For Slow Food And Good Talk", "Spiritual practice", "Fitness", "Home", "People"]
    .map((name) => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, aliases: [] })),
}, null, 2));
// The signed-shortcut pool a Mac fills on the real server: stand-in files, so "Add the shortcut" buttons download.
for (const k of ["iphone", "mac", "camera-save", "camera-photo", "camera-screenshot", "voice"]) {
  mkdirSync(join(DATA, "library/shortcut-pool", k), { recursive: true });
  for (let i = 0; i < 40; i++) writeFileSync(join(DATA, "library/shortcut-pool", k, `qastandinshortcutkey${String(i).padStart(4, "0")}.shortcut`), "QA stand-in shortcut");
}
for (const k of ["camera-open", "camera-recall"]) writeFileSync(join(DATA, "library/shortcut-pool", `${k}.shortcut`), "QA stand-in shortcut");
writeFileSync(join(DATA, "library/people.json"), JSON.stringify({ owner: OWNER, people: { [OWNER]: { id: "qa", name: "QA", source: "qa" } } }));

const env = {
  ...Bun.env, RECALL_DATA: DATA, RECALL_OWNER_EMAIL: OWNER, RECALL_OWNER_NAME: "QA",
  RECALL_PORT_GATE: String(PORT), RECALL_PORT_INNER: String(PORT + 1), RECALL_PORT_DOOR: String(PORT + 2),
  OLLAMA_BASE_URL: `http://127.0.0.1:${MODEL}/v1`, LIBRARIAN_ENGINE: "local",
  GBRAIN_URL: `http://127.0.0.1:${BRAIN}/mcp`, GBRAIN_TEST_AUTH: "Bearer qa", ROAM_MCP_URL: `http://127.0.0.1:${ROAM}/mcp`, ROAM_PAUSE_MS: "0",
  ANTHROPIC_API_KEY: "", DEEPGRAM_API_KEY: "", XAI_API_KEY: "", RESEND_API_KEY: "",
  // On a Mac with Recall installed: act as the Linux server does (production), and never read this Mac's own keys
  // (~/.gbrain/serve/deepgram.key and the like) or call real services with them.
  RECALL_AS_SERVER: "1", HOME: join(DATA, "home"), PATH: `${join(Bun.env.HOME ?? "", ".bun/bin")}:${Bun.env.PATH ?? ""}`,
};
mkdirSync(join(DATA, "home"), { recursive: true });
const kids = [
  Bun.spawn(["bun", join(import.meta.dir, "fake-brain.ts"), String(BRAIN), DATA], { env, stdout: "inherit", stderr: "inherit" }),
  Bun.spawn(["bun", join(import.meta.dir, "fake-model.ts"), String(MODEL)], { env, stdout: "inherit", stderr: "inherit" }),
  Bun.spawn(["bun", join(import.meta.dir, "fake-roam.ts"), String(ROAM)], { env, stdout: "inherit", stderr: "inherit" }),
];
const app = Bun.spawn(["bun", "run", "app/server.ts"], { cwd: CODE, env, stdout: "inherit", stderr: "inherit" });
kids.push(app);
const stop = () => { for (const k of kids) k.kill(); if (!Bun.env.QA_DATA && !Bun.env.QA_KEEP) rmSync(DATA, { recursive: true, force: true }); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
app.exited.then((code) => { console.error(`[qa] app stopped (${code})`); stop(); });

const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; ; i++) {
  if (await fetch(`${base}/api/me`).then((r) => r.ok, () => false)) break;
  if (i > 100) { console.error("[qa] app did not start"); stop(); }
  await Bun.sleep(200);
}

// Company meetings (the True Nature side's Meetings view), written before the saves so the page list read while
// filing already holds them: one fully labelled, one very long, one with no labels yet,
// and one empty record, each switched on for the company. Made-up names only.
if (!EMPTY) {
  const dir = join(DATA, "libraries/qa/projects"); mkdirSync(dir, { recursive: true });
  const q = (xs: string[]) => `[${xs.map((x) => JSON.stringify(x)).join(", ")}]`;
  const mtg = (slug: string, title: string, date: string, o: { attendees?: string[]; topics?: string[]; body: string; project?: string }) => writeFileSync(join(dir, `${slug}.md`),
    `---\ntitle: ${JSON.stringify(title)}\nshelf: projects\nkind: document\nsaved: ${date}\ntags: ["meeting"]\n${o.project ? `project: ${o.project}\n` : ""}company: true\ncompany_why: meeting\n` +
    `${o.attendees ? `attendees: ${q(o.attendees)}\ntopics: ${q(o.topics ?? [])}\n` : ""}---\n\n> ${title}.\n\n${o.body}\n\n## Why I saved this\n\nMeeting from Fathom: ${title} (${date}).\n`);
  mtg("qa-meeting-launch", "Northwind Studio launch sync", "2026-12-15", { project: "northwind-studio", attendees: ["Sam Rivera", "Jo Park", "QA"], topics: ["launch date", "budget"],
    body: "## Next step\n\nSend the new launch timeline to every partner\n\n## Who was there\n\nSam Rivera, Jo Park, QA\n\n## Subjects\n\nlaunch date · budget\n\n## Decisions\n\n- Launch moves to February\n\n## Action items\n\n- **Jo Park:** Send the new timeline (Friday)\n- **QA:** Book the venue for the launch (Monday)\n\n## Transcript\n\n[00:00:05] Sam Rivera: I think February gives us room.\n[00:00:12] Jo Park: Agreed, I will send the new timeline.\n[00:00:20] QA: I can book the venue.\n[00:00:31] Sam Rivera: The budget holds if we move it." });
  mtg("qa-meeting-long", "Riverside School quarterly planning with every partner organisation and the parent council, part one of two", "2026-12-12", { project: "riverside-school",
    attendees: ["Alexandra Montgomery-Fairweather", "Bartholomew Okonkwo-Lindqvist", "Sam Rivera", "Jo Park", "Pat Lee", "Lee Chen", "Robin Diaz", "Kai Moana", "Noa Levi", "Ari Stone", "Mo Green", "Bea Hill"],
    topics: ["curriculum redesign for the spring term", "land days", "budget", "parent council", "transport"], body: "## Transcript\n\n" + "Pat: We walked through every week of the spring term and who leads each land day. ".repeat(80) });
  mtg("qa-meeting-unlabelled", "Fitness check-in", "2026-12-10", { project: "fitness", body: "## Notes\n\nA short check-in about the running plan." });
  // The start of a call Granola stopped early on. Roam has all of it (fake-roam.ts), so connecting Roam fills this page in.
  writeFileSync(join(dir, "qa-meeting-granola-thin.md"), `---\ntitle: "Northwind Studio weekly planning, first minutes"\nshelf: projects\nkind: document\nsaved: ${PLANNING.day}\ntags: ["meeting"]\nproject: northwind-studio\nplaced: ${PLANNING.day}T18:00:00.000Z\ncompany: false\ncompany_why: hand\n---\n\n> The first minutes.\n\n## Why I saved this\n\nMeeting from Granola: ${PLANNING.title} (${PLANNING.day}).\n\n## Content\n\n## Transcript\n\nOthers: Good morning, let us start.\n`);
  mtg("qa-meeting-empty", "Untitled meeting", "2026-12-09", { body: "" });
}
// Sample saves, sent the way the page sends them, so filing runs for real (fake model decides where they go).
// Ones that name a project file there; the rest are unsure and become Clarify cards.
if (!EMPTY) {
  const saves = [
    "Morning run plan for Fitness: 5k intervals, then mobility",
    "Spiritual practice: realization that stillness comes before clarity, from the morning sit",
    "Northwind Studio brand call: Sam wants the launch moved to February",
    "Riverside School curriculum idea: a week of living with the land",
    "A thought about the breath and how it slows everything down",
    "Book a dentist appointment and call the bank",
    "Long one: " + "This is a very long note that keeps going so the layout has to wrap it properly without overflowing the card. ".repeat(40),
  ];
  for (const notes of saves) { const f = new FormData(); f.set("notes", notes); await fetch(`${base}/api/save`, { method: "POST", body: f }); }
  // A pasted meeting that names True Nature only once: the rules aren't sure, so Clarify asks "Share it with the team?".
  { const f = new FormData(); f.set("notes", "Walk in the garden: we talked about the season, the soil, the new beds by the fence and how the light falls in the afternoon. ".repeat(2) + "Near the end someone said True Nature could host a picnic there. Mostly it was about planting garlic and when the frost comes.");
    f.set("meeting", "1"); f.set("meeting_title", "Garden walk"); f.set("meeting_date", "2026-12-20"); f.set("meeting_app", "Granola"); await fetch(`${base}/api/save`, { method: "POST", body: f }); }
  for (let i = 0; i < 100; i++) { const b = await fetch(`${base}/api/browse`).then((r) => r.json()); if (!b.pending) break; await Bun.sleep(200); }
}
// Ready signal for the test runner: answers only once the sample saves are filed.
Bun.serve({ port: PORT + 16, hostname: "127.0.0.1", fetch: () => new Response("ready") });
console.log(`[qa] Recall QA twin ready: http://localhost:${PORT}  (data: ${DATA}${EMPTY ? ", empty library" : ""})`);
await new Promise(() => {});
