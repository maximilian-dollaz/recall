// End-to-end check of "after a meeting" (followup.ts) on the QA twin, with made-up people and a stand-in for Grok:
// a company meeting lands in each teammate's library, and each person's Grok gets only their own action items.
// Someone without Grok set up gets nothing sent. A personal meeting reaches nobody.   bun qa/followup-e2e.ts
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path";
const PORT = 4704, DATA = mkdtempSync(join(tmpdir(), "recall-followup-")), ROUTINES = join(DATA, "routines"), GROK = PORT + 30;
const got: any[] = [];
Bun.serve({ port: GROK, hostname: "127.0.0.1", async fetch(req) { got.push({ to: new URL(req.url).pathname.slice(1), auth: req.headers.get("authorization"), body: await req.json() }); return new Response("ok"); } });
const boot = Bun.spawn(["bun", join(import.meta.dir, "boot.ts"), "--empty"], { env: { ...Bun.env, QA_PORT: String(PORT), QA_DATA: DATA, RECALL_ROUTINES: ROUTINES }, stdout: "ignore", stderr: "inherit" });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; !(await fetch(`${base}/api/me`).then((r) => r.ok, () => false)); i++) { if (i > 150) throw new Error("no app"); await Bun.sleep(200); }
const OWNER = JSON.parse(readFileSync(join(DATA, "library/people.json"), "utf8")).owner;
writeFileSync(join(DATA, "library/people.json"), JSON.stringify({ owner: OWNER, people: {
  [OWNER]: { id: "qa", name: "QA", source: "qa" }, "sam@example.com": { id: "sam", name: "Sam Rivera", source: "sam" }, "jo@example.com": { id: "jo", name: "Jo Park", source: "jo" } } }));
const at = new Date().toISOString();
writeFileSync(join(DATA, "library/boards.json"), JSON.stringify({ version: 2, default: "tnm", boards: { tnm: { id: "tnm", name: "True Nature", owner: "qa", created: at,
  members: { qa: { role: "owner", added: at, by: "qa" }, sam: { role: "member", added: at, by: "qa" }, jo: { role: "member", added: at, by: "qa" } }, invites: {}, projects: {} } } }));
mkdirSync(ROUTINES, { recursive: true });
for (const p of ["qa", "sam"]) writeFileSync(join(ROUTINES, `${p}.json`), JSON.stringify({ url: `http://127.0.0.1:${GROK}/${p}`, key: `key-${p}`, set: at })); // Jo has no Grok yet

const save = (title: string, notes: string) => fetch(`${base}/api/save`, { method: "POST", body: (() => { const f = new FormData(); for (const [k, v] of Object.entries({ notes, meeting: "1", meeting_title: title, meeting_date: new Date().toISOString().slice(0, 10), meeting_app: "Granola" })) f.append(k, v); return f; })() });
await save("True Nature launch sync", "True Nature launch planning for the True Nature lounge opening.\n\nSam Rivera: I will send the deck to the partners by Friday.\nJo Park: I will book the venue for the opening.\nQA: I will draft the launch budget.\nSam Rivera: The rest of the plan looks right to me and we can keep going.\n");
await save("Evening catch-up", "A long talk about dating and my family, nothing for work, just two friends catching up on life and plans for the holidays.\n\nSam Rivera: I will call my mum on Sunday.\nQA: That sounds good, it was lovely to talk about all of it.\n");
await save("Mentor session on pricing", "A working session with an outside mentor about pricing, client training and how to pitch the next offer to new customers.\n\nDana Cole: Raise the price and train the clients well before the launch.\nQA: I will rewrite the offer page this week.\nDana Cole: Good, and test it with three customers first.\n");
for (let i = 0; i < 100 && (await (await fetch(`${base}/api/browse`)).json()).pending; i++) await Bun.sleep(300);
await Bun.sleep(1500);

const find = (src: string) => { const d = join(DATA, "libraries", src); const out: string[] = []; const walk = (x: string) => existsSync(x) && readdirSync(x, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(join(x, e.name)) : e.name.endsWith(".md") && out.push(readFileSync(join(x, e.name), "utf8"))); walk(d); return out; };
const check = (ok: boolean, what: string) => { console.log(`${ok ? "✓" : "✗"} ${what}`); if (!ok) process.exitCode = 1; };
const launch = (src: string) => find(src).find((m) => /launch sync/i.test(m) && /attendees:/.test(m));
check(!!launch("qa"), "the recorder's library has the meeting, labelled");
check(!!launch("sam") && /company_why: copy/.test(launch("sam")!) && /## Your action items\n\n- send the deck/i.test(launch("sam")!), "Sam's library has a private copy, Sam's own task on top");
check(!!launch("jo") && /book the venue/i.test(launch("jo")!), "Jo's library has a copy too, though Jo has no Grok yet");
const to = (p: string) => got.filter((g) => g.to === p && /launch/i.test(g.body.title ?? ""));
check(to("sam").length === 1 && to("sam")[0].body.your_action_items.map((a: any) => a.what).join() === "send the deck to the partners by Friday" && to("sam")[0].auth === "Bearer key-sam", "Sam's Grok got one ping with only Sam's task");
check(to("qa").length === 1 && /draft the launch budget/.test(JSON.stringify(to("qa")[0].body.your_action_items)) && !/deck/.test(JSON.stringify(to("qa")[0].body.your_action_items)), "the recorder's Grok got only their own task");
check(!got.some((g) => g.to === "jo"), "nothing was sent for Jo (no Grok set up)");
check(!find("sam").some((m) => /Evening catch-up/i.test(m)) && !got.some((g) => /catch-up/i.test(g.body.title ?? "") && g.to !== "qa"), "the personal catch-up reached nobody else");
const cues = await (await fetch(`${base}/api/cues`)).json(); const shareCues = (cues.cues ?? cues).filter((c: any) => c.kind === "share");
const mentor = find("qa").find((m) => /pricing/i.test(m) && /^company_why: ask/m.test(m));
check(!!mentor && shareCues.some((c: any) => /never names True Nature/.test(c.question)), "a work meeting placed nowhere, naming no company: private, and Clarify asks");
check(!find("sam").some((m) => /pricing/i.test(m)), "the unsure meeting reached nobody else before an answer");
check(!shareCues.some((c: any) => /catch-up/i.test(c.title ?? "")), "the personal catch-up got no card");
console.log(JSON.stringify(got.map((g) => ({ to: g.to, title: g.body.title, items: g.body.your_action_items })), null, 1));
console.log(find("qa").filter((m) => /launch/i.test(m)).map((m) => m.slice(0, 700)).join("\n=====\n")); boot.kill(); process.exit();
