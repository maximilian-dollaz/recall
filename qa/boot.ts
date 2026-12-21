// The QA twin: Recall's real code, run against a throwaway library with a fake AI model and a fake library server,
// so every screen can be driven by a browser with no keys, no network and no cost. Used by the Playwright suite
// (qa/playwright.config.ts starts it) and by hand:
//   bun qa/boot.ts                 http://localhost:4504, seeded with sample saves, Clarify cards and projects
//   bun qa/boot.ts --empty         the same, with a brand-new empty library (first-run screens)
//   QA_PORT=4604 bun qa/boot.ts    another port (the app uses QA_PORT, +1, +2; fakes +14, +15; ready signal +16)
// Data lives in a new temp folder each run (printed at start) and is deleted on exit.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CODE = join(import.meta.dir, "..");
const PORT = Number(Bun.env.QA_PORT ?? 4504);
const EMPTY = Bun.argv.includes("--empty") || Bun.env.QA_EMPTY === "1";
const DATA = Bun.env.QA_DATA ?? mkdtempSync(join(tmpdir(), "recall-qa-"));
const OWNER = "qa@example.com";
const BRAIN = PORT + 14, MODEL = PORT + 15;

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
  OLLAMA_BASE_URL: `http://127.0.0.1:${MODEL}/v1`, FINDER_API_URL: `http://127.0.0.1:${MODEL}`, LIBRARIAN_ENGINE: "local",
  GBRAIN_URL: `http://127.0.0.1:${BRAIN}/mcp`, GBRAIN_TEST_AUTH: "Bearer qa",
  ANTHROPIC_API_KEY: "", DEEPGRAM_API_KEY: "", XAI_API_KEY: "", RESEND_API_KEY: "",
  // On a Mac with Recall installed: act as the Linux server does (production), and never read this Mac's own keys
  // (~/.gbrain/serve/deepgram.key and the like) or call real services with them.
  RECALL_AS_SERVER: "1", HOME: join(DATA, "home"), PATH: `${join(Bun.env.HOME ?? "", ".bun/bin")}:${Bun.env.PATH ?? ""}`,
};
mkdirSync(join(DATA, "home"), { recursive: true });
const kids = [
  Bun.spawn(["bun", join(import.meta.dir, "fake-brain.ts"), String(BRAIN), DATA], { env, stdout: "inherit", stderr: "inherit" }),
  Bun.spawn(["bun", join(import.meta.dir, "fake-model.ts"), String(MODEL)], { env, stdout: "inherit", stderr: "inherit" }),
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
  for (let i = 0; i < 100; i++) { const b = await fetch(`${base}/api/browse`).then((r) => r.json()); if (!b.pending) break; await Bun.sleep(200); }
}
// Ready signal for the test runner: answers only once the sample saves are filed.
Bun.serve({ port: PORT + 16, hostname: "127.0.0.1", fetch: () => new Response("ready") });
console.log(`[qa] Recall QA twin ready: http://localhost:${PORT}  (data: ${DATA}${EMPTY ? ", empty library" : ""})`);
await new Promise(() => {});
