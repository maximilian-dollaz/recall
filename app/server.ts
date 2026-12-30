// Context Library app: one page to save anything, one page to find it again.
// http://localhost:3344 on this Mac; phones reach it over the private network.
//
// Each person (identified by their phone on the private network) has their own
// library: a GBrain source, a files folder, a vault, and reminders.
// Saving is instant: the item is stored and acknowledged, and the librarian
// (vision, OCR, transcription, filing) works through a queue in the background.

import { join, dirname, basename } from "node:path";
import { jpegArgs, MAC } from "./img.ts";
import * as shortcutPool from "./shortcut-pool.ts";
import * as meetings from "./meetings.ts";
import { lookup } from "node:dns/promises";
import { mkdirSync, existsSync, readdirSync, readFileSync, unlinkSync, renameSync, statfsSync, statSync, rmSync, copyFileSync, writeFileSync } from "node:fs";
import * as gb from "./gbrain.ts";
import * as usage from "./usage.ts";
import { file as fileItem, loadCatalog, updateCatalog, noteProposal, chat, withEngine, engineFor, laneOf, onComputer } from "./librarian.ts";
import { extractFile, extractUrl, stripSecrets, nameFor } from "./extract.ts";
import { vaultFor } from "./vault.ts";
import { addReminder, setState as setReminderState, renameReminder, removeReminder, due as dueReminders, dueDate, describe as describeReminder, parseWhen, namedProject } from "./reminders.ts";
import { whoIs, setWelcomed, deviceKind, listPeople, type Person } from "./identity.ts";
import { keysPage, saveServiceKey } from "./service-keys.ts";
import * as projects from "./projects.ts";
import { isSoulPath, soulProxy } from "./soul.ts";
import * as topics from "./topics.ts";
import * as cues from "./cues.ts";
import * as teach from "./teach.ts";
import * as store from "./store.ts";
import * as thoughts from "./thoughts.ts";
import * as organize from "./organize.ts";
import { join_ as joinDoor, joinPage, sessionEmail, page as doorPage, mintHandoff, helloDoor, helloManifest, startPair, pairPage, approvePair, pollPair } from "./door.ts";
import { teamEntry, googleSignIn, signInPage, privacyPage } from "./google.ts";
import * as boards from "./board.ts";
import * as buckets from "./buckets.ts";
import * as company from "./company.ts";
import * as labels from "./meeting-labels.ts";
import * as same from "./same-meeting.ts";
import * as appleSignIn from "./apple-signin.ts";
import * as followup from "./followup.ts";
import { libraries } from "./identity.ts";
import { boardRoutes, boardDoor } from "./boards-routes.ts";
import { findRoutes } from "./recent.ts";
import * as dupes from "./dupes.ts";
import * as pieces from "./pieces.ts";
import * as trash from "./trash.ts";
import { visualizeRoutes } from "./visualize.ts";
import { mintKey, emailForKey, deviceForKey } from "./keys.ts";
import * as deepgram from "./deepgram.ts";
import * as remind from "./remind.ts";
import * as share from "./share.ts";
import * as agents from "./agents.ts";
import * as mcp from "./mcp.ts";
import * as oauth from "./oauth.ts";
import * as create from "./create.ts";
import { connectorRoutes } from "./connectors.ts";
import * as connectors from "./connectors.ts";
import * as intake from "./intake.ts";
import * as social from "./social.ts";
import * as canva from "./canva.ts";
import * as sparks from "./sparks.ts";
import { today as todayView } from "./today.ts";

import { CODE, DATA as ROOT, PORTS, TWIN } from "./paths.ts";
import { PUBLIC_URL as CONFIG_URL, PUBLIC_HOST, OWNER_NAME, TAILNET_HOST } from "./config.ts";
// Files that get a picture on their tile: photos, and videos (a frame from them).
const VISUAL = /\.(png|jpe?g|gif|webp|heic|mp4|mov|m4v|webm)$/i;
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "") || "item";
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }; // local date, not UTC
const json = (data: unknown, status = 400) => Response.json(data, { status });
const recent = new Map<string, string[]>(); // per person: recent searches (for "when we work on X")

// ── Pages ──────────────────────────────────────────────────────────────────
function pageMarkdown(f: { key?: string; title: string; type: string; shelf: string; tags: string[]; summary: string; notes: string; body: string; files: string[]; url?: string; kind: string; state?: string; bring_back?: string; bring_back_when?: string; saved_by?: string; project?: string; batch?: string; duplicate_of?: string; company?: company.Why | "kept-out" | "ask" | "personal"; personal?: boolean; said_on?: string; thought?: string }) {
  const fm = [
    "---",
    `title: ${JSON.stringify(f.title)}`,
    `type: ${f.type}`,
    `shelf: ${f.shelf}`,
    f.project ? `project: ${f.project}` : null,
    f.batch ? `batch: ${f.batch}` : null,
    f.duplicate_of ? `duplicate_of: ${f.duplicate_of}` : null,
    f.company === "kept-out" ? "company: false\ncompany_why: rule" : f.company === "ask" ? "company: false\ncompany_why: ask" : f.company === "personal" ? "company: false\ncompany_why: personal" : f.company ? `company: true\ncompany_why: ${f.company}` : null, // the Company Brain switch (company.ts); "ask" waits in Clarify, private
    f.personal ? "personal: true" : null, // only its owner sees it, whatever project it's in (board.ts)
    `kind: ${f.kind}`,
    f.thought ? `thought: ${f.thought}` : null, // the kind of thought (thoughts.ts)
    `state: ${f.state ?? "idea"}`,
    f.bring_back ? `bring_back: ${f.bring_back}` : null,
    f.bring_back_when ? `bring_back_when: ${JSON.stringify(f.bring_back_when)}` : null,
    `tags: [${f.tags.map((t) => JSON.stringify(t)).join(", ")}]`,
    `saved: ${f.said_on ?? today()}`, // something said long ago (an imported voice note) sits on the day it was said
    f.said_on ? `imported: ${today()}` : null,
    `saved_at: ${new Date().toISOString()}`,
    `saved_via: app`,
    f.saved_by ? `saved_by: ${JSON.stringify(f.saved_by)}` : null,
    f.key ? `key: ${JSON.stringify(f.key)}` : null,
    f.url ? `url: ${f.url}` : null,
    f.files.length ? `files: [${f.files.map((x) => JSON.stringify(x)).join(", ")}]` : null,
    "---",
  ].filter(Boolean).join("\n");
  const parts = [fm, "", f.summary ? `> ${f.summary}` : "", ""];
  if (f.notes) parts.push("## Why I saved this", "", f.notes, "");
  if (f.files.length) parts.push("## Attached", "", ...f.files.map((x) => `- ${x}`), "");
  if (f.body) parts.push(f.kind === "image" || f.kind === "video" ? "## What the picture shows" : "## Content", "", f.body, "");
  return parts.join("\n");
}

// ── Save: instant acknowledge, background filing ───────────────────────────
type Job = { source?: string; id: string; person: string; notes: string; url: string; keepLocal: boolean; remind: string; remindWhen: string; who: string; files: string[]; created: string; attempts?: number; privacyDecided?: boolean; project?: string; batch?: string; title?: string; device?: "phone" | "computer"; company?: boolean; preview?: string; heldTitle?: string;
  /** A newer version of something already filed (a picked Drive file that was edited): it takes that page's place. */ replaces?: string; personal?: boolean; dated?: string };
// Behind the person's Google sign-in: fetched from here, these are only ever the sign-in page.
const SIGNED_IN = /^https:\/\/(docs|drive)\.google\.com\//i;

function inboxDir(p: Person) { const d = join(p.dir, "inbox"); mkdirSync(d, { recursive: true }); return d; }

// Fetching what people drop from the web. Only public addresses: never this Mac or the local network.
async function publicUrl(raw: string): Promise<URL | null> {
  let u: URL; try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  try {
    const { address } = await lookup(u.hostname);
    if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(address) || /^(::1|::|f[cd]|fe80)/i.test(address)) return null;
  } catch { return null; }
  return u;
}
async function safeFetch(raw: string, ms: number): Promise<Response | null> {
  let next = raw;
  for (let hop = 0; hop < 4; hop++) {
    const u = await publicUrl(next); if (!u) return null;
    const r = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(ms), headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", accept: "text/html,image/*,*/*" } }).catch(() => null);
    if (!r) return null;
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { next = new URL(r.headers.get("location")!, u).toString(); continue; }
    return r.ok ? r : null;
  }
  return null;
}
/** Download an image from the web into dir. Returns the path, or null if it isn't a reachable image. */
/** Download an image from the web into dir. Pinterest: the full original first, its 736x copy if there is none. */
async function fetchImage(src: string, dir: string, name: string): Promise<string | null> {
  const pin = src.match(/^(https:\/\/i\.pinimg\.com)\/(?:\d{2,4}x|originals)\/(.+)$/);
  if (pin) for (const size of ["originals", "736x"]) { const p = await fetchImageOnce(`${pin[1]}/${size}/${pin[2]}`, dir, name); if (p) return p; }
  return fetchImageOnce(src, dir, name);
}
async function fetchImageOnce(src: string, dir: string, name: string): Promise<string | null> {
  const r = await safeFetch(src, 10_000); if (!r) return null;
  const type = r.headers.get("content-type") ?? ""; if (!type.startsWith("image/")) return null;
  const buf = await r.arrayBuffer().catch(() => null); if (!buf || buf.byteLength > 25 * 1024 ** 2 || buf.byteLength < 200) return null;
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "image/avif": "avif" } as Record<string, string>)[type.split(";")[0]] ?? "jpg";
  mkdirSync(dir, { recursive: true }); const p = join(dir, `${name}.${ext}`); await Bun.write(p, buf); return p;
}
/** A page's preview picture (og:image / twitter:image), if it has one. */
async function previewImage(page: string): Promise<string | null> {
  const r = await safeFetch(page, 8_000); if (!r || !(r.headers.get("content-type") ?? "").includes("html")) return null;
  const html = (await r.text().catch(() => "")).slice(0, 400_000);
  const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]*content=["']([^"']+)["']/i) ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
  if (!m) return null;
  try { return new URL(m[1].replace(/&amp;/g, "&"), page).toString(); } catch { return null; }
}

/** A save made by Recall itself (a picture kept from Visualize): queued and filed like any other, into the project picked. */
async function queueSave(person: Person, input: { notes: string; files: string[]; project?: string; source?: string; keepLocal?: boolean; remind?: boolean; replaces?: string }) {
  const id = `${today()}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = join(person.dir, input.keepLocal ? "vault" : "files", id); mkdirSync(dir, { recursive: true });
  const files = input.files.map((src) => { const p = join(dir, basename(src)); copyFileSync(src, p); return p; });
  // A project id, or a new project's name (Keep → New project…): made on the spot.
  const cat = await loadCatalog();
  const project = !input.project ? undefined : projects.projectsOf(cat).some((p) => p.id === input.project) ? input.project : (await projects.resolveProject(cat, input.project))?.id;
  // A meeting the person connected their recorder for is theirs to keep in Recall: never held for the privacy question.
  // Anything else a connector brings in is sorted like a phone save: if it looks personal, Clarify asks.
  const job: Job = { id, person: person.id, notes: input.notes, url: "", keepLocal: !!input.keepLocal, remind: input.remind ? "2m" : "never", remindWhen: "", who: person.name, files, created: new Date().toISOString(), project, source: input.source, ...(input.source?.startsWith("meeting:") || input.source?.startsWith("apple-notes") || input.replaces ? { privacyDecided: true } : {}), ...(input.replaces ? { replaces: input.replaces } : {}) };
  await Bun.write(join(inboxDir(person), `${id}.json`), JSON.stringify(job));
  boards.invalidate(); kick();
  return { id };
}
// What connectors bring in sorts itself (Max, 3 Dec 2026: "eliminate the New tab"): the librarian picks the project
// and, when something looks personal, Clarify asks Private or Shareable. A Doc's tabs come in as one page.
const autoSaver = (p: Person, input: { notes: string; files: string[]; source: string; sections?: intake.Section[]; replaces?: string; project?: string }) =>
  queueSave(p, { notes: input.notes, files: input.files, source: input.source, remind: false, replaces: input.replaces, project: input.project });
// Living notes: a note that comes in again (edited in Apple Notes) replaces the page it made the first time, so Recall
// holds its latest words once. Kept per person: source ("apple-notes:<note id>") → page and project.
const livingFile = (p: Person) => join(p.dir, "living-sources.json");
function livingOf(p: Person): Record<string, { slug: string; project?: string }> { try { return JSON.parse(readFileSync(livingFile(p), "utf8")); } catch { return {}; } }
function livingSet(p: Person, source: string, slug: string, project?: string) { const m = livingOf(p); m[source] = { slug, ...(project ? { project } : {}) }; writeFileSync(livingFile(p), JSON.stringify(m)); }
// Items that were waiting in the old New tab are filed the same way, once, at start.
async function flushIntake() {
  for (const p of await allPeople().catch(() => [] as Person[])) for (const it of intake.waiting(p)) {
    try { await autoSaver(p, { notes: it.notes, files: it.files, source: it.source }); await intake.skip(p, it.id); console.log(`[intake] ${p.id}: ${it.id} filed (the New tab is gone)`); }
    catch (e) { console.error(`[intake] ${p.id}: ${it.id} not filed: ${String(e).slice(0, 160)}`); }
  }
}
setTimeout(() => flushIntake().catch(() => {}), 15_000);
intake.use({
  keep: (p, input) => queueSave(p, input), // the old New tab; nothing new goes there
  suggest: async (_p, item, ex) => {
    const names = projects.projectsOf(await loadCatalog()).map((x) => x.name);
    const { system, user } = intake.suggestPrompt(item, names, ex);
    const raw = await chat([{ role: "system", content: system }, { role: "user", content: user }], { json: true });
    return intake.parseProposal(raw, item.sections?.length ?? 0);
  },
  refill: (p) => {
    for (const v of Object.keys(meetings.VENDORS) as meetings.Vendor[]) if (meetings.connected(v, p.id)) meetings.syncPerson(v, p, meetingSaver(p)).catch(() => {});
  },
});
// Visualize canvases: one per team board (members), and one of your own per person ("me-<id>").
// Creator mode spends Max's Higgsfield/OpenAI money, so it's for the team: people on the Team board (friends aren't).
const canVisualize = (personId: string, boardId: string) => boards.canSee(personId, boards.defaultId()) && (boardId === `me-${personId}` || boards.canSee(personId, boardId));

async function spokenNote(voice: File, person: Person): Promise<string> {
  const tmp = join(person.dir, "inbox", `voice-${Date.now()}.${(voice.name.split(".").pop() || "m4a").replace(/[^a-z0-9]/gi, "")}`);
  mkdirSync(join(person.dir, "inbox"), { recursive: true }); await Bun.write(tmp, voice);
  try {
    const said = await deepgram.transcribeAny(tmp, deepgram.allowed(await isOwner(person)));
    // A recording that gave no words is kept (privately, in this person's folder) so it can be checked.
    if (!said) { const keep = join(person.dir, "voice-check"); mkdirSync(keep, { recursive: true }); copyFileSync(tmp, join(keep, `${Date.now()}-${voice.name.replace(/[^\w.-]/g, "_") || "voice"}`)); console.error(`[voice] ${person.id}: no words; kept ${voice.name} (${voice.size} bytes, ${voice.type || "no type"})`); }
    return said;
  }
  catch (e) { console.error(`[voice] ${person.id}: ${String(e).slice(0, 200)}`); return ""; } // saved anyway; Clarify asks which project
  finally { try { unlinkSync(tmp); } catch {} }
}

async function save(req: Request, person: Person) {
  const form = await req.formData();
  let notes = String(form.get("notes") ?? "").trim();
  // Links: pasted or dropped (several at once is fine). Images dragged off a web page arrive as image_url.
  // Words shared from an app (a note from Apple Notes, a passage from anywhere): kept whole as a text file named by its
  // first line, links inside and all. Words that are only a link are saved as that link.
  const shared = String(form.get("text") ?? "").replace(/\r\n?/g, "\n").replace(/\uFFFC/g, "").trim().slice(0, 2_000_000);
  const sharedLink = /^https?:\/\/\S+$/i.test(shared) ? shared : "";
  const links = [...new Set([...form.getAll("url").map((v) => String(v).trim()), sharedLink].filter((v) => /^https?:\/\//i.test(v)))];
  const imageUrls = [...new Set(form.getAll("image_url").map((v) => String(v).trim()).filter((v) => /^https?:\/\//i.test(v)))].slice(0, 30);
  const url = links[0] ?? "";
  const keepLocal = form.get("local") === "on" || form.get("local") === "true";
  const rawWho = (() => { const w = String(form.get("who") ?? ""); try { return decodeURIComponent(w); } catch { return w; } })();
  const who = (rawWho.match(/^(.+?)[’']s\b/)?.[1] ?? rawWho.replace(/\s+(iPhone|iPad|phone)$/i, "")).trim().slice(0, 40) || person.name;
  const remind = String(form.get("remind") ?? "2m");
  const remindWhen = remind === "when" ? String(form.get("remind_when") ?? "").trim() : "";
  // Personal: the person's own voice notes and reflections. Filed into their projects like anything else, but never on a
  // team board or in the Company Brain unless they switch it on by hand, and never held for "Private or Shareable?".
  const personal = /^(1|true|on|yes)$/i.test(String(form.get("personal") ?? ""));
  // The day something was said, for an archive brought in later (Memoket, Granola): the page sits on that day.
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(String(form.get("date") ?? "").trim()) && !isNaN(Date.parse(String(form.get("date")).trim())) ? String(form.get("date")).trim() : undefined;
  const pageTitle = String(form.get("title") ?? "").trim().slice(0, 300); // the browser tab's own title (the extension sends it)
  const uploads = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (shared && !sharedLink) {
    const first = shared.split("\n").find((l) => l.trim())?.trim() ?? "Note";
    const name = first.replace(/[/\\:*?"<>|#]+/g, "-").replace(/\s+/g, " ").slice(0, 80).trim() || "Note";
    uploads.push(new File([shared + "\n"], `${name}.md`, { type: "text/markdown" }));
  }
  // The shortcut's recorded note ("voice"): turned into words now, so the project is known from the first moment.
  const voice = form.get("voice");
  if (!notes && voice instanceof File && voice.size) notes = await spokenNote(voice, person);
  // A project picked on the page or in the shortcut menu: it wins over anything guessed. Unknown ids are ignored.
  const picked = String(form.get("project") ?? "").trim();
  const project = picked && projects.projectsOf(await loadCatalog()).some((p) => p.id === picked) ? picked : undefined;
  // One shortcut run sends each photo on its own; they share a batch so the board shows them as one card.
  const rawBatch = String(form.get("batch") ?? "").trim();
  // A recorded note is sent with every item, so its words can differ slightly per item; the run's time alone groups them.
  const batch = rawBatch ? `${person.id}-${new Bun.CryptoHasher("sha1").update(rawBatch + "|" + (voice instanceof File ? "voice" : notes)).digest("hex").slice(0, 12)}` : undefined;
  if (!notes && !url && !uploads.length && !imageUrls.length) return json({ error: "Attach something or write a note." });
  // A meeting pasted into Claude (or any agent) and sent here: filed as a meeting like a notetaker's, so it reaches the
  // Company Brain and joins the same call recorded by someone else. "Meeting from <app>: <title> (<date>)." leads the note.
  const mTitle = String(form.get("meeting_title") ?? "").replace(/\s+/g, " ").replace(/[()]/g, "").trim().slice(0, 160);
  const mDate = String(form.get("meeting_date") ?? "").trim().match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? "";
  const mApp = String(form.get("meeting_app") ?? "").replace(/[^\w .'-]/g, "").trim().slice(0, 40) || "a pasted transcript";
  const pastedMeeting = form.get("meeting") === "1" && !!mTitle && !keepLocal;
  if (pastedMeeting) notes = [`Meeting from ${mApp}: ${mTitle}${mDate ? ` (${mDate})` : ""}.`, notes].filter(Boolean).join("\n\n");
  // A connector's save (Apple Notes sends intake=1): filed and sorted like any other save (the New tab is gone).
  if (form.get("intake") === "1" && notes) {
    const title = (notes.split("\n")[0] ?? "Note").replace(/^From Apple Notes:\s*/i, "").replace(/[/\\:*?"<>|]+/g, "-").slice(0, 80) || "Note";
    const tmp = join(person.dir, "intake", `tmp-${Date.now()}`); mkdirSync(tmp, { recursive: true });
    const f = join(tmp, `${title}.md`); writeFileSync(f, notes.split("\n").slice(1).join("\n").trim() + "\n");
    const source = String(form.get("source") ?? "apple-notes").slice(0, 200);
    if (/^apple-notes/.test(source)) connectors.notesSeen(person.id);
    const before = /^apple-notes:/.test(source) ? livingOf(person)[source] : undefined;
    // Edited again before its first version was filed: the waiting save takes the newer words (no second page).
    if (!before && /^apple-notes:/.test(source)) {
      const inbox = join(person.dir, "inbox");
      for (const name of existsSync(inbox) ? readdirSync(inbox).filter((x) => x.endsWith(".json")) : []) {
        const path = join(inbox, name); let job: Job; try { job = JSON.parse(readFileSync(path, "utf8")); } catch { continue; }
        if (job.source !== source || !job.files[0] || !existsSync(job.files[0])) continue;
        copyFileSync(f, job.files[0]); job.notes = notes.split("\n")[0]; await Bun.write(path, JSON.stringify(job));
        rmSync(tmp, { recursive: true, force: true }); return json({ ok: true, updated: true }, 200);
      }
    }
    try { await autoSaver(person, { notes: notes.split("\n")[0], files: [f], source, ...(before ? { replaces: before.slug, project: before.project } : {}) }); return json({ ok: true, updated: !!before }, 200); }
    catch (e) { return json({ error: String((e as Error).message) }, 500); }
    finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  if (freeBytes() < 5 * 1024 ** 3) return json({ error: `Not saved: the library's disk is almost full. Tell ${OWNER_NAME}.` }, 507);

  // Keep the originals right away.
  const id = `${today()}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = join(person.dir, keepLocal ? "vault" : "files", id);
  const saved: string[] = [];
  for (const [i, u] of uploads.entries()) {
    mkdirSync(dir, { recursive: true });
    const name = u.name.replace(/[/\\]/g, "-").replace(/^\.+$/, "file") || "file";
    const p = join(dir, existsSync(join(dir, name)) ? `${i + 1}-${name}` : name);
    await Bun.write(p, u);
    saved.push(p);
  }
  // A picture for what came from the web: the dragged image itself, or the link's preview image, so the board shows it.
  if (!keepLocal) {
    for (const [i, src] of imageUrls.entries()) { const p = await fetchImage(src, dir, `web-${i + 1}`); if (p) saved.push(p); }
    if (url && !saved.length && !SIGNED_IN.test(url)) { const og = await previewImage(url); const p = og ? await fetchImage(og, dir, "preview") : null; if (p) saved.push(p); }
  }
  const named = !project && !keepLocal ? projects.namedIn(await loadCatalog(), notes) : [];
  // Phone or computer: only matters with RECALL_USE_COMPUTERS on (librarian.ts engineFor); otherwise Claude reads every save. The shortcut's
  // key says so when it was made for a Mac; else the device name the shortcut sends ("Max's iPhone"); else the browser.
  const device: Job["device"] = (req.headers.get("x-recall-device") as Job["device"]) || (/iPhone|iPad|iPod/i.test(rawWho) ? "phone" : /\b(Mac|MacBook|iMac)\b/i.test(rawWho) ? "computer" : deviceKind(req.headers.get("user-agent") ?? "") as Job["device"]);
  const job: Job = { id, person: person.id, device, notes, url, keepLocal, remind, remindWhen, who, files: saved, created: new Date().toISOString(), project: project ?? (named.length === 1 ? named[0].id : undefined), title: pageTitle || undefined, batch: batch ?? (links.length > 1 ? `${person.id}-${id}` : undefined), ...(personal ? { personal: true, privacyDecided: true } : {}), ...(dated ? { dated } : {}) };
  if (pastedMeeting) job.source = "meeting:pasted"; // filed as a meeting; a call that reads personal still asks Private or Shareable
  await Bun.write(join(inboxDir(person), `${id}.json`), JSON.stringify(job));
  // Every further link becomes its own save with the same words, shown together on the board.
  for (const extra of links.slice(1)) {
    const xid = `${today()}-${Math.random().toString(36).slice(2, 8)}`; const xdir = join(person.dir, keepLocal ? "vault" : "files", xid);
    const og = keepLocal || SIGNED_IN.test(extra) ? null : await previewImage(extra); const pic = og ? await fetchImage(og, xdir, "preview") : null;
    const xjob: Job = { ...job, id: xid, url: extra, files: pic ? [pic] : [] };
    await Bun.write(join(inboxDir(person), `${xid}.json`), JSON.stringify(xjob));
  }
  boards.invalidate();
  if (project && !keepLocal) for (const p of saved) boards.warm(p.replace(ROOT + "/", "")).catch(() => {});
  kick();
  return json({ ok: true, id, title: "✓", queued: true }, 200);
}

/** This library's page for the same call as `notes` ("Meeting from Roam: Weekly sync (2026-12-21)."), and how `md` compares. */
function sameCall(dir: string, notes: string, md: string, jobId?: string): { id: string; old: string; match: same.Match } | null {
  const key = boards.meetingKey({ notes, title: "", tags: ["meeting"] }); if (!key) return null;
  let found: { id: string; old: string; match: same.Match } | null = null;
  for (const it of projects.scanPages(dir)) {
    if (boards.meetingKey(it) !== key) continue;
    // This very save, tried again after a hiccup: its own page is finished, never mistaken for an earlier recording.
    const own = !!jobId && it.files.some((f) => f.includes(`/${jobId}/`));
    if (own && it.id.endsWith(`-${jobId!.slice(-6)}`)) return null;
    let old = ""; try { old = readFileSync(join(dir, `${it.id}.md`), "utf8"); } catch { continue; }
    const match = own ? "fuller" : same.compare({ md: old, app: same.appOf(it.notes) }, { md, app: same.appOf(notes) });
    if (match === "skip") return { id: it.id, old, match };
    if (match === "fuller" && !found) found = { id: it.id, old, match };
  }
  return found;
}

/** The librarian's turn: read, file, store. Runs one job at a time in the background. */
async function process(job: Job, person: Person) {
  let lastMeeting: { lab: labels.Labels; md: string; toCompany: unknown } | null = null; // a labelled meeting, for sharing it after it's filed
  // The same call, already here from another notetaker or a teammate: kept once, decided before any AI reads it.
  let earlier: { id: string; old: string; project?: string; unplaced: boolean } | null = null;
  if (same.automatic(job.source) && !job.keepLocal && !job.replaces) {
    const md = job.files.filter((f) => f.endsWith(".md")).map((f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } }).join("\n");
    // Kept private in the vault (something hard was said in it): another recording of that call never comes out into the library.
    const key = boards.meetingKey({ notes: job.notes, title: "", tags: ["meeting"] });
    for (const v of key ? vaultFor(person.dir).list(undefined, 100_000) : []) {
      if (v.id === job.id || boards.meetingKey({ notes: v.notes, title: "", tags: ["meeting"] }) !== key) continue;
      const match = same.compare({ md: v.body, app: same.appOf(v.notes) }, { md, app: same.appOf(job.notes) });
      if (match === "skip") { filedAs.set(`${person.id}:${job.id}`, `vault:${v.id}`); console.log(`[same call] ${person.id}: ${job.id} is already here, private`); return; }
      if (match === "fuller") { job.keepLocal = true; job.privacyDecided = true; }
    }
    const hit = job.keepLocal ? null : sameCall(person.dir, job.notes, md, job.id);
    if (hit?.match === "skip") { filedAs.set(`${person.id}:${job.id}`, hit.id); console.log(`[same call] ${person.id}: ${job.id} is already here as ${hit.id}`); return; }
    if (hit) {
      const fm = /^---\n([\s\S]*?)\n---/.exec(hit.old)?.[1] ?? "";
      earlier = { id: hit.id, old: hit.old, project: /^project: *(\S+)\s*$/m.exec(fm)?.[1], unplaced: /^unplaced:/m.test(fm) };
      if (/^personal: *true/m.test(fm)) job.personal = true;
      console.log(`[same call] ${person.id}: ${job.id} is fuller, takes the place of ${hit.id}`);
    }
  }
  let body = "", kind = "other", title = "", taken: string | undefined;
  for (const p of job.files) {
    const e = await extractFile(p, job.notes);
    kind = e.kind; if (e.title) title = e.title; if ((e as any).taken && !taken) taken = (e as any).taken;
    if (e.text) body += (body ? "\n\n" : "") + `### ${nameFor(p)}\n\n${e.text}`;
  }
  if (job.url && !SIGNED_IN.test(job.url) && await publicUrl(job.url)) { const e = await extractUrl(job.url).catch(() => null); if (e) { kind = "link"; title = e.title ?? title; body += (body ? "\n\n" : "") + e.text; } }
  // A sign-in wall's title ("Instagram: Log in") or none: the title the person's browser showed.
  if (job.title && (!title || /\b(sign[ -]?in|log ?in)\b/i.test(title))) title = job.title;
  if (projects.VOICE_APPS.test(job.who ?? "") && (kind === "document" || kind === "other" || kind === "note")) kind = "voice";
  const whole = stripSecrets(body); // the page keeps 200k characters; the pieces read up to 1M
  body = whole.slice(0, 200_000);

  // A voice note with no typed sentence: what was said is the sentence (what it's for, when to bring it back).
  const notes = job.notes || (kind === "audio" ? body.replace(/^### .*\n\n/, "").replace(/^Voice note transcript:\n\n/, "").slice(0, 1500) : "");
  const care = cues.showsDistress(`${notes}\n${body.slice(0, 20000)}`);
  if (care) { job.keepLocal = true; job.privacyDecided = true; job.remind = "never"; job.remindWhen = ""; }
  if (cues.saidPrivate(notes)) { job.keepLocal = true; job.privacyDecided = true; }
  if (cues.saidShareable(notes)) job.privacyDecided = true;
  const catalog = await loadCatalog();
  // Choosing a team project is choosing to share it with the team, so it is never held for the privacy question.
  const wanted = job.project ?? earlier?.project;
  const chosen = wanted ? projects.projectsOf(catalog).find((x) => x.id === wanted) : undefined;
  if (chosen?.team) job.privacyDecided = true;
  // Teach (teach.ts): the librarian sees how this person has sorted things like this before, and, when nobody named
  // a project, guesses the known one it most likely belongs to. Clarify then asks "Right place?" and the answer teaches.
  const names = new Map(projects.projectsOf(catalog).map((x) => [x.id, x.name]));
  const guess = !chosen && !onComputer() && names.size > 0;
  const lessons = guess ? teach.lessons(person.dir, `${job.title ?? ""} ${notes} ${body.slice(0, 3000)}`, names) : "";
  const filing = await fileItem({ notes, text: body.slice(0, 6000), filename: job.files[0] ? nameFor(job.files[0]) : undefined, url: job.url || undefined, kind, lessons, guess }, catalog);
  if (filing.sensitive && !job.keepLocal && !job.privacyDecided) {
    // Looks personal and nobody said: wait, unsorted, until the person chooses. The text read so far goes with it, so
    // the card opens to the whole transcript or document while it waits (Max, 16 Dec: read every tile in Clarify).
    job.preview = body; job.heldTitle = filing.title;
    await Bun.write(join(cues.heldDir(person.dir), `${job.id}.json`), JSON.stringify(job));
    await cues.add(person.dir, { kind: "privacy", item: job.id, title: filing.title, snippet: filing.summary, thumb: job.files.map((f) => f.replace(ROOT + "/", "")).find((f) => VISUAL.test(f)),
      question: "This looks personal. Keep it private, or okay to share?", options: [{ id: "private", label: "Private" }, { id: "shareable", label: "Shareable" }] });
    console.log(`[held] ${person.id}: ${job.id} waits for Private or Shareable`);
    return;
  }
  const shelf = catalog.shelves.find((s) => s.id === filing.shelf)!;
  const finalTitle = job.title && (SIGNED_IN.test(job.url) || job.personal) ? job.title : title && filing.confidence < 0.6 ? title : filing.title;
  // An update of a living file keeps its page (same address, links and project); anything else gets a new one.
  const place = earlier?.id ?? job.replaces;
  const updating = !!place && /^[\w-]+\/[\w.-]+$/.test(place);
  const slug = updating ? place! : `${shelf.id}/${job.dated ?? today()}-${slugify(finalTitle)}-${job.id.slice(-6)}`; // the job id keeps same-day, same-title saves apart
  // An archive (said before today, brought in now): filed and findable, but quiet. No reminders, no "when should this
  // come back?" questions and no Remind lines from hundreds of old notes at once.
  // Neither does a first sync of someone's notetaker: calls from before the last few days start no agents (same-meeting.ts).
  const archive = (!!job.dated && job.dated < today()) || same.pastCall(job.source, job.notes);
  const rel = [...new Set([...job.files.map((p) => p.replace(ROOT + "/", "")), ...(earlier ? projects.scanPages(person.dir).find((x) => x.id === earlier!.id)?.files ?? [] : [])])]; // a page that took another's place keeps its files too
  // The note's "when to resurface" wins over the form's default; an explicit form choice wins over both.
  let remindWhen = job.remindWhen;
  let bringBack = remindWhen ? undefined : dueDate(job.remind);
  const saidDate = parseWhen(notes);
  // Only what the person said brings something back; the librarian's guesses made reminders nobody asked for.
  if ((job.remind === "2m" || job.remind === "never") && saidDate && !care) { bringBack = saidDate; remindWhen = ""; }
  const scope = gb.scopeFor(person.source);
  // A project Max names wins. The librarian's guess counts only if the item itself mentions that project
  // (its name or an alias); a small model otherwise drops everything into whichever project it knows.
  const guessed = filing.project ? projects.matchProject(catalog, filing.project) : undefined;
  const said = `${notes}\n${body.slice(0, 6000)}`.toLowerCase();
  const mentioned = !guessed || [guessed.name, ...(guessed.aliases ?? [])].some((n) => n.length >= 3 && said.includes(n.toLowerCase()));
  // What the person said wins, in this order: a known project named anywhere ("for Zero Proof, the back wall"),
  // first-mentioned first; then "this is for X" when X is a known project; then a new project only when they
  // said so outright ("for the Back Wall project", "a project called…"). Free text like "it's for the back wall"
  // never makes a project by itself: with nothing else to go on, Clarify asks.
  const inNotes = projects.namedIn(catalog, notes);
  const free = namedProject(notes);
  const freeKnown = free ? projects.matchProject(catalog, free) : undefined;
  const madeByThem = free && !freeKnown && /\bproject\b/i.test(notes) ? free : undefined;
  const spokenProject = inNotes[0]?.name ?? freeKnown?.name ?? madeByThem;
  // Recall's own guess, when nobody named a project: a known project, placed, then checked in Clarify (teach.ts).
  const inferred = guess && !spokenProject && guessed && !mentioned && (filing.project_confidence ?? 0.5) >= 0.4 ? guessed : undefined;
  const candidate = spokenProject ?? (mentioned ? filing.project : inferred?.name);
  const isNew = !chosen && !!candidate && !projects.matchProject(catalog, candidate) && !projects.projectsOf(catalog).some((x) => x.id === slugify(candidate));
  // Projects come from trends (Max, 16 Dec 2026): a new project the librarian thought of for one save isn't made here.
  // The save joins the pool with that name as a hint, and organize.ts proposes the project once several point to it.
  // Meetings keep their own flow below; a project the person named is always made.
  const heldNew = isNew && !spokenProject && !job.source?.startsWith("meeting:") ? candidate : undefined;
  const project = chosen ?? (heldNew || earlier?.unplaced ? undefined : await projects.resolveProject(catalog, candidate));
  // A copy of something already filed (the same picture or link): say so on the page, and ask once.
  const dup = job.keepLocal ? undefined : dupes.duplicateOf(person.dir, ROOT, job.files, job.url || undefined);

  if (job.keepLocal) {
    vaultFor(person.dir).put({ id: job.id, title: finalTitle, shelf: shelf.id, tags: filing.tags, summary: filing.summary, notes: job.notes, body, files: rel, created: job.created });
    // The start of this call was already with the company, and the whole of it turned out private: that page comes back too.
    if (earlier && company.read(earlier.old).company && company.read(earlier.old).why !== "hand") await gb.putPage(scope, earlier.id, company.mark(earlier.old, false, "personal"));
  } else {
    // The Company Brain: switched on while it waited in Clarify, asked for in the person's words or in the thing
    // itself ("Save to Company Brain"), or a meeting (company.ts). The care rule already made distress private.
    // A meeting is labelled first (meeting-labels.ts): who was there, who said what, subjects, decisions, action items
    // and the one next step. Who was there also decides whether the whole team gets it (two teammates in it).
    const meetingJob = !!job.source?.startsWith("meeting:");
    const lab = meetingJob && !care && !job.personal ? await labels.labelMeeting(finalTitle, `${notes}\n\n${whole}`, labels.named(whole), job.who || person.name) : null;
    let toCompany = job.company ? "hand" as const : job.personal ? undefined : company.decide({ notes, body: whole, meeting: meetingJob, title: finalTitle, private: care, project: project?.id, saver: person.name, shelf: shelf.id, person: person.id, kind, attendees: lab?.attendees ?? labels.named(whole), talk: lab?.talk }, company.rules(), boards.companyFacts(catalog)) ?? undefined;
    // Why it asks, in words that are true of this call: filed under True Nature and still asking looked like a mistake.
    let askedFor = toCompany === "ask" && lab?.talk === "mixed" ? "This call mixes work and personal talk. Share it with the team?" : "";
    if (earlier) {
      // The switch as a person left it stays; a call once read as personal, or still being asked about, never goes in by itself.
      const was = company.read(earlier.old), typed = same.ownWords(earlier.old), before = toCompany;
      if (was.why === "hand") toCompany = was.company ? "hand" : undefined;
      else if (["personal", "ask"].includes(String(was.why)) && toCompany && !["personal", "kept-out"].includes(toCompany)) toCompany = "ask";
      else if (typed && !was.company && toCompany && !["personal", "kept-out"].includes(toCompany)) toCompany = "ask"; // their own words are on it
      if (toCompany === "ask" && before !== "ask") askedFor = String(was.why) === "personal" ? "An earlier copy of this call was read as personal. Share it with the team?"
        : typed ? "You wrote your own words on this call. Share it with the team?" : "An earlier copy of this call was still waiting on this answer. Share it with the team?";
      await cues.forgetKind(person.dir, earlier.id, "share");
    }
    const provenance = [job.who ? `Saved by ${job.who}` : null, taken ? `photo taken ${taken}` : null, kind === "audio" ? "voice note" : null].filter(Boolean).join(", ");
    let md = pageMarkdown({ key: filing.key, title: finalTitle, type: shelf.type, shelf: shelf.id, tags: filing.tags, summary: filing.summary, notes: [job.notes, earlier && same.ownWords(earlier.old)].filter(Boolean).join("\n\n"), body: (provenance ? `${provenance}.\n\n` : "") + body, files: rel, url: job.url || undefined, kind, bring_back: bringBack, bring_back_when: remindWhen || undefined, saved_by: job.who || undefined, project: project?.id, batch: job.batch, duplicate_of: dup?.id, company: toCompany, personal: job.personal, said_on: job.dated, thought: filing.thought });
    if (lab) md = labels.withLabels(md, lab);
    if (earlier) md = same.keepChoices(earlier.old, md);
    lastMeeting = lab ? { lab, md, toCompany } : null;
    // Apple Notes are the person's own thinking: in their library (Find and their own agents read it), never on the team
    // board by itself, even when sorted into a shared project. The note's own words ("save to Company Brain") or the
    // switch on the item still put it there.
    const notesOff = job.source?.startsWith("apple-notes") && !toCompany;
    await gb.putPage(scope, slug, notesOff ? company.mark(md, false, "hand") : md);
    for (const t of filing.tags) await gb.addTag(scope, slug, t).catch(() => {});
    if (project) await gb.addTag(scope, slug, `project:${project.id}`).catch(() => {});
    await gb.addTag(scope, slug, `shelf:${shelf.id}`).catch(() => {});
    // Not sure it's the company's: private for now, and Clarify asks the person who saved it (company.ts meetingVerdict).
    const heldIn = project && !buckets.shareable(catalog).ids.has(project.id) ? buckets.bucketOfProject(catalog, project.id)?.bucket.name : undefined;
    if (toCompany === "ask") await cues.add(person.dir, { kind: "share", item: slug, title: finalTitle, snippet: filing.summary,
      question: heldIn ? `Filed under ${heldIn}, which doesn't share by itself. Share it with the team?`
        : askedFor ? askedFor
        : /true ?nature/i.test(`${notes}\n${whole}`) ? "True Nature comes up only in passing here. Share it with the team?"
        : `A meeting${lab?.attendees?.length ? ` with ${lab.attendees.slice(0, 3).join(", ")}` : ""} that never names True Nature. Share it with the team?`,
      options: [{ id: "share", label: "Share with True Nature" }, { id: "private", label: "Keep private" }] });
    // A long doc, meeting or voice note: its pieces are pulled out after this, a part at a time.
    // Remind reads every new note, meeting and voice note with real text: lines worth living, and things to make real.
    // A typed note, or a voice note from the shortcut, keeps its words in the note itself, not the body: read both.
    const said = [job.notes, whole].filter(Boolean).join("\n\n");
    if (!care && !archive && kind !== "image" && kind !== "video" && said.length >= 120 && (remind.on(person.dir) || await isOwner(person).catch(() => false)))
      sparksFrom(person, slug, finalTitle, said).catch((e) => console.error(`[remind] ${person.id}: ${String(e).slice(0, 200)}`));
    if (!care && kind !== "image" && kind !== "video" && Bun.env.RECALL_PIECES === "1") await pieces.queue(person, { id: job.id, slug, title: finalTitle, notes, project: project?.id, who: job.who || undefined, body: whole.slice(0, 1_000_000), engine: engineFor(person.id, job), personal: job.personal, dated: job.dated });
  }
  const itemId = job.keepLocal ? `vault:${job.id}` : slug;
  if ((bringBack || remindWhen) && !care && !archive) await addReminder(person.dir, { id: itemId, title: finalTitle, summary: filing.summary, local: job.keepLocal, saved: today(), due: bringBack, when: remindWhen || undefined });
  if (filing.proposed_shelf && filing.confidence < 0.5) await noteProposal(catalog, filing.proposed_shelf, itemId, job.notes.slice(0, 120));
  const thumb = rel.find((f) => VISUAL.test(f));
  // An action: the librarian says so, or the words do ("I need to email…", "follow up with…", "call…").
  const actionWords = /\b(need to|have to|got to|must|should (?:email|call|text|send|ask|book|buy|follow)|remind me to|follow up|to-?do|action item|email|call|text|send|book|schedule)\b/i.test(notes);
  const saidWhen = saidDate || /\b(remind me|bring (this|it) back|come back|when we)\b/i.test(notes); // only what the person said counts, not the librarian's guess
  if ((filing.action || actionWords) && !saidWhen && !care && !updating && !archive)
    await cues.add(person.dir, { kind: "when", item: itemId, title: finalTitle, snippet: filing.summary, thumb, question: "This sounds like something to do. When should it come back?",
      options: [{ id: "tomorrow", label: "Tomorrow" }, { id: "week", label: "Next week" }, { id: "month", label: "In a month" }, { id: "never", label: "No reminder" }] });
  // Meetings arrive by the hundred: one question per new project the librarian made, not one per meeting,
  // and meetings it couldn't place wait for organize.ts to group them into project questions.
  const meeting = !!job.source?.startsWith("meeting:");
  // A later meeting for a project made moments ago joins that project's open question.
  if (meeting && project && (isNew || cues.hasGroup(person.dir, `new:${project.id}`)) && !job.keepLocal && !care) {
    const others = projects.projectsFor(person.dir, catalog).filter((x) => x.id !== project.id).slice(0, 2);
    await cues.group(person.dir, `new:${project.id}`, itemId, (n) => ({ title: project.name, snippet: `${filing.summary}`.slice(0, 200),
      question: `Recall made a new project, "${project.name}", from ${n} meeting${n === 1 ? "" : "s"}. Keep it?`,
      options: [{ id: "keep", label: `Keep "${project.name}"` }, ...others.map((o) => ({ id: `to:${o.id}`, label: `Move to ${o.name}` })), { id: "none", label: "Not a project" }] }));
  } else if (meeting && !project && !earlier && !job.keepLocal && !care) {
    await organize.note(person.dir, { id: itemId, title: finalTitle, summary: filing.summary, tags: filing.tags, meeting: true });
  }
  if (!meeting && project && isNew && !spokenProject && !job.keepLocal && !care && !updating) {
    const others = projects.projectsFor(person.dir, catalog).filter((x) => x.id !== project.id).slice(0, 3);
    await cues.add(person.dir, { kind: "project", item: itemId, title: finalTitle, snippet: filing.summary, thumb, project: project.id, question: `The librarian started a new project for this: "${project.name}". Keep it?`,
      options: [{ id: "keep", label: `Keep "${project.name}"` }, ...others.map((o) => ({ id: `to:${o.id}`, label: `Move to ${o.name}` })), { id: "none", label: "No project" }] });
  }
  if (!meeting && !job.keepLocal && !care && !chosen && !updating) {
    if (inNotes.length > 1)
      await cues.add(person.dir, { kind: "project", item: itemId, title: finalTitle, snippet: filing.summary, thumb, question: `You named ${inNotes.map((x) => x.name).join(" and ")}. Which one is this for?`,
        options: [{ id: "keep", label: inNotes[0].name }, ...inNotes.slice(1, 4).map((o) => ({ id: `to:${o.id}`, label: o.name }))] });
    // Nowhere to put it yet: it joins the pool, where buckets form from what keeps coming up (organize.ts).
    else if (!project && !dup) await organize.note(person.dir, { id: itemId, title: finalTitle, summary: filing.summary, tags: filing.tags, hint: heldNew ?? (free && !projects.generic(free) ? free : undefined) });

  }
  // "Right place?": Recall placed it in a project it already knew, nobody named one. Asked every time at first, then
  // less as that project earns trust; every guess is remembered so a move in Find teaches as well.
  const ownGuess = project && !chosen && !spokenProject && !isNew && !job.keepLocal && !care && (!updating || earlier) ? project : undefined;
  if (ownGuess && guess) {
    const sure = filing.project_confidence ?? 0.5;
    await teach.guessed(person.dir, itemId, ownGuess.id, sure);
    if (teach.shouldAsk(person.dir, ownGuess.id, sure)) {
      const others = projects.projectsFor(person.dir, catalog).filter((x) => x.id !== ownGuess.id).slice(0, 3);
      await cues.add(person.dir, { kind: "check", item: itemId, title: finalTitle, snippet: filing.summary, thumb, project: ownGuess.id,
        question: `Recall put this in ${projects.fullName(catalog, ownGuess)}. Right place?`,
        options: [{ id: "right", label: "Right" }, ...others.map((o) => ({ id: `to:${o.id}`, label: o.name })), { id: "none", label: "No project" }] });
    }
  }
  if (dup && !care && !updating) await cues.add(person.dir, dupes.duplicateCue(dup, { title: finalTitle, snippet: filing.summary, thumb, kind: job.files.some((f) => /\/web-\d+\./.test(f)) ? "image" : kind }));
  filedAs.set(`${person.id}:${job.id}`, itemId);
  // A picked Drive file: remember which page holds it, so an edit in Drive updates that page (connectors.ts).
  if (job.source?.startsWith("drive:") && !job.keepLocal) connectors.driveFiled(person.id, job.source.slice(6), itemId, project?.id);
  if (job.source?.startsWith("apple-notes:") && !job.keepLocal) livingSet(person, job.source, itemId, project?.id);
  // A meeting: tagged so the connector can list it, and the person's Grok routine (if they set one) starts on it (mcp.ts).
  if (meeting && !job.keepLocal && !care) {
    gb.addTag(gb.scopeFor(person.source), itemId, "meeting").catch(() => {});
    // Only a recent meeting starts it: a first sync brings the whole history, and old meetings shouldn't each wake the bot.
    const held = /\((\d{4}-\d{2}-\d{2})\)\.?\s*$/.exec(job.notes ?? "")?.[1];
    const recent = !same.past(held);
    // A company meeting goes to every teammate who was in it, and each one's Grok pings them their own action items (followup.ts).
    const shared = !!lastMeeting && ["meeting", "hand", "said", "text", "about", "rule"].includes(String(lastMeeting.toCompany));
    if (shared && !job.keepLocal) await shareMeeting(person, itemId, finalTitle, lastMeeting!, project?.name, held, recent && !earlier, job.notes).catch((e) => console.error(`[followup] ${person.id}: ${String(e).slice(0, 200)}`));
    else if (recent && !earlier) mcp.startRoutine(person.id, { event: "new_meeting", id: itemId, title: finalTitle, summary: filing.summary, project: project?.name, saved_by: job.who, read_with: "read_item" }).catch(() => {});
  }
  indexCache.delete(person.id); projects.invalidate(person.dir); boards.invalidate();
  if (project) projects.projectView(person.dir, catalog, project.id).catch(() => {}); // topics update the moment it's filed
  console.log(`[filed] ${person.id}: ${itemId} (${shelf.id}${project ? `; project ${project.id}` : ""}; ${filing.tags.join(", ")})`);
}

/** A company meeting: a private copy in each teammate's library who was in it, and a Grok ping to each person with
 *  their own action items (followup.ts). Old meetings from a first sync are copied but nobody is pinged. */
async function shareMeeting(person: Person, slug: string, title: string, m: { lab: labels.Labels; md: string }, project: string | undefined, date: string | undefined, ping: boolean, notes: string) {
  const team = boards.team(); const { people, items } = followup.plan(m.lab, person.id, team);
  const everyone = await libraries();
  for (const pid of people) {
    const mine = items.get(pid) ?? []; let had = false;
    if (pid !== person.id) {
      const p = everyone.find((x) => x.id === pid)?.person; if (!p) continue;
      // They already have this call (their own notetaker, or another teammate's recording): no second page and no second
      // ping. A copy Recall gave them earlier is swapped for a fuller one; their own recording is never touched.
      const hit = sameCall(p.dir, notes, m.md); had = !!hit;
      const swap = hit?.match === "fuller" && String(company.read(hit.old).why) === "copy" ? hit : null;
      if (swap || (!hit && !existsSync(join(p.dir, `${slug}.md`)))) {
        const scope = gb.scopeFor(p.source), at = swap?.id ?? slug, copy = followup.copyFor(m.md, person.name, mine);
        await gb.putPage(scope, at, swap ? same.keepChoices(swap.old, copy) : copy);
        await gb.addTag(scope, at, "meeting").catch(() => {});
        indexCache.delete(p.id); projects.invalidate(p.dir);
        console.log(`[followup] ${person.id} → ${pid}: ${slug}`);
      }
    }
    if (ping && !had) mcp.startRoutine(pid, followup.event({ id: slug, title, date, recordedBy: person.name, mine, nextStep: m.lab.nextStep, project })).catch(() => {});
  }
}

// Where each save ended up, so a tap on a "being filed" tile can follow it to the filed item.
const filedAs = new Map<string, string>();

let working = false;
// Filing runs in lanes, one per model: Claude, and each person's own computer. A computer that is asleep (its
// saves wait) or slow (a big import) never holds up anyone else's saves.
const busyLanes = new Set<string>();
async function drain() {
  const { listPeople } = await import("./identity.ts");
  const people = await listPeople();
  const lanes = new Map<string, { job: Job; path: string; f: string; dir: string; person: Person }[]>();
  for (const email of Object.keys(people.people)) {
    const person = await whoIs("127.0.0.1", email); if (!person) continue;
    const dir = inboxDir(person);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
      const path = join(dir, f);
      let job: Job;
      try { job = JSON.parse(await Bun.file(path).text()); }
      catch { const stuck = join(dir, "..", "inbox-failed"); mkdirSync(stuck, { recursive: true }); try { renameSync(path, join(stuck, f + ".unreadable")); } catch {} console.error(`[filing] unreadable job ${f} moved aside`); continue; }
      const lane = laneOf(engineFor(person.id, job));
      if (busyLanes.has(lane)) continue;
      (lanes.get(lane) ?? lanes.set(lane, []).get(lane)!).push({ job, path, f, dir, person });
    }
  }
  for (const [lane, list] of lanes) { busyLanes.add(lane); working = true; runLane(list).then((all) => { busyLanes.delete(lane); working = busyLanes.size > 0; if (all) kick(); /* saves that came in meanwhile */ }, () => { busyLanes.delete(lane); working = busyLanes.size > 0; }); }
}
async function runLane(list: { job: Job; path: string; f: string; dir: string; person: Person }[]): Promise<boolean> {
  for (const { job, path, f, dir, person } of list) {
    if (!existsSync(path)) continue;
    const engine = engineFor(person.id, job);
    try { const t0 = Date.now(); await usage.withPerson(person.id, () => usage.withStep("file", () => withEngine(engine, () => process(job, person)))); unlinkSync(path); console.log(`[model] ${person.id}: ${job.id} read by ${engine.kind === "claude" ? "Claude" : "their own computer"} (${job.device ?? job.source ?? "?"}, ${Math.round((Date.now() - t0) / 1000)}s)`); }
    catch (e) {
      // A service that is down or busy (a computer asleep, GBrain busy) is not the item's fault: try again later without
      // counting it, and stop this lane for now (the rest of its saves would wait on the same thing).
      if (/ECONNREFUSED|fetch failed|Unable to connect|pglite_busy|timed? ?out|aborted|spending stop|credit balance is too low/i.test(String(e))) { console.error(`[filing waiting] ${job.id}: ${String(e).slice(0, 160)}`); return false; }
      job.attempts = (job.attempts ?? 0) + 1; console.error(`[filing failed] ${job.id} (attempt ${job.attempts}): ${String(e).slice(0, 200)}`);
      if (job.attempts >= 3) { const stuck = join(dir, "..", "inbox-failed"); mkdirSync(stuck, { recursive: true }); await Bun.write(join(stuck, f), JSON.stringify(job)); unlinkSync(path); }
      else await Bun.write(path, JSON.stringify(job));
    }
  }
  return true;
}
// Meeting recorders (Granola, Otter): each connected person's new meetings, every half hour (meetings.ts).
// A meeting files itself (Max, 3 Dec 2026): the person connected their recorder to have it in Recall, and their Grok
// routine should start on it within minutes, so it doesn't wait in New for a Keep. It goes to the library, not the
// vault, so their own agents can read it. RECALL_MEETINGS_ASK=1 puts meetings back in New, for a yes, like Drive.
const MEETINGS_ASK = /^(1|true|yes|on)$/i.test(Bun.env.RECALL_MEETINGS_ASK ?? "");
const meetingSaver = (p: Person) => (_who: unknown, input: { notes: string; files: string[]; source: string }) =>
  MEETINGS_ASK ? intake.offer(p, input) : queueSave(p, { notes: input.notes, files: input.files, source: input.source, keepLocal: false, remind: false });
async function syncMeetings() {
  const people = await listPeople();
  for (const email of Object.keys(people.people)) {
    const p = await whoIs("127.0.0.1", email); if (!p) continue;
    for (const v of Object.keys(meetings.VENDORS) as meetings.Vendor[]) {
      if (!meetings.connected(v, p.id)) continue;
      const n = await meetings.syncPerson(v, p, meetingSaver(p));
      if (n) console.log(`[meetings] ${p.id}: ${n} ${v} meeting${n === 1 ? "" : "s"} saved`);
    }
  }
}
// Living files: every person's picked Drive files are checked each 20 minutes; an edited one replaces its page (connectors.ts).
async function refreshDrive() {
  const people = await listPeople();
  for (const email of Object.keys(people.people)) {
    const p = await whoIs("127.0.0.1", email); if (!p || !connectors.living(p.id).on) continue;
    await connectors.driveRefresh(p, (who, input) => queueSave(who, { ...input, keepLocal: false, remind: false })).catch((e) => console.error(`[drive] ${p.id} refresh: ${String(e).slice(0, 200)}`));
  }
}
setInterval(() => refreshDrive().catch(() => {}), Number(Bun.env.DRIVE_REFRESH_MS ?? 20 * 60_000));
// Meetings waiting for a project: grouped into Clarify questions once filing has caught up (organize.ts).
// A model that refuses (no credit left, key revoked, provider down) is not asked again every 5 minutes: each
// person's deep passes wait an hour after a failure (28 Dec 2026: 4,822 refusals in three days filled the log).
const deepPause = new Map<string, number>();
const deepFailed = (id: string, step: string) => (e: any) => { deepPause.set(id, Date.now() + 60 * 60_000); console.error(`[${step}] ${id}: ${String(e).slice(0, 200)} (next try in an hour)`); };
async function organizeAll() {
  const people = await listPeople();
  for (const email of Object.keys(people.people)) {
    const p = await whoIs("127.0.0.1", email); if (!p) continue;
    const paused = () => (deepPause.get(p.id) ?? 0) > Date.now();
    // The first time: what was filed before buckets formed by themselves joins the pool.
    const pages = projects.scanPages(p.dir).filter((it) => projects.isSavedItem(it.id));
    await organize.backfill(p.dir, pages.filter((it) => !it.project)).catch((e) => console.error(`[organize] backfill ${p.id}: ${String(e).slice(0, 200)}`));
    await organize.prune(p.dir, new Set(pages.map((it) => it.id))).catch(() => {});
    await cues.wholeItems(p.dir, projects.pieceMap(p.dir)).catch(() => {}); // cards about pieces now ask about the whole item
    { const where = new Map(projects.scanPages(p.dir).map((x) => [x.id, x.project])); await cues.settleMoves(p.dir, (id) => where.get(id)).catch(() => {}); } // already there: nothing to ask
    // Written down once, so the note's own page says where it lives (and "No project" on it sticks).
    for (const it of pages.filter((x) => x.inherited && x.project)) await setItemProject(p, it.id, it.project!, false).catch(() => {});
    await organize.drop(p.dir, pages.filter((it) => it.project).map((it) => it.id)).catch(() => {}); // placed (or placed through its pieces): stops waiting
    { const all = projects.projectsOf(await loadCatalog());
      await cues.pruneOptions(p.dir, new Set(all.map((x) => x.id))).catch(() => {});
      // A project that has its place (in an area, or an area itself) has answered its own "Keep it?".
      for (const x of all.filter((q) => q.parent || q.area)) await cues.settleProject(p.dir, x.id, x.name).catch(() => {}); }
    await askAreas(p).catch((e) => console.error(`[areas] ${p.id}: ${String(e).slice(0, 200)}`));
    // Each loose note on its own first (zero gaps): placed where it clearly fits, with a "Right place?" to confirm.
    { const cat = await loadCatalog(); const loose = projects.scanPages(p.dir).filter((it) => projects.isSavedItem(it.id) && !it.project && !it.unplaced && !organize.isAside(p.dir, it.id)); // taken out by hand: not put back
      const placed = loose.length && !paused() ? await usage.withPerson(p.id, () => usage.withStep("place", () => withEngine(engineFor(p.id, { source: "meeting:" }), () => organize.place(p.dir, cat, loose)))).catch((e) => { deepFailed(p.id, "place")(e); return []; }) : [];
      const back = new Set<string>();
      for (const x of placed) { const it = loose.find((q) => q.id === x.id); const pr = projects.projectsOf(cat).find((q) => q.id === x.project); if (!it || !pr) continue;
        await setItemProject(p, it.id, pr.id, false).catch(() => {}); back.add(it.id); await organize.drop(p.dir, [it.id]);
        await teach.guessed(p.dir, it.id, pr.id, x.sure).catch(() => {});
        await cues.add(p.dir, { kind: "check", item: it.id, title: it.title, snippet: it.summary, thumb: it.thumb, project: pr.id, question: `Recall put this in ${projects.fullName(cat, pr)}. Right place?`, options: [{ id: "right", label: "Right" }, { id: "none", label: "No project" }] }); }
      // What fits nowhere waits in the pool for a trend, with a fresh set of looks.
      for (const it of loose.filter((q) => !back.has(q.id))) await organize.note(p.dir, { id: it.id, title: it.title, summary: it.summary, tags: it.tags });
      if (placed.length) console.log(`[place] ${p.id}: ${placed.length} loose notes placed (${loose.length - placed.length} still loose)`); }
    if (organize.waiting(p.dir) < 3 || paused()) continue;
    const catalog = await loadCatalog();
    await usage.withPerson(p.id, () => usage.withStep("group", () => withEngine(engineFor(p.id, { source: "meeting:" }), () => organize.organize(p.dir, catalog)))).catch(deepFailed(p.id, "organize"));
  }
}
// Zero gaps (Max, 16 Dec 2026): a project that sits in no area of life gets one question, "Which area?", for the
// owner who set the areas. "Leave it" is remembered, so it isn't asked again.
const areaKept = (dir: string) => join(dir, "area-kept.json");
async function askAreas(p: Person) {
  if (!(await isOwner(p).catch(() => false))) return;
  const cat = await loadCatalog(); const all = projects.projectsOf(cat); const areas = all.filter((x) => x.area);
  if (!areas.length) return;
  const kept = new Set(store.read<string[]>(areaKept(p.dir), []));
  const waiting = new Set((await cues.list(p.dir)).filter((c) => c.item.startsWith("area:")).map((c) => c.item));
  const pages = projects.scanPages(p.dir);
  for (const x of all) {
    if (x.area || x.parent || x.team || kept.has(x.id) || waiting.has(`area:${x.id}`)) continue;
    const its = pages.filter((it) => it.project === x.id); if (!its.length) continue;
    await cues.add(p.dir, { kind: "project", item: `area:${x.id}`, items: its.slice(0, 12).map((it) => it.id), title: x.name, snippet: `${its.length} ${its.length === 1 ? "save" : "saves"}: ${its.slice(0, 3).map((it) => it.title).join(", ")}`,
      thumb: its.find((it) => it.thumb)?.thumb, project: x.id, question: `Which area of your life does "${x.name}" belong to?`,
      options: [...areas.map((a) => ({ id: `in:${a.id}`, label: a.name })), { id: "own", label: "Its own area" }, { id: "keep", label: "Leave it" }] });
  }
}
setInterval(() => organizeAll().catch(() => {}), 5 * 60_000);
// The spending stop tells the owner on their phone, once a day per kind (cap reached, or a day far above usual).
usage.onAlert(async (a) => { for (const p of await allPeople()) if (await isOwner(p).catch(() => false)) await remind.push(p.dir, { title: a.kind === "unusual" ? "Recall is spending more than usual" : "Recall's spending stop", body: a.message, url: "/connectors", tag: `spend-${a.kind}` }).catch(() => 0); });
// Kinds of thought for notes saved before they existed (thoughts.ts): a few dozen every 5 minutes, per person.
const thoughtsTried = (dir: string) => join(dir, "thoughts-tried.json");
async function thoughtsTick() {
  for (const p of await allPeople()) {
    const tried = new Set(store.read<string[]>(thoughtsTried(p.dir), []));
    const todo = projects.scanPages(p.dir).filter((it) => projects.isSavedItem(it.id) && !it.thought && !tried.has(it.id) && !["image", "video", "link"].includes(it.kind)).slice(0, 40);
    if (!todo.length) continue;
    const scope = gb.scopeFor(p.source);
    const notes = todo.map((it) => { let text = ""; try { text = readFileSync(join(p.dir, `${it.id}.md`), "utf8").replace(/^---[\s\S]*?\n---\n?/, "");
      // The words themselves: past an imported file's own header, straight to its transcript when it has one.
      text = text.replace(/(^|\n)---\n(?:[a-z_]+:[^\n]*\n)+---\n*/gi, "$1"); const tr = text.split(/^## Transcript\s*$/m)[1]; if (tr) text = tr;
      text = text.replace(/^(#+ .*|> .*|Saved by .*|Date: .*|## \w+.*)$/gm, "").replace(/\[[\d:]+\]\s*([A-Z]:\s*)?/g, "").replace(/\n{2,}/g, "\n").trim(); } catch {} return { id: it.id, title: it.title, text: text || it.summary }; });
    const kinds = await usage.withPerson(p.id, () => usage.withStep("kinds", () => withEngine({ kind: "claude" }, () => thoughts.classify(notes, store.read<{ title: string; kind: string }[]>(join(p.dir, "thought-taught.json"), []))))).catch((e) => { console.error(`[thoughts] ${p.id}: ${String(e).slice(0, 160)}`); return null; });
    if (!kinds) continue;
    for (const [id, k] of Object.entries(kinds.kinds)) {
      const page = await gb.getPage(scope, id).catch(() => null); const content: string = page?.content ?? page?.markdown ?? ""; if (!content.startsWith("---")) continue;
      await gb.putPage(scope, id, content.replace(/^(---\n[\s\S]*?)\n---/, `$1\nthought: ${k}\n---`)).catch(() => {});
    }
    await store.update<string[]>(thoughtsTried(p.dir), [], (l) => [...new Set([...l, ...kinds.answered])]);
    projects.invalidate(p.dir);
    console.log(`[thoughts] ${p.id}: ${Object.keys(kinds.kinds).length} of ${todo.length} notes got a kind (${kinds.answered.length} answered)`);
  }
}
setInterval(() => thoughtsTick().catch((e) => console.error(`[thoughts] ${String(e).slice(0, 160)}`)), 2 * 60_000);
// Remind: the moments worth living come back to the person's phone (remind.ts). Checked every 5 minutes.
async function sparksFrom(person: Person, slug: string, title: string, text: string) {
  const date = text.match(/^Date: (\d{4}-\d{2}-\d{2})/m)?.[1] ?? today();
  // Two reads of the same note: lines worth living (find), and things to make real (findActions). The inspiring
  // lines only for people who turned Remind on; the things to make real always for the owner.
  const owner = await isOwner(person).catch(() => false);
  const [lines, acts] = await Promise.all([
    remind.on(person.dir) ? usage.withPerson(person.id, () => usage.withStep("remind", () => withEngine({ kind: "claude" }, () => remind.find(text, title, chat, pieces.locate)))).catch(() => []) : [],
    owner ? usage.withPerson(person.id, () => usage.withStep("actions", () => withEngine({ kind: "claude" }, () => remind.findActions(text, title, chat, pieces.locate)))).catch((e) => { console.error(`[remind] actions ${person.id}: ${String(e).slice(0, 200)}`); return []; }) : [],
  ]);
  console.log(`[remind] ${person.id}: read ${slug}: ${lines.length} to live, ${acts.length} to make real`);
  for (const s of [...acts, ...lines]) {
    const made = await remind.add(person.dir, { ...s, from: { slug, title, date } }); if (!made) continue;
    console.log(`[remind] ${person.id}: new ${made.kind} "${made.title}" from ${slug}`);
    // Anything meant to be made real goes to an agent the moment it lands (agents.ts), with how they said to do it.
    if (owner && ["do", "learn", "idea"].includes(made.kind))
      agents.create(person.dir, { directive: remind.directiveFor(made), title: made.title, from: { kind: "spark", id: made.id, title: made.title }, auto: true }).then((r) => r && kickAgents()).catch(() => {});
  }
}
setInterval(async () => {
  for (const email of Object.keys((await listPeople()).people)) {
    const p = await whoIs("127.0.0.1", email).catch(() => null);
    if (p) await remind.tick(p.dir, PUBLIC_URL).catch((e) => console.error(`[remind] tick ${p.id}: ${String(e).slice(0, 200)}`));
  }
}, 5 * 60_000);
// Agents (agents.ts): one run at a time; a run cut short by a restart carries on.
const allPeople = async () => { const out: Person[] = []; for (const email of Object.keys((await listPeople()).people)) { const p = await whoIs("127.0.0.1", email).catch(() => null); if (p && !out.some((o) => o.dir === p.dir)) out.push(p); } return out; };
const kickAgents = () => { setTimeout(() => agents.drain(allPeople).catch((e) => console.error(`[agents] ${String(e).slice(0, 200)}`)), 200); };
agents.recover(allPeople).then(kickAgents).catch(() => {});
setInterval(kickAgents, 30_000);
// Sparks (sparks.ts): the slow pass over everything saved before Remind existed, a few pages every half hour.
setInterval(async () => { for (const p of await allPeople()) if (await isOwner(p)) await sparks.tick(p, (text, title) => usage.withPerson(p.id, () => usage.withStep("sparks", () => withEngine({ kind: "claude" }, () => remind.find(text, title, chat, pieces.locate))))).catch((e) => console.error(`[sparks] ${p.id}: ${String(e).slice(0, 200)}`)); }, 30 * 60_000);
// Create (create.ts): what a project's Create tab queued is made here, one job at a time.
const kickCreate = () => { setTimeout(() => create.drain(allPeople).catch((e) => console.error(`[create] ${String(e).slice(0, 200)}`)), 200); };
create.recover(allPeople).then(kickCreate).catch(() => {});
setInterval(kickCreate, 60_000);
// (Remind now reads whole meetings for things to make real and starts the agent from the card, so a meeting's
// action and idea pieces no longer start a second agent here.)
setInterval(() => syncMeetings().catch((e) => console.error(`[meetings] sync: ${String(e).slice(0, 200)}`)), 30 * 60_000);
setTimeout(() => syncMeetings().catch(() => {}), 60_000); // after a restart, carry on with any sync it cut short
let kickTimer: ReturnType<typeof setTimeout> | null = null;
function kick() { if (kickTimer) clearTimeout(kickTimer); kickTimer = setTimeout(() => drain().catch(() => {}), 300); }
setInterval(() => drain().catch(() => {}), 60_000);
pieces.start({
  busy: () => working,
  people: async () => { const out: Person[] = []; for (const email of Object.keys((await listPeople()).people)) { const p = await whoIs("127.0.0.1", email); if (p && !out.some((o) => o.dir === p.dir)) out.push(p); } return out; },
  onDone: (p) => { indexCache.delete(p.id); projects.invalidate(p.dir); boards.invalidate(); },
});
// Parked jobs get another go every hour, so a fix (or a service coming back) files them without anyone asking.
setInterval(async () => {
  const { listPeople } = await import("./identity.ts");
  for (const email of Object.keys((await listPeople()).people)) {
    const person = await whoIs("127.0.0.1", email).catch(() => null); if (!person) continue;
    const stuck = join(person.dir, "inbox-failed"); if (!existsSync(stuck)) continue;
    for (const f of readdirSync(stuck).filter((n) => n.endsWith(".json"))) {
      try { const job = JSON.parse(readFileSync(join(stuck, f), "utf8")); delete job.attempts; await Bun.write(join(inboxDir(person), f), JSON.stringify(job)); unlinkSync(join(stuck, f)); } catch {}
    }
  }
  kick();
}, 60 * 60_000);
function freeBytes(): number { try { const s = statfsSync(ROOT); return s.bavail * s.bsize; } catch { return Infinity; } }
setTimeout(() => drain().catch(() => {}), 2_000);

// ── Find / browse ───────────────────────────────────────────────────────────
async function browse(person: Person, shelfId?: string) {
  const catalog = await loadCatalog();
  const scope = gb.scopeFor(person.source);
  const vault = vaultFor(person.dir);
  const vc = vault.counts();
  if (!shelfId) {
    const shelves = [];
    for (const s of catalog.shelves) {
      const pages = await gb.listPages(scope, { slug_prefix: `${s.id}/`, limit: 100 }).catch(() => []);
      shelves.push({ ...s, count: pages.length + (vc[s.id] ?? 0) });
    }
    // Items still in the inbox show up right away as "filing…" tiles, so a save is visible the moment it lands.
    const pendingJobs: Job[] = [];
    for (const n of readdirSync(inboxDir(person)).filter((n) => n.endsWith(".json")).sort().reverse()) {
      try { pendingJobs.push(JSON.parse(readFileSync(join(inboxDir(person), n), "utf8"))); } catch {}
    }
    // Saves the librarian couldn't file yet stay visible (they're retried every hour), so nothing silently disappears.
    const stuckDir = join(person.dir, "inbox-failed");
    const stuckJobs: Job[] = existsSync(stuckDir) ? readdirSync(stuckDir).filter((n) => n.endsWith(".json")).sort().reverse().flatMap((n) => { try { return [JSON.parse(readFileSync(join(stuckDir, n), "utf8"))]; } catch { return []; } }) : [];
    const pending = pendingJobs.length;
    const filing = [...pendingJobs.map((j) => ({ j, snippet: "Being filed by the librarian…" })), ...stuckJobs.map((j) => ({ j, snippet: "Saved, but not filed yet. It's tried again every hour." }))]
      .map(({ j, snippet }) => ({ id: `pending:${j.id}`, title: j.notes.slice(0, 80) || (j.url ? j.url : "New item"), snippet, thumb: j.files.map((f) => f.replace(ROOT + "/", "")).find((f) => VISUAL.test(f)), pending: true, local: false }));
    return { shelves, proposed: catalog.proposed.filter((p) => p.items.length >= 3), due: await dueReminders(person.dir, recent.get(person.id) ?? []), pending, filing, person: person.name };
  }
  const pages = await gb.listPages(scope, { slug_prefix: `${shelfId}/`, limit: 100 }).catch(() => []);
  const items = [
    ...pages.map((p: any) => ({ id: p.slug, title: p.title ?? p.slug, summary: p.summary ?? "", local: false, updated: p.updated_at ?? p.updated ?? "" })),
    ...vault.list(shelfId).map((v) => ({ id: `vault:${v.id}`, title: v.title, summary: v.summary, local: true, updated: v.created })),
  ].sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  return { shelf: catalog.shelves.find((s) => s.id === shelfId), items };
}

const FILLER = new Set(["a","an","the","that","this","those","these","my","our","your","his","her","its","of","to","for","in","on","at","about","with","from","and","or","is","was","it","i","we","you","me","us","what","which","where","when","why","how","had","have","has","did","do","thing","things","stuff","something","note","notes","voice","memo","photo","photos","picture","pic","pics","image","screenshot","video","link","call","chat","conversation","recording","saved","save","find","show","get","pull","up","again","one","ones","took","sent","shared","around","like","kind","sort"]);

async function find(person: Person, q: string) {
  const r = recent.get(person.id) ?? []; r.push(q); if (r.length > 20) r.shift(); recent.set(person.id, r);
  const scope = gb.scopeFor(person.source);
  const words = q.toLowerCase().replace(/[’']s\b/g, "").replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !FILLER.has(w));
  const stripped = words.join(" ") || q;
  const [sem, kw, tagHits] = await Promise.all([
    gb.search(scope, q, 12).catch(() => []),
    gb.keyword(scope, stripped, 8).catch(() => []),
    Promise.all(words.slice(0, 6).map((w) => gb.listPages(scope, { tag: w, limit: 10 }).catch(() => []))),
  ]);
  const tagCount = new Map<string, { n: number; rare: number; page: any }>();
  tagHits.forEach((rows) => { const rare = (rows as any[]).length <= 3 ? 1 : 0; for (const p of rows as any[]) { const e = tagCount.get(p.slug) ?? { n: 0, rare: 0, page: p }; e.n++; e.rare += rare; tagCount.set(p.slug, e); } });
  const byTag = [...tagCount.entries()].sort((a, b) => (b[1].rare * 2 + b[1].n) - (a[1].rare * 2 + a[1].n)).map(([slug, e]) => ({ slug, title: e.page.title ?? slug, type: e.page.type, chunk_text: e.page.summary ?? "", score: e.rare * 2 + e.n } as gb.Hit));
  // A piece of a long item answers for its whole item: the result is the item, with the passage that matched (Max, 16 Dec).
  const pages = new Map(projects.scanPages(person.dir).map((it) => [it.id, it])); const pm = projects.pieceMap(person.dir);
  const whole = (h: gb.Hit): gb.Hit => { const of = pm.get(h.slug); const src = of ? pages.get(of) : undefined; return src ? { ...h, slug: src.id, title: src.title } : of ? { ...h, slug: of } : h; };
  const seen = new Set<string>(); const lib: gb.Hit[] = [];
  for (const h0 of [...byTag.filter((h) => (h.score ?? 0) >= 2), ...sem, ...byTag, ...kw]) { const h = whole(h0); if (!seen.has(h.slug)) { seen.add(h.slug); lib.push(h); } }
  const local = vaultFor(person.dir).search(stripped, 6);
  const v = (x: any) => ({ id: `vault:${x.id}`, title: x.title, snippet: x.summary || x.notes.slice(0, 200), local: true, score: 1, thumb: x.files.find((f: string) => VISUAL.test(f)) });
  const top = lib.slice(0, 10);
  const peeks = await Promise.all(top.map((h) => peek(person, h.slug)));
  return { results: [
    ...local.strict.map(v),
    ...top.map((h, i) => ({ id: h.slug, title: h.title ?? h.slug, snippet: peeks[i].summary || (h.chunk_text ?? "").replace(/\[truncated \d+ chars[^\]]*\]/g, "").replace(/^[#>*\s]+/, "").replace(/\s+/g, " ").slice(0, 200), local: false, score: h.score ?? 0, thumb: peeks[i].thumb, saved: peeks[i].saved, by: peeks[i].by })),
    ...lib.slice(10).map((h) => ({ id: h.slug, title: h.title ?? h.slug, snippet: (h.chunk_text ?? "").replace(/\s+/g, " ").slice(0, 200), local: false, score: h.score ?? 0 })),
    ...local.loose.map(v),
  ] };
}

// GBrain rewrites frontmatter as YAML (lists on their own lines, long paths folded); parse it properly.
function fmList(fm: string, key: string): string[] {
  let v: unknown; try { v = (Bun.YAML.parse(fm) as any)?.[key]; } catch { return []; }
  return Array.isArray(v) ? v.map(String) : [];
}

/** First attached image (for thumbnails) and a few facts, from a page's frontmatter. */
async function peek(person: Person, slug: string): Promise<{ thumb?: string; summary?: string; saved?: string; by?: string }> {
  const p = await gb.getPage(gb.scopeFor(person.source), slug).catch(() => null); if (!p) return {};
  const content: string = p.content ?? p.markdown ?? "";
  const fm = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const files = fmList(fm, "files");
  const img = files.find((f) => VISUAL.test(f));
  const sum = content.replace(/^---[\s\S]*?\n---\n?/, "").match(/^> (.+)$/m)?.[1];
  return { thumb: img, summary: sum, saved: fm.match(/^saved: *'?([\d-]+)/m)?.[1], by: fm.match(/^saved_by: *"?([^"\n]+)/m)?.[1] };
}

/** A light index of everything in the person's library for instant, as-you-type matching on the page. */
const indexCache = new Map<string, { at: number; rows: any[] }>();
// Delete with undo, duplicates and the recent-saves feed (trash.ts, dupes.ts, recent.ts) clear these caches.
const findDeps = { root: ROOT, loadCatalog, invalidate: (p: { id: string }) => { indexCache.delete(p.id); boards.invalidate(); } };
async function indexFor(person: Person) {
  const c = indexCache.get(person.id); if (c && Date.now() - c.at < 60_000) return c.rows;
  const scope = gb.scopeFor(person.source);
  const pages = (await gb.listPages(scope, { limit: 100, sort: "created_desc" }).catch(() => [])) as any[];
  const own = pages.filter((p) => !/^(gdocs|docs|notes|tests)\//.test(String(p.slug)));
  const peeks = await Promise.all(own.slice(0, 60).map((p) => peek(person, p.slug)));
  const rows = [
    ...own.slice(0, 60).map((p, i) => ({ id: p.slug, title: p.title ?? p.slug, snippet: peeks[i].summary ?? "", thumb: peeks[i].thumb, saved: peeks[i].saved, by: peeks[i].by, local: false })),
    ...own.slice(60).map((p) => ({ id: p.slug, title: p.title ?? p.slug, snippet: "", local: false })),
    ...pages.filter((p) => /^(gdocs|docs)\//.test(String(p.slug))).map((p) => ({ id: p.slug, title: p.title ?? p.slug, snippet: "", local: false })),
    ...vaultFor(person.dir).list(undefined, 100).map((v) => ({ id: `vault:${v.id}`, title: v.title, snippet: v.summary || v.notes.slice(0, 120), local: true, thumb: v.files.find((f) => VISUAL.test(f)) })),
  ];
  indexCache.set(person.id, { at: Date.now(), rows });
  return rows;
}

/** A person's latest meetings (Granola, Otter), newest first: tagged ones, and older ones found by their "From …" line. */
async function recentMeetings(person: Person, limit: number) {
  const scope = gb.scopeFor(person.source);
  const [tagged, named] = await Promise.all([
    gb.listPages(scope, { tag: "meeting", limit: 50 }).catch(() => []),
    Promise.all(["From Granola", "From Otter"].map((w) => gb.keyword(scope, w, 25).catch(() => []))).then((x) => x.flat()),
  ]);
  const slugs = [...new Set([...(tagged as any[]), ...(named as any[])].map((p) => String(p.slug)))].filter((s) => !s.includes("/piece-"));
  const rows = await Promise.all(slugs.slice(0, 60).map(async (slug) => {
    const pg = await gb.getPage(scope, slug).catch(() => null); if (!pg) return null;
    const c: string = pg.content ?? pg.markdown ?? "";
    if (!/^From (Granola|Otter)\b/m.test(c) && !/^tags:[\s\S]*?\bmeeting\b/m.test(c)) return null;
    const fm = c.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    return { id: slug, title: fm.match(/^title: *(.*)$/m)?.[1]?.replace(/^(["'])(.*)\1$/, "$2") || pg.title || slug,
      date: c.match(/^Date: (\d{4}-\d{2}-\d{2})/m)?.[1] ?? fm.match(/^saved: *'?([\d-]+)/m)?.[1] ?? "",
      with: c.match(/^With: (.+?)\s*$/m)?.[1], summary: c.replace(/^---[\s\S]*?\n---\n?/, "").match(/^> (.+)$/m)?.[1] };
  }));
  return rows.filter(Boolean).sort((a: any, b: any) => String(b.date).localeCompare(String(a.date))).slice(0, limit);
}

async function item(person: Person, id: string): Promise<any> {
  if (id.startsWith("pending:")) {
    // A save still in the inbox: show what we already have (photo, note) until the librarian files it.
    const jobId = id.slice(8);
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{1,8}$/.test(jobId)) return null;
    const done = filedAs.get(`${person.id}:${jobId}`) ?? (vaultFor(person.dir).get(jobId) ? `vault:${jobId}` : undefined);
    if (done) return item(person, done);
    for (const [folder, failed] of [["inbox", false], ["inbox-failed", true], ["held", false]] as const) {
      const path = join(person.dir, folder, `${jobId}.json`);
      if (!existsSync(path)) continue;
      const job: Job = JSON.parse(readFileSync(path, "utf8"));
      const held = folder === "held"; // waiting for Private or Shareable in Clarify
      return { id, pending: !failed && !held, failed, title: job.heldTitle || job.title || job.notes.slice(0, 80) || job.url || "New item", shelf: "", tags: [], local: job.keepLocal, state: "idea",
        summary: failed ? `The librarian couldn't file this one. It's kept safe; ask ${OWNER_NAME} to look at it.` : held ? "Waiting for your answer in Clarify: Private or Shareable." : "Being filed by the librarian…",
        markdown: [job.notes ? `## Why I saved this\n\n${job.notes}` : "", job.preview ?? ""].filter(Boolean).join("\n\n"), files: job.files.map((f) => f.replace(ROOT + "/", "")), url: job.url || undefined };
    }
    return null;
  }
  if (id.startsWith("vault:")) {
    const v = vaultFor(person.dir).get(id.slice(6)); if (!v) return null;
    return { id, title: v.title, shelf: v.shelf, tags: v.tags, summary: v.summary, local: true, state: v.state ?? "idea", markdown: [v.notes ? `## Why I saved this\n\n${v.notes}` : "", v.body].filter(Boolean).join("\n\n"), files: v.files };
  }
  const p = await gb.getPage(gb.scopeFor(person.source), id).catch(() => null); if (!p) return null;
  const content: string = p.content ?? p.markdown ?? "";
  const fm = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  // Read the frontmatter as YAML ("title: >-" and 'Max''s' are YAML, not text); a line match only if it won't parse.
  let parsed: any = null; try { parsed = Bun.YAML.parse(fm); } catch {}
  const get = (k: string) => parsed && parsed[k] != null && typeof parsed[k] !== "object" ? String(parsed[k] instanceof Date ? (parsed[k] as Date).toISOString().slice(0, 10) : parsed[k]).trim()
    : fm.match(new RegExp(`^${k}: *(.*)$`, "m"))?.[1]?.replace(/^(["'])(.*)\1$/, "$2") ?? "";
  const files = fmList(fm, "files");
  const tags = fmList(fm, "tags");
  // A piece of a long item: say which item, and the passage, so the page can open the whole at that spot.
  const from = pieces.origin(fm);
  const fromTitle = from ? await gb.getPage(gb.scopeFor(person.source), from.of).then((s: any) => (() => { const f = (s?.content ?? "").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ""; try { const t = Bun.YAML.parse(f)?.title; if (t) return String(t); } catch {} return s?.title; })()).catch(() => undefined) : undefined;
  return { id, title: (get("title") || p.title || id).replace(/''/g, "'"), shelf: get("shelf") || id.split("/")[0], tags, summary: "", local: false, state: get("state") || "idea",
    from: from && fromTitle ? { id: from.of, title: fromTitle, quote: content.match(/## The passage\n\n([\s\S]*?)\n\n## From/)?.[1]?.trim() } : undefined,
    bring_back: describeReminder({ due: get("bring_back") || undefined, when: get("bring_back_when") || undefined }),
    markdown: content.replace(/^---[\s\S]*?\n---\n?/, ""), files, url: get("url"), project: get("project") || undefined,
    projectName: await (async () => { if (!get("project")) return undefined; const c = await loadCatalog(); const x = projects.projectsOf(c).find((q) => q.id === get("project")); return x ? projects.fullName(c, x) : undefined; })(),
    company: await companyOf(person, { ...company.read(content), title: get("title") || id, tags, notes: content.match(/## Why I saved this\n\n([\s\S]*?)(?:\n\n## |\n*$)/)?.[1]?.trim(), project: get("project") || undefined, text: content, shelf: get("shelf") || id.split("/")[0], kind: get("kind") }) };
}

// ── The Company Brain switch (company.ts) ─────────────────────────────────────
/** The switch as an item view shows it: only for people on the team board. */
async function companyOf(person: Person, it: { company?: boolean; why?: company.Why; title: string; tags?: string[]; notes?: string; project?: string; text?: string; shelf?: string; kind?: string; attendees?: string[] }) {
  if (!boards.canSee(person.id, boards.defaultId())) return undefined;
  const r = company.rules(), facts = boards.companyFacts(await loadCatalog());
  const on = company.isOn(it, r, () => company.judge({ person: person.id, kind: it.kind ?? "", title: it.title, tags: it.tags, notes: it.notes, text: it.text ?? "", project: it.project, shelf: it.shelf, attendees: it.attendees ?? labels.named(it.text ?? ""), saver: person.name }, r, facts));
  const why = typeof it.company === "boolean" ? (it.why === "rule" ? undefined : it.why) : on ? "meeting" : undefined;
  return { on, why };
}
/** Flip the switch on some of this person's own items. A save still waiting in Clarify keeps it for when it's filed. */
async function setCompany(person: Person, ids: string[], on: boolean) {
  if (!boards.canSee(person.id, boards.defaultId())) return json({ error: "Only people on the team board have a Company Brain." }, 403);
  const scope = gb.scopeFor(person.source); const done: string[] = []; let tips: company.Suggestion[] = [];
  for (const id of ids.slice(0, 200)) {
    if (id.startsWith("vault:")) continue; // private stays private
    if (id.startsWith("pending:")) {
      const jobId = id.slice(8); if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{1,8}$/.test(jobId)) continue;
      for (const folder of ["held", "inbox"]) { const path = join(person.dir, folder, `${jobId}.json`); if (!existsSync(path)) continue;
        const job: Job = JSON.parse(readFileSync(path, "utf8")); job.company = on; await Bun.write(path, JSON.stringify(job)); done.push(id); break; }
      continue;
    }
    const p = await gb.getPage(scope, id).catch(() => null); if (!p) continue;
    const content: string = p.content ?? p.markdown ?? "";
    const fm = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    const was = company.read(content); const tags = fmList(fm, "tags"); const title = fm.match(/^title: *(.*)$/m)?.[1]?.replace(/^(["'])(.*)\1$/, "$2") || id;
    const notes = content.match(/## Why I saved this\n\n([\s\S]*?)(?:\n\n## |\n*$)/)?.[1]?.trim() ?? "";
    if (typeof was.company === "boolean" && was.company === on) { done.push(id); continue; }
    await gb.putPage(scope, id, company.mark(content, on, "hand")); done.push(id);
    tips = await company.logFlip({ person: person.id, item: id, on, was: typeof was.company === "boolean" ? (was.why ?? "hand") : "default", title, meeting: company.isMeeting({ tags, notes }), notes });
  }
  projects.invalidate(person.dir); indexCache.delete(person.id); boards.invalidate();
  if (tips.length) await askOwner(tips[0]).catch((e) => console.error(`[company] ${String(e).slice(0, 200)}`));
  return json({ ok: true, done, on }, 200);
}
/** A pattern in the hand flips: one Clarify card for whoever runs the team board. */
async function askOwner(t: company.Suggestion) {
  const owner = boards.getBoard(boards.defaultId())?.owner; if (!owner) return;
  const lib = (await libraries()).find((l) => l.id === owner || l.person.id === owner); if (!lib) return;
  await cues.add(lib.person.dir, { kind: "company", item: t.key, title: "Company Brain", snippet: t.kind === "phrase" ? `Taught by hand ${t.n} times.` : `Taken out by hand ${t.n} times.`, question: t.question,
    options: [{ id: "yes", label: t.kind === "phrase" ? "Yes, send those" : "Yes, keep them out" }, { id: "no", label: "No" }] });
}

async function setState(person: Person, id: string, state: string) {
  if (!["idea", "doing", "done", "parked"].includes(state)) return json({ error: "bad state" });
  if (id.startsWith("vault:")) vaultFor(person.dir).setState(id.slice(6), state);
  else {
    const scope = gb.scopeFor(person.source);
    const p = await gb.getPage(scope, id); const content: string = p.content ?? p.markdown ?? "";
    const md = /^---[\s\S]*?state: /.test(content) ? content.replace(/^(---[\s\S]*?)state: [^\n]*/, `$1state: ${state}`) : content.replace(/^---\n/, `---\nstate: ${state}\n`);
    await gb.putPage(scope, id, md);
  }
  await setReminderState(person.dir, id, state);
  return json({ ok: true }, 200);
}

async function move(person: Person, id: string, to: string) {
  const catalog = await loadCatalog();
  const shelf = catalog.shelves.find((s) => s.id === to);
  if (!shelf) return json({ error: "no such shelf" });
  if (id.startsWith("vault:")) {
    const vault = vaultFor(person.dir); const v = vault.get(id.slice(6)); if (!v) return json({ error: "not found" }, 404);
    vault.move(v.id, to);
    await updateCatalog((c) => { c.corrections.push({ slug: id, from: v.shelf, to, at: new Date().toISOString() }); });
    return json({ ok: true, id }, 200);
  }
  const scope = gb.scopeFor(person.source);
  const p = await gb.getPage(scope, id); const content: string = p.content ?? p.markdown ?? "";
  const from = id.split("/")[0];
  const newSlug = `${to}/${id.split("/").slice(1).join("/")}`;
  const md = content.replace(/^(---[\s\S]*?)shelf: [^\n]*/, `$1shelf: ${to}`).replace(/^(---[\s\S]*?)type: [^\n]*/, `$1type: ${shelf.type}`);
  await gb.putPage(scope, newSlug, md);
  await gb.deletePage(scope, id).catch(() => {});
  await gb.addTag(scope, newSlug, `shelf:${to}`).catch(() => {});
  await updateCatalog((c) => { c.corrections.push({ slug: newSlug, from, to, at: new Date().toISOString() }); });
  await renameReminder(person.dir, id, newSlug);
  return json({ ok: true, id: newSlug }, 200);
}

/** One click on a cue card. */
/** What a Clarify card is about, as ids the item view and the trash understand (a held save is "pending:<job>"). */
const cueItems = (c: cues.Cue) => c.kind === "privacy" ? [`pending:${c.item}`] : c.items ?? [c.item];

async function resolveCue(person: Person, id: string, option: string) {
  // Delete: what the card is about never enters the library (it goes to Trash, with Undo), and the card goes.
  if (option === "delete") {
    const c = (await cues.list(person.dir)).find((x) => x.id === id); if (!c) return json({ error: "That question was already answered." }, 404);
    if (c.item.startsWith("area:")) return json({ error: "This card is about a whole project; open the project to delete what's in it." }, 409);
    const r = await trash.deleteItems(person, cueItems(c), findDeps);
    if (!r.deleted.length) return json({ error: r.refused[0]?.why ?? "Couldn't delete it. Try again in a moment." }, 409);
    await cues.take(person.dir, id); if (c.items) await organize.drop(person.dir, c.items);
    indexCache.delete(person.id); projects.invalidate(person.dir); boards.invalidate();
    return json({ ok: true, undo: r.undo, deleted: r.deleted }, 200);
  }
  const c = await cues.take(person.dir, id); if (!c) return json({ error: "That question was already answered." }, 404);
  if (c.kind === "privacy") {
    const path = join(cues.heldDir(person.dir), `${c.item}.json`);
    const job: Job = JSON.parse(await Bun.file(path).text());
    job.keepLocal = option === "private"; job.privacyDecided = true;
    await Bun.write(path, JSON.stringify(job)); cues.release(person.dir, c.item, inboxDir(person)); kick();
  } else if (c.kind === "when") {
    if (option === "never") await removeReminder(person.dir, c.item);
    else { const d = new Date(); d.setDate(d.getDate() + (option === "tomorrow" ? 1 : option === "week" ? 7 : 30));
      const due = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      await addReminder(person.dir, { id: c.item, title: c.title, summary: c.snippet, local: c.item.startsWith("vault:"), saved: today(), due }); }
  } else if (c.kind === "duplicate") {
    if (option === "one") { const g = dupes.groupOf(person.dir, ROOT, c.item); if (g?.extras.length) { const r = await trash.deleteItems(person, g.extras, findDeps); return json({ ok: true, undo: r.undo, deleted: r.deleted }, 200); } }
  } else if (c.kind === "share") {
    // Share with the company library, or keep it private: the same switch as on the item, flipped by the answer.
    if (option === "share" || option === "private") await setCompany(person, [c.item], option === "share");
  } else if (c.kind === "company") {
    await company.answer(c.item, option === "yes"); boards.invalidate();
  } else if (c.kind === "check") {
    // "Right place?": Right teaches that the guess was good; a move teaches where it really goes (setItemProject).
    if (option === "right") { const it = projects.scanPages(person.dir).find((x) => x.id === c.item); if (it) await teach.learn(person.dir, { item: it.id, title: it.title, summary: it.summary, tags: it.tags }, it.project ?? null); }
    else if (option.startsWith("to:")) await setItemProject(person, c.item, option.slice(3));
    else if (option.startsWith("name:")) { const t = await projects.resolveProject(await loadCatalog(), option.slice(5).trim()); if (t) await setItemProject(person, c.item, t.id); }
    else if (option === "none") await setItemProject(person, c.item, null);
  } else if (c.kind === "project" && c.item.startsWith("area:")) {
    const pid = c.item.slice(5);
    if (option.startsWith("in:")) await projects.placeIn(pid, option.slice(3));
    else if (option === "own") await projects.placeIn(pid, null);
    else await store.update<string[]>(areaKept(person.dir), [], (l) => [...new Set([...l, pid])]);
    if (option !== "keep") { const x = projects.projectsOf(await loadCatalog()).find((q) => q.id === pid); if (x) await cues.settleProject(person.dir, pid, x.name); }
    for (const q of await allPeople()) projects.invalidate(q.dir); boards.invalidate();
  } else if (c.kind === "project") {
    // A group question answers for every item in it; "name:" is a project typed or spoken on the card, "new:" one offered.
    const items = c.items ?? [c.item];
    let target: string | null | undefined;
    if (option.startsWith("new:") || option.startsWith("name:")) { const [nm, area] = option.replace(/^(new|name):/, "").split("@"); target = (await projects.createIn(await loadCatalog(), nm.trim(), area))?.id ?? undefined; }
    else if (option.startsWith("to:")) target = option.slice(3);
    else if (option === "none") target = null;
    if (target !== undefined) for (const it of items) await setItemProject(person, it, target);
    if (c.items) await organize.drop(person.dir, items);
  }
  return json({ ok: true }, 200);
}

/** Put a filed item in another project (or none): rewrite its page's project line and project tag. */
async function setItemProject(person: Person, slug: string, projectId: string | null, teaches = true) {
  const scope = gb.scopeFor(person.source);
  const p = await gb.getPage(scope, slug); const content: string = p.content ?? p.markdown ?? "";
  const old = content.match(/^---[\s\S]*?^project: *([^\n]*)$/m)?.[1]?.trim();
  let md = content.replace(/^(---[\s\S]*?)^project: *[^\n]*\n/m, "$1").replace(/^(---[\s\S]*?)^placed: *[^\n]*\n/m, "$1").replace(/^(---[\s\S]*?)^unplaced: *[^\n]*\n/m, "$1");
  // Taken out of every project on purpose: remembered, so it never slips back in through its old pieces (projects.ts).
  if (!projectId) md = md.replace(/^(---\n[\s\S]*?)\n---/, `$1\nunplaced: ${new Date().toISOString()}\n---`);
  // "placed": put here by hand. It leaves Recently saved and shows first on its project's panel.
  if (projectId) md = md.replace(/^(---\n[\s\S]*?)\n---/, `$1\nproject: ${projectId}\nplaced: ${new Date().toISOString()}\n---`);
  await gb.putPage(scope, slug, md);
  // Every placement by the person teaches the sorter where things like this go (teach.ts).
  const fm = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ""; let meta: any = {}; try { meta = Bun.YAML.parse(fm) ?? {}; } catch {}
  if (teaches) await teach.learn(person.dir, { item: slug, title: String(meta.title ?? slug), summary: content.match(/^> (.+)$/m)?.[1] ?? "", tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [] }, projectId).catch((e) => console.error(`[teach] ${String(e).slice(0, 160)}`));
  await cues.forgetKind(person.dir, slug, "check"); // placed by hand: the "Right place?" is answered
  if (old) await gb.removeTag(scope, slug, `project:${old}`).catch(() => {});
  if (projectId) await gb.addTag(scope, slug, `project:${projectId}`).catch(() => {});
  if (projectId) await cues.forgetKind(person.dir, slug, "project"); // a hand placement answers "which project?"
  if (projectId) await organize.drop(person.dir, [slug]);
  projects.invalidate(person.dir); indexCache.delete(person.id); boards.invalidate(); // a shared project is the same project on the team board
}

/** Move items into a project, named or by id ("" takes them out of any project). A new name makes the project. */
async function moveToProject(person: Person, ids: string[], to: string, teaches = true) {
  if (!ids.length) return json({ error: "Nothing to move." });
  const catalog = await loadCatalog();
  const target = !to.trim() ? null : projects.projectsOf(catalog).find((x) => x.id === to) ?? await projects.resolveProject(catalog, to);
  if (to.trim() && !target) return json({ error: "Say which project." });
  const own = new Set(projects.scanPages(person.dir).filter((it) => projects.isSavedItem(it.id)).map((it) => it.id)); // every shelf, personal/ voice notes included
  let moved = 0; const pages = new Map(projects.scanPages(person.dir).map((x) => [x.id, x])); const before: Record<string, string | null> = {};
  for (const id of ids.map(String)) { if (!own.has(id)) continue; before[id] = pages.get(id)?.project ?? null; await setItemProject(person, id, target?.id ?? null, teaches); moved++; }
  console.log(`[move] ${person.id}: ${moved} to ${target?.id ?? "no project"}`);
  return json({ ok: true, moved, project: target ? { id: target.id, name: target.name } : null, was: before }, 200);
}

/** "Move all the Buddha artwork to Frequency Wellness": the project it names and the items it means, to confirm. */
const MOVE_FILLER = new Set(["move", "put", "file", "send", "all", "of", "the", "my", "those", "these", "that", "this", "every", "stuff", "things", "items", "item", "saves", "everything", "about", "with", "and", "a", "an"]);
async function movePreview(person: Person, text: string) {
  const m = text.trim().match(/^(.*\S)\s+(?:to|into|in|under|onto)\s+(?:the\s+)?(.+?)[.!]?$/i);
  if (!m) return json({ error: "Say what to move and where, like: the Buddha artwork to Frequency Wellness." });
  const catalog = await loadCatalog();
  const dest = projects.matchProject(catalog, m[2]);
  let words = m[1].toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !MOVE_FILLER.has(w));
  // Kind words narrow by kind ("the Buddha artwork" = pictures that mention Buddha); the rest must be in the item.
  const KINDS: [RegExp, string][] = [[/^(pictures?|photos?|images?|art|artwork|artworks|paintings?|drawings?)$/, "image"], [/^notes?$/, "note"], [/^(documents?|docs?|pdfs?|files?)$/, "document"], [/^links?$/, "link"], [/^videos?$/, "video"], [/^(voice|memos?|recordings?|meetings?)$/, "voice"]];
  const kind = KINDS.find(([re]) => words.some((w) => re.test(w)))?.[1];
  words = words.filter((w) => !KINDS.some(([re]) => re.test(w)));
  if (!words.length && !kind) return json({ error: "Say what to move, like: the Buddha artwork to Frequency Wellness." });
  const items = projects.matchItems(person.dir, words, kind).filter((it) => !dest || it.project !== dest.id).slice(0, 60);
  return json({ project: dest ? { id: dest.id, name: dest.name } : { id: "", name: m[2].replace(/\b\w/g, (c) => c.toUpperCase()), isNew: true }, what: words.join(" "),
    items: items.map((it) => ({ id: it.id, title: it.title, kind: it.kind, thumb: it.thumb, project: it.project })) }, 200);
}

async function decideProposal(person: Person, name: string, action: "approve" | "dismiss", description?: string) {
  const id = slugify(name);
  const prop = await updateCatalog((catalog) => {
    const idx = catalog.proposed.findIndex((p) => p.name === name); if (idx < 0) return undefined;
    const [prop] = catalog.proposed.splice(idx, 1);
    if (action === "approve" && !catalog.shelves.some((s) => s.id === id)) catalog.shelves.push({ id, name: name.replace(/\b\w/g, (c) => c.toUpperCase()), type: "note", description: description || prop.reason });
    return prop;
  });
  if (!prop) return json({ error: "no such proposal" });
  if (action === "approve") { for (const it of prop.items) await move(person, it, id).catch(() => {}); return json({ ok: true, shelf: id }, 200); }
  return json({ ok: true }, 200);
}

/** Speak-to-type: audio from the page → text, by Deepgram when it's on for this person, else on this Mac. */
async function transcribeNote(req: Request, person: Person) {
  const form = await req.formData();
  const audio = form.get("audio");
  if (!(audio instanceof File) || !audio.size) return json({ error: "No audio received." });
  const tmp = join(person.dir, "inbox", `voice-${Date.now()}.${(audio.name.split(".").pop() || "m4a").replace(/[^a-z0-9]/gi, "")}`);
  mkdirSync(join(person.dir, "inbox"), { recursive: true });
  await Bun.write(tmp, audio);
  try {
    const text = await deepgram.transcribeAny(tmp, deepgram.allowed(await isOwner(person)));
    return json({ ok: true, text }, 200);
  } catch (e) {
    // Keep the audio so the failure can be reproduced by hand.
    const keep = join(person.dir, "inbox-failed"); mkdirSync(keep, { recursive: true });
    try { await Bun.write(join(keep, tmp.split("/").pop()!), Bun.file(tmp)); } catch {}
    console.error(`[transcribe] ${person.id}: ${String(e).slice(0, 300)} (audio kept in inbox-failed)`);
    return json({ error: "Could not transcribe: " + String(e).slice(0, 160) }, 500);
  }
  finally { try { unlinkSync(tmp); } catch {} }
}

/** The Sunday resurface: what to bring back this week, per person. */
async function digest(person: Person) {
  const scope = gb.scopeFor(person.source);
  const dueNow = await dueReminders(person.dir, recent.get(person.id) ?? []);
  const all = await gb.listPages(scope, { limit: 100, sort: "updated_asc" as any }).catch(() => []);
  const ideas = (all as any[]).filter((p) => !String(p.slug).startsWith("gdocs/") && !String(p.slug).startsWith("docs/") && !String(p.slug).startsWith("notes/"));
  const oldest = ideas.slice(0, 2).map((p) => ({ id: p.slug, title: p.title ?? p.slug, summary: p.summary ?? "", why: "saved a while ago and never opened" }));
  const lastWeek = (await gb.listPages(scope, { limit: 20, sort: "created_desc" }).catch(() => []) as any[]).filter((p) => !String(p.slug).startsWith("gdocs/")).slice(0, 5);
  let related: any[] = [];
  if (lastWeek[0]?.title) related = (await gb.search(scope, lastWeek[0].title, 4).catch(() => [])).filter((h) => !lastWeek.some((p) => p.slug === h.slug)).slice(0, 2).map((h) => ({ id: h.slug, title: h.title ?? h.slug, summary: "", why: `related to "${lastWeek[0].title}", which you saved this week` }));
  return { person: person.name, week: today(), due: dueNow.map((r) => ({ id: r.id, title: r.title, summary: r.summary, why: r.when ? `you asked for it when working on ${r.when}` : `you asked for it back on ${r.due}` })), oldest, related, savedThisWeek: lastWeek.map((p) => ({ id: p.slug, title: p.title ?? p.slug })) };
}

async function wish(req: Request, person: Person) {
  const b = await req.json().catch(() => ({}));
  const text = String(b.text ?? "").trim(); if (!text) return json({ error: "Say what you wish it did." });
  const file = join(ROOT, "library/wishes.json");
  const rows = await Bun.file(file).json().catch(() => []);
  rows.push({ text, who: person.name, at: new Date().toISOString() });
  await Bun.write(file, JSON.stringify(rows, null, 2) + "\n");
  return json({ ok: true, count: rows.length }, 200);
}

const guidePage = (req: Request) => page(req, "guide.html");

/** GET /my-shortcut: this person's own "Share to Recall", with a fresh phone key built in, signed so an iPhone can add it. */
const PUBLIC_URL = TWIN && !Bun.env.RECALL_PUBLIC_URL ? `http://127.0.0.1:${PORTS.door}` : CONFIG_URL;
meetings.usePublicUrl(PUBLIC_URL);
// The shortcut buttons are links: a person who taps one gets a page in plain words, not raw JSON (found by the QA suite).
const shortcutTrouble = (req: Request, status: number) => /text\/html/.test(req.headers.get("accept") ?? "")
  ? doorPage("Shortcut not ready", "The shortcut couldn't be made just now. Go back and try again in a minute.", status)
  : json({ error: "The shortcut couldn't be made just now. Try again in a minute." }, status);
async function shareShortcut(req: Request, person: Person) {
  const q = new URL(req.url).searchParams, mac = q.get("for") === "mac";
  // /my-shortcut?camera=open|save: the two halves of Recall Camera (see shortcuts/build_camera.py).
  // /my-shortcut?camera=recall: "Recall" for Control Center (opens the Save page).
  // /my-shortcut?camera=photo: "Recall Photo" for Control Center (take a photo, then say what it is).
  // /my-shortcut?camera=screenshot: "Recall Screenshot" for Back Tap (a screenshot, then say what it is).
  const camera = mac ? "" : ["open", "save", "recall", "photo", "screenshot"].includes(q.get("camera") ?? "") ? q.get("camera")! : "";
  const name = camera === "open" ? "Recall Camera" : camera === "save" ? "Recall Camera Save" : camera === "recall" ? "Recall" : camera === "photo" ? "Recall Photo" : camera === "screenshot" ? "Recall Screenshot" : "Save to Recall";
  const file = (bytes: ArrayBuffer) => new Response(bytes, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}.shortcut"`, "cache-control": "no-store" } });
  if (!MAC) {
    // A server can't sign shortcuts: hand out one a Mac signed ahead of time (shortcut-pool.ts).
    const bytes = await shortcutPool.take(camera ? `camera-${camera}` as shortcutPool.Kind : mac ? "mac" : "iphone", person.email);
    if (bytes) { console.log(`[shortcut] gave ${name} (${mac ? "Mac" : "iPhone"}) from the pool to ${person.id}`); return file(bytes); }
    return shortcutTrouble(req, 503);
  }
  const work = join(ROOT, ".board-cache", `shortcut-${person.id}-${Date.now()}`); mkdirSync(work, { recursive: true });
  const raw = join(work, "unsigned.shortcut"), signed = join(work, `${name}.shortcut`);
  try {
    // The phone shortcuts use Apple's dictation, which shows the words as they're said (Max, 3 Nov 2026).
    // build_*.py still take "deepgram" (record, then Recall transcribes) if that's wanted again.
    const voice: string[] = [];
    const args = camera === "open" ? ["build_camera.py", "open", raw] : camera === "recall" ? ["build_camera.py", "recall", raw, `${PUBLIC_URL}/`]
      : camera === "save" ? ["build_camera.py", "save", raw, `${PUBLIC_URL}/k/${await mintKey(person.email, "phone")}/api/save`, ...voice]
      : camera === "photo" || camera === "screenshot" ? ["build_camera.py", camera, raw, `${PUBLIC_URL}/k/${await mintKey(person.email, "phone")}/api/save`]
      : ["build_share.py", `${PUBLIC_URL}/k/${await mintKey(person.email, mac ? "computer" : "phone")}/api/save`, raw, mac ? "mac" : "iphone", ...voice];
    const b = Bun.spawn(["python3", join(CODE, "shortcuts", args[0]), ...args.slice(1)], { stdout: "pipe", stderr: "pipe" });
    if ((await b.exited) !== 0) throw new Error(await new Response(b.stderr).text());
    const sg = Bun.spawn(["shortcuts", "sign", "--mode", "anyone", "-i", raw, "-o", signed], { stdout: "pipe", stderr: "pipe" });
    await sg.exited;
    if (!existsSync(signed)) throw new Error("signing failed: " + (await new Response(sg.stderr).text()).split("\n").filter((l) => !/Unrecognized attribute/.test(l)).join(" ").slice(0, 200));
    const bytes = await Bun.file(signed).arrayBuffer();
    console.log(`[shortcut] made ${name} (${mac ? "Mac" : "iPhone"}${voice.length ? ", Deepgram" : ""}) for ${person.id}`);
    return new Response(bytes, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}.shortcut"`, "cache-control": "no-store" } });
  } catch (e) {
    console.error(`[shortcut] ${person.id}: ${String(e).slice(0, 300)}`);
    return shortcutTrouble(req, 500);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

// ── Access ──────────────────────────────────────────────────────────────────
// This Mac itself and phones on the private network (100.64.0.0/10) get in; the
// person is resolved from the network address. Anything else needs the team key.
const ACCESS = join(ROOT, "library/access.json");
async function teamKey(): Promise<string> {
  try { return (await Bun.file(ACCESS).json()).key; } catch {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 24);
    await Bun.write(ACCESS, JSON.stringify({ key, created: new Date().toISOString() }, null, 2) + "\n");
    return key;
  }
}
function clientIp(req: Request, server: { requestIP(r: Request): { address: string } | null }) {
  return (server.requestIP(req)?.address ?? "").replace(/^::ffff:/, "");
}
function onTailnet(ip: string) { const m = ip.match(/^100\.(\d+)\./); return !!m && +m[1] >= 64 && +m[1] <= 127; }
// Headers that carry identity between this app's own listeners. A browser or phone must never be able to set them.
const IDENTITY_HEADERS = ["x-person", "x-tailscale-login", "x-client-ip", "x-public-login", "x-recall-device"];
const denied = (msg: string) => new Response(msg, { status: 401, headers: { "content-type": "text/plain" } });

const server = Bun.serve({
  port: PORTS.gate,
  maxRequestBodySize: 1024 ** 3, // videos from the Quick Capture shortcut; the same limit on every listener
  websocket: deepgram.relay as any, // live words on the Save page
  async fetch(req, srv) {
    const u = new URL(req.url);
    const ip = clientIp(req, srv);
    const local = ip === "127.0.0.1" || ip === "::1";
    if (!local && !onTailnet(ip)) {
      const key = await teamKey();
      const presented = u.searchParams.get("k") || req.headers.get("x-key") || (req.headers.get("cookie")?.match(/(?:^|;\s*)clk=([a-z0-9]+)/)?.[1] ?? "");
      if (presented !== key) return denied(`This library needs your link. Ask ${OWNER_NAME} for it.`);
    }
    // Phones that open the plain-http address get sent to the https one, so the
    // microphone works. Only for page loads; the Shortcut's POSTs are left alone.
    const HTTPS_HOST = TAILNET_HOST;
    if (HTTPS_HOST && !TWIN && req.method === "GET" && u.pathname === "/" && !local && !req.headers.get("tailscale-user-login") && u.hostname !== HTTPS_HOST) {
      return Response.redirect(`https://${HTTPS_HOST}/`, 302);
    }
    // The Soul Map (a second service on this Mac, 127.0.0.1:3355) answers everything under /soul.
    if (isSoulPath(u.pathname)) return soulProxy(req, u, ip, local);
    if (u.pathname === deepgram.LISTEN_PATH) {
      const p = await whoIs(local ? "127.0.0.1" : ip, local ? req.headers.get("tailscale-user-login") : null);
      return p ? deepgram.upgrade(req, srv, await isOwner(p)) : denied("Not signed in.");
    }
    const headers = new Headers(req.headers);
    for (const h of IDENTITY_HEADERS) headers.delete(h);
    headers.set("x-client-ip", ip);
    // Behind `tailscale serve` (the https address) the request arrives from this Mac
    // with the person's login attached; pass it through as the identity.
    if (local && req.headers.get("tailscale-user-login")) headers.set("x-tailscale-login", req.headers.get("tailscale-user-login")!);
    else if (local && u.hostname === HTTPS_HOST) return denied("This device isn't signed in to the private network as a person.");
    // redirect "manual": a redirect (Granola's sign-in, say) goes back to the browser instead of being followed here.
    const inner = new Request(`http://127.0.0.1:${PORTS.inner}${u.pathname}${u.search}`, { method: req.method, headers, body: req.body, duplex: "half", redirect: "manual" } as any);
    return fetch(inner);
  },
});

async function meetingsReturn(req: Request, u: URL, v: meetings.Vendor): Promise<Response> {
  const q = u.searchParams, state = q.get("state") ?? "", name = meetings.VENDORS[v].name;
  const signedIn = !!(await sessionEmail(req));
  const done = (ok: boolean, body: string) => signedIn ? Response.redirect(`${PUBLIC_URL}/${ok ? `?connected=${v}` : `connectors?cancelled=${v}`}`, 302) : doorPage(`${name} ${ok ? "connected" : "not connected"}`, body);
  if (q.get("error")) return done(false, `Nothing changed. Open Recall and tap Connect ${name} to try again.`);
  const people = await listPeople();
  const email = Object.entries(people.people).find(([, r]) => r.id === meetings.personOfState(state))?.[0];
  const p = email ? await whoIs("127.0.0.1", email) : null;
  try { if (!p) throw new Error("unknown sign-in"); await meetings.finishConnect(v, p, state, q.get("code") ?? ""); }
  catch (e) { console.error(`[meetings] ${v} return: ${String(e).slice(0, 200)}`); return doorPage(`${name} not connected`, `This sign-in link is old. Open Recall and tap Connect ${name} again.`); }
  meetings.syncPerson(v, p, meetingSaver(p)).catch(() => {}); // the first meetings start arriving right away
  return done(true, "Your meetings are coming in to Recall. You can close this page.");
}

/** POST /in/<link>: a meeting from any notetaker (Zapier or the app's own webhook). GET says what the link is for. */
async function inboundDoor(req: Request, token: string): Promise<Response> {
  const pid = meetings.inboundPerson(token);
  if (!pid) return Response.json({ error: "This Recall link doesn't work any more. Copy the new one from Recall's Connectors page." }, { status: 404 });
  if (req.method === "GET") return doorPage("Your Recall link", "This is a private link for sending meetings into your Recall. Paste it into Zapier or your notetaker's webhook setting. Keep it to yourself.");
  if (req.method !== "POST") return new Response("not found", { status: 404 });
  const people = await listPeople();
  const email = Object.entries(people.people).find(([, r]) => r.id === pid && !r.alias_of)?.[0];
  const p = email ? await whoIs("127.0.0.1", email) : null;
  if (!p) return Response.json({ error: "This Recall link doesn't work any more." }, { status: 404 });
  try { const r = await meetings.receive(req, p, meetingSaver(p)); console.log(`[meetings] ${p.id}: saved "${r.title.slice(0, 60)}" from their link`); return Response.json({ ok: true, saved: r.title }); }
  catch (e) {
    return Response.json({ error: String((e as Error).message ?? e).slice(0, 200) }, { status: 400 });
  }
}

/** POST /hook/fathom/<person>.<token>: a meeting Fathom pushed the moment it was ready (meetings.ts checks the signature). */
async function fathomDoor(req: Request, token: string): Promise<Response> {
  if (req.method !== "POST") return new Response("not found", { status: 404 });
  const raw = await req.text();
  const person = async (pid: string) => { const people = await listPeople(); const email = Object.entries(people.people).find(([, r]) => r.id === pid && !r.alias_of)?.[0]; return email ? await whoIs("127.0.0.1", email) : null; };
  try {
    let saver: meetings.Saver | null = null;
    const title = await meetings.fathomPushed(token, req.headers, raw, person, (who, input) => (saver ??= meetingSaver(who as Person))(who, input));
    if (!title) return new Response("not found", { status: 404 });
    console.log(`[meetings] fathom pushed "${title.slice(0, 60)}"`);
    return Response.json({ ok: true });
  } catch (e) { console.error(`[meetings] fathom push: ${String(e).slice(0, 200)}`); return Response.json({ error: "not saved" }, { status: 500 }); }
}

/** The Mac setup for Apple Notes: writes the sync script and its 15-minute schedule (launchd), then runs it once.
 *  Nothing to install: macOS's own osascript runs it. Running it again just replaces the same two files. */
function notesSetup(saveUrl: string): string {
  const js = readFileSync(join(CODE, "shortcuts", "notes-sync.js"), "utf8");
  return `#!/bin/bash
set -e
D="$HOME/Library/Application Support/Recall Notes"; P="$HOME/Library/LaunchAgents/com.recall.notes.plist"
mkdir -p "$D" "$HOME/Library/LaunchAgents"
cat > "$D/notes-sync.js" <<'RECALL_JS'
${js}
RECALL_JS
printf '%s' '${JSON.stringify({ save: saveUrl })}' > "$D/config.json"; chmod 600 "$D/config.json"
cat > "$P" <<RECALL_PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.recall.notes</string>
  <key>ProgramArguments</key><array><string>/usr/bin/osascript</string><string>-l</string><string>JavaScript</string><string>$D/notes-sync.js</string><string>$D</string></array>
  <key>StartInterval</key><integer>900</integer><key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$D/sync.log</string><key>StandardErrorPath</key><string>$D/sync.log</string>
</dict></plist>
RECALL_PLIST
launchctl unload "$P" 2>/dev/null || true; launchctl load "$P"
echo "Connecting Apple Notes to Recall. If your Mac asks to let Terminal use Notes, click OK."
/usr/bin/osascript -l JavaScript "$D/notes-sync.js" "$D"
echo "Done. Your notes keep arriving every 15 minutes, on their own. You can close Terminal."
`;
}

/** Calls the inner API as one person, for the connector (mcp.ts): the same calls the page makes, as them. */
const innerAs = (email: string): mcp.Inner => async (path, init = {}) => {
  const headers = new Headers({ "x-client-ip": "127.0.0.1", "x-tailscale-login": email });
  if (init.json !== undefined) headers.set("content-type", "application/json");
  const r = await fetch(`http://127.0.0.1:${PORTS.inner}${path}`, { method: init.method ?? "GET", headers, body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

// The public door (RECALL_PUBLIC_URL → tunnel → here). Only an invite cookie gets in;
// nothing here is ever treated as this Mac. The Soul Map opens here too, as the signed-in person.
const door = Bun.serve({
  port: PORTS.door, hostname: "127.0.0.1",
  maxRequestBodySize: 1024 ** 3,
  websocket: deepgram.relay as any,
  async fetch(req, srv) {
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/join\/([A-Za-z0-9_-]{20,64})$/);
    if (m && req.method === "GET") return joinPage(m[1], req);
    if (m && req.method === "POST") return joinDoor(m[1]);
    const team = u.pathname.match(/^\/team\/([A-Za-z0-9_-]{16,64})$/);
    if (team && req.method === "GET") return teamEntry(team[1]);
    const friend = u.pathname.match(/^\/invite\/([A-Za-z0-9_-]{16,64})$/);
    if (friend && req.method === "GET") return teamEntry(friend[1], "friend");
    const hello = u.pathname.match(/^\/hello\/([A-Za-z0-9_-]{20,64})$/);
    if (hello && req.method === "GET") return helloDoor(hello[1], req); // the Home Screen app's first open
    const hm = u.pathname.match(/^\/hello-manifest\/([A-Za-z0-9_-]{20,64})$/);
    if (hm && req.method === "GET") return helloManifest(hm[1]);
    if (u.pathname === "/auth/google" && req.method === "POST") return googleSignIn(req);
    // The Home Screen app signs in through Safari (door.ts, "Sign in the Home Screen app through Safari").
    if (u.pathname === "/api/pair" && req.method === "POST") return startPair().then((p) => Response.json(p, { headers: { "cache-control": "no-store" } }), () => Response.json({ error: "Try again in a few minutes." }, { status: 429 }));
    const pr = u.pathname.match(/^\/(api\/)?pair\/([A-Za-z0-9_-]{20,64})$/);
    if (pr && pr[1] && req.method === "GET") return pollPair(pr[2]);
    if (pr && !pr[1] && req.method === "GET") return pairPage(pr[2], req, (r) => signInPage(r));
    if (pr && !pr[1] && req.method === "POST") return approvePair(pr[2], req);
    if (u.pathname === "/signin") return signInPage(req);
    { const bd = await boardDoor(req); if (bd) return bd; } // board invite links (/b/<token>)
    { const sh = await share.door(req); if (sh) return sh; }
    { const made = await create.door(req); if (made) return made; } // made files a scheduling tool fetches (/c/<token>/<n>) // read-only share links (/s/<token>)
    if (u.pathname === "/privacy") return privacyPage();
    if (u.pathname === "/sw.js") return fetch(new Request(`http://127.0.0.1:${PORTS.inner}/sw.js`)); // the service worker: no personal data
    if (u.pathname === "/guide") return guidePage(req); // public: a teammate reads it before signing in
    if (/^\/static\/(icon-(32|180|192|512)\.png|manifest\.webmanifest|find-landscape\.svg|(?:delta|river)-[0-9]+\.(?:jpg|webp)|ui\/[a-z0-9-]+\.(?:js|css)|onboard\/[a-z0-9-]+\.jpg)$/.test(u.pathname)) return fetch(new Request(`http://127.0.0.1:${PORTS.inner}${u.pathname}`));
    // Apple Notes from a Mac: the setup script, with this key's own save address built in (the key can only save).
    { const n = u.pathname.match(/^\/k\/([A-Za-z0-9_-]{20,64})\/notes-sync\.sh$/); if (n && req.method === "GET") {
      if (!(await emailForKey(n[1]))) return new Response("echo 'This link is old. Copy the line again from Recall, Connectors, Apple Notes.'; exit 1\n", { status: 401, headers: { "content-type": "text/plain" } });
      return new Response(notesSetup(`${PUBLIC_URL}/k/${n[1]}/api/save`), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    } }
    // A person's own shortcut: its key can save, nothing else.
    const k = u.pathname.match(/^\/k\/([A-Za-z0-9_-]{20,64})\/api\/save$/);
    if (k) {
      if (req.method !== "POST") return new Response("not found", { status: 404 });
      const owner = await emailForKey(k[1]);
      if (!owner) return Response.json({ error: "This shortcut's key doesn't work any more. Get a fresh copy from Recall." }, { status: 401 });
      const headers = new Headers(req.headers);
      for (const h of IDENTITY_HEADERS) headers.delete(h);
      headers.set("x-client-ip", "127.0.0.1"); headers.set("x-tailscale-login", owner);
      const device = deviceForKey(k[1]); if (device) headers.set("x-recall-device", device); // the Mac shortcut is a computer save
      return fetch(new Request(`http://127.0.0.1:${PORTS.inner}/api/save`, { method: "POST", headers, body: req.body, duplex: "half" } as any));
    }
    // Back from Granola's sign-in. On an iPhone this can open in a browser that isn't signed in to Recall
    // (a home-screen app keeps its own sign-in), so the one-time state from the sign-in names the person.
    { const m = u.pathname.match(/^\/connect\/(granola|otter|roam)\/callback$/); if (m && req.method === "GET") return meetingsReturn(req, u, m[1] as meetings.Vendor); }
    // Any other notetaker: a person's private "send here" link saves one meeting into their library (meetings.ts).
    { const m = u.pathname.match(/^\/in\/([A-Za-z0-9_.-]{20,120})$/); if (m) return inboundDoor(req, m[1]); }
    { const m = u.pathname.match(/^\/hook\/fathom\/([A-Za-z0-9_.-]{20,160})$/); if (m) return fathomDoor(req, m[1]); }
    // Outside agents (Grok Bot): the person's agent key opens Recall's connector as that person (mcp.ts).
    // Claude and other MCP apps sign in with OAuth instead of a pasted key (oauth.ts); the token is an agent key.
    { const o = await oauth.door(req, PUBLIC_URL, () => sessionEmail(req), (r) => signInPage(r)); if (o) return o; }
    if (u.pathname === "/mcp") {
      const agent = await mcp.agentForKey(mcp.bearer(req));
      if (!agent) return oauth.challenge(PUBLIC_URL);
      return mcp.handle(req, innerAs(agent.email), agent.agent);
    }
    const email = await sessionEmail(req);
    if (!email) return signInPage(req, "", 401);
    if (u.pathname === "/api/handoff" && req.method === "POST") return Response.json({ code: await mintHandoff(email) }, { headers: { "cache-control": "no-store" } });
    if (u.pathname === deepgram.LISTEN_PATH) return deepgram.upgrade(req, srv, (await listPeople()).owner === email);
    if (isSoulPath(u.pathname)) {
      // The sign-in decides who this is; nothing the browser sends can name someone else.
      const sh = new Headers(req.headers);
      for (const h of [...IDENTITY_HEADERS, "x-person", "tailscale-user-login"]) sh.delete(h);
      sh.set("x-person", email);
      // Links the Soul Map builds point at the public https address, not the tunnel's plain http.
      const pub = new URL(u.pathname + u.search, CONFIG_URL);
      const r = await soulProxy(new Request(req.url, { method: req.method, headers: sh, body: req.body, duplex: "half" } as any), pub, "127.0.0.1", true);
      // fetch has already unpacked a gzipped page but keeps the header, which the browser then fails to decode.
      if (!r.headers.get("content-encoding")) return r;
      const rh = new Headers(r.headers); rh.delete("content-encoding"); rh.delete("content-length");
      return new Response(r.body, { status: r.status, statusText: r.statusText, headers: rh });
    }
    const headers = new Headers(req.headers);
    for (const h of IDENTITY_HEADERS) headers.delete(h);
    headers.set("x-client-ip", "127.0.0.1");
    headers.set("x-tailscale-login", email);
    return fetch(new Request(`http://127.0.0.1:${PORTS.inner}${u.pathname}${u.search}`, { method: req.method, headers, body: req.body, duplex: "half", redirect: "manual" } as any)); // redirects go to the browser
  },
});

/** Resolve the person for an inner request (the gate above set x-client-ip). */
async function who(req: Request): Promise<Person | Response> {
  const ip = req.headers.get("x-client-ip") || "127.0.0.1";
  const isLocal = ip === "127.0.0.1" || ip === "::1";
  const override = isLocal ? (req.headers.get("x-tailscale-login") || req.headers.get("x-person")) : null; // https proxy identity, or local testing
  const p = await whoIs(isLocal ? "127.0.0.1" : ip, override);
  return p ?? denied(`Your phone is on the network but isn't set up in the library yet. Ask ${OWNER_NAME} to add you.`);
}
const withPerson = (fn: (req: Request, p: Person) => Promise<Response>) => async (req: Request) => { const p = await who(req); return p instanceof Response ? p : fn(req, p); };

// Keys: paste a service key once (owner only); see service-keys.ts.
const isOwner = async (p: Person) => (await listPeople()).owner === p.email;
const settingsPage = async (req: Request, p: Person) => await isOwner(p) ? keysPage(new URL(req.url).searchParams.get("key") ?? "") : new Response(`Only ${OWNER_NAME} can open this page.`, { status: 403 });
const saveKey = async (req: Request, p: Person) => await isOwner(p) ? saveServiceKey(await req.json().catch(() => ({})), p.id) : json({ error: `Only ${OWNER_NAME} can change keys.` }, 403);

// Today, Remind and Agents are off in this version of Recall (Max, 4 Dec 2026); RECALL_MORE_TABS=1 shows them again.
const MORE_TABS = /^(1|true|yes|on)$/i.test(Bun.env.RECALL_MORE_TABS ?? "");

// A page, checked against the copy the phone already has: unchanged → "304", nothing re-sent.
// Each script and style address carries its file's version (?v=…): Cloudflare tells browsers to keep /static
// files for hours, so a changed file must get a new address or a phone keeps running the old one with the new page.
function page(req: Request, name: string): Response {
  // This install's address and owner, so the pages read right on anyone's Recall.
  const html = readFileSync(join(import.meta.dir, name), "utf8").replaceAll("{{HOST}}", PUBLIC_HOST).replaceAll("{{OWNER}}", OWNER_NAME)
    .replace("</head>", `<script>window.RECALL_OWNER = ${JSON.stringify(OWNER_NAME)};${MORE_TABS ? " window.RECALL_MORE_TABS = true;" : ""}</script></head>`).replace(/(["'])\/static\/ui\/([a-z0-9-]+\.(?:js|css))\1/g, (_m, q, f) => {
    try { return `${q}/static/ui/${f}?v=${Math.floor(statSync(join(import.meta.dir, "static/ui", f)).mtimeMs).toString(36)}${q}`; } catch { return `${q}/static/ui/${f}${q}`; }
  });
  const tag = `"${Bun.hash(html).toString(36)}"`;
  const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", etag: tag };
  return req.headers.get("if-none-match") === tag ? new Response(null, { status: 304, headers }) : new Response(html, { headers });
}

const routed = Bun.serve({
  port: PORTS.inner, hostname: "127.0.0.1",
  maxRequestBodySize: 1024 ** 3,
  routes: {
    // Served as a plain file with no-cache so the home-screen app on the phone always picks up the latest page.
    "/": (req: Request) => page(req, "index.html"),
    "/api/save": { POST: withPerson(save) },
    "/settings": withPerson(settingsPage),
    "/api/settings/key": { POST: withPerson(saveKey) },
    "/api/browse": withPerson(async (req, p) => json(await browse(p, new URL(req.url).searchParams.get("shelf") ?? undefined), 200)),
    "/api/search": withPerson(async (req, p) => json(await find(p, new URL(req.url).searchParams.get("q") ?? ""), 200)),
    "/api/item": withPerson(async (req, p) => { const r = await item(p, new URL(req.url).searchParams.get("id") ?? ""); return r ? json(r, 200) : json({ error: "not found" }, 404); }),
    "/api/move": { POST: withPerson(async (req, p) => { const b = await req.json(); return move(p, b.id, b.to); }) },
    "/api/item/company": { POST: withPerson(async (req, p) => { const b = await req.json(); return setCompany(p, Array.isArray(b.ids) ? b.ids.map(String) : [], !!b.on); }) },
    // A kind of thought set by hand (drag a tile onto Realizations): written to the page, and remembered as an example
    // the classifier follows from then on.
    "/api/item/thought": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any;
      const id = String(b.id ?? ""), k = b.thought === null || b.thought === "" ? null : String(b.thought ?? "");
      if (k !== null && !thoughts.isThought(k)) return json({ error: "Unknown kind of thought." }, 400);
      const it = projects.scanPages(p.dir).find((x) => x.id === id); if (!it || !projects.isSavedItem(id)) return json({ error: "That save isn't here any more." }, 404);
      const scope = gb.scopeFor(p.source); const page = await gb.getPage(scope, id).catch(() => null); const content: string = page?.content ?? page?.markdown ?? "";
      if (!content.startsWith("---")) return json({ error: "Couldn't change that save." }, 409);
      let md = content.replace(/^(---[\s\S]*?)^thought: *[^\n]*\n/m, "$1"); if (k) md = md.replace(/^(---\n[\s\S]*?)\n---/, `$1\nthought: ${k}\n---`);
      await gb.putPage(scope, id, md); projects.invalidate(p.dir);
      if (k) await store.update<{ title: string; kind: string }[]>(join(p.dir, "thought-taught.json"), [], (l) => [...l.filter((x) => x.title !== it.title), { title: it.title, kind: k }].slice(-60));
      console.log(`[thought] ${p.id}: ${id} -> ${k ?? "none"} (by hand)`);
      return json({ ok: true, was: it.thought ?? null, thought: k }, 200); }) },
    "/api/item/project": { POST: withPerson(async (req, p) => { const b = await req.json(); return moveToProject(p, Array.isArray(b.ids) ? b.ids : [], String(b.project ?? ""), !b.undo); }) },
    "/api/move/preview": { POST: withPerson(async (req, p) => { const b = await req.json(); return movePreview(p, String(b.text ?? "")); }) },
    ...visualizeRoutes(withPerson, { queueSave, canSee: canVisualize, chat }),
    ...findRoutes(withPerson, findDeps), // /api/delete (with undo), /api/undelete, /api/trash, /api/recent, /api/duplicates
    "/api/state": { POST: withPerson(async (req, p) => { const b = await req.json(); return setState(p, b.id, b.state); }) },
    "/api/wish": { POST: withPerson(wish) },
    "/api/transcribe": { POST: withPerson(transcribeNote) },
    // Live words on the Save page: where to stream (the relay below), or {off} to use the browser's own speech.
    "/api/listen": { POST: withPerson(async (_req, p) => json(deepgram.allowed(await isOwner(p)) ? { path: deepgram.LISTEN_PATH } : { off: true }, 200)) },
    "/api/log": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})); console.log(`[voice ${p.id}] ${JSON.stringify(b)}`); return json({ ok: true }, 200); }) },
    "/api/digest": withPerson(async (_req, p) => json(await digest(p), 200)),
    "/api/proposal": { POST: withPerson(async (req, p) => { const b = await req.json(); return decideProposal(p, b.name, b.action, b.description); }) },
    "/api/shelves": async () => json(await loadCatalog(), 200),
    "/api/index": withPerson(async (_req, p) => json({ items: await indexFor(p) }, 200)),
    "/api/projects": withPerson(async (_req, p) => { const cat = await loadCatalog(); return json({ projects: projects.projectsFor(p.dir, cat).map((r) => ({ ...r, shared: boards.isShared(r.id, p.id), area: !!projects.projectsOf(cat).find((q) => q.id === r.id)?.area, kids: projects.childrenOf(cat, r.id).map((k) => ({ id: k.id, name: k.name })),
      // Every place inside this one, at every level, by its full name (for Move to).
      tree: [r.id, ...projects.descendants(cat, r.id)].map((id) => projects.projectsOf(cat).find((q) => q.id === id)).filter(Boolean).map((q) => ({ id: q!.id, name: projects.fullName(cat, q!) })) })) }, 200); }),
    "/api/share": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any; const r = await share.create(p, String(b.project ?? ""), Array.isArray(b.items) ? b.items.map(String) : null); return json(r, (r as any).error ? 404 : 200); }) },
    "/api/recipients": { GET: withPerson(async (_req, p) => json(share.recipients(p), 200)), POST: withPerson(async (req, p) => json(share.remember(p, await req.json().catch(() => ({}))), 200)) },
    "/api/share/email": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any; const r = await share.emailLink(p, String(b.token ?? ""), String(b.to ?? "").trim()); return json(r, (r as any).error ? 400 : 200); }) },
    "/api/share/stop": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any; return json(share.stop(p, String(b.token ?? "")), 200); }) },
    "/api/project": withPerson(async (req, p) => { const id = new URL(req.url).searchParams.get("id") ?? ""; const catalog = await loadCatalog(); return json({ ...(await projects.projectView(p.dir, catalog, id)), shared: boards.isShared(id, p.id, catalog), alwaysShared: boards.alwaysShared(catalog, id) }, 200); }),
    "/api/topic/rename": { POST: withPerson(async (req, p) => { const b = await req.json(); return json({ ok: await topics.rename(p.dir, String(b.project), String(b.topic), String(b.name ?? "")) }, 200); }) },
    // Each card carries what it's about (open), and a group card the titles of its items.
    "/api/cues": withPerson(async (_req, p) => { const pages = new Map(projects.scanPages(p.dir).map((x) => [x.id, x])); const titles = new Map([...pages].map(([id, x]) => [id, x.title]));
      // The Company Brain switch on each card about saves: on when every one of its saves is on.
      const member = boards.canSee(p.id, boards.defaultId()); const rules = company.rules(); const facts = boards.companyFacts(await loadCatalog());
      const on = (id: string) => { if (id.startsWith("pending:")) { for (const f of ["held", "inbox"]) { try { return !!JSON.parse(readFileSync(join(p.dir, f, `${id.slice(8)}.json`), "utf8")).company; } catch {} } return false; }
        const it = pages.get(id); if (!it) return false;
        return company.isOn(it, rules, () => { let t = ""; try { t = readFileSync(join(p.dir, `${it.id}.md`), "utf8"); } catch {} return company.judge({ person: p.id, kind: it.kind, title: it.title, tags: it.tags, notes: it.notes, text: t, project: it.project, shelf: it.id.split("/")[0], attendees: it.attendees ?? labels.named(t), saver: p.name }, rules, facts); }); };
      const cat0 = await loadCatalog();
      // Where each save sits right now (Max, 16 Dec): its area › project, and what kind of save it is, so a move can be judged.
      const projOf = (id?: string) => { if (!id) return null; const x = projects.projectsOf(cat0).find((q) => q.id === id); return x ? projects.fullName(cat0, x) : null; };
      const whereNow = (id: string) => { if (id.startsWith("pending:")) return { pending: true };
        const it = pages.get(id); if (!it) return null;
        return { p: projOf(it.project), kind: it.kind, meeting: it.kind === "meeting" || (it.tags ?? []).includes("meeting") }; };
      return json({ learning: teach.stats(p.dir), cues: (await cues.list(p.dir)).map((c) => ({ ...c, open: cueItems(c), ...(c.project ? { projectName: (() => { const all = projects.projectsOf(cat0); const x = all.find((q) => q.id === c.project); return x ? projects.fullName(cat0, x) : c.project; })() } : {}), ...(c.items ? { itemTitles: c.items.map((i) => titles.get(i) ?? i), itemSnips: c.items.map((i) => (pages.get(i)?.summary ?? "").slice(0, 160)) } : {}), where: cueItems(c).map(whereNow),
        ...(member && (c.kind === "privacy" || c.kind === "project" || c.kind === "check") ? { company: cueItems(c).every(on) } : {}) })) }, 200); }),
    "/api/cues/resolve": { POST: withPerson(async (req, p) => { const b = await req.json(); return resolveCue(p, String(b.id), String(b.option)); }) },
    // "All right": every "Right place?" card shown, confirmed in one tap.
    "/api/cues/right": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any; const ids: string[] = Array.isArray(b.ids) ? b.ids.map(String) : [];
      const checks = new Set((await cues.list(p.dir)).filter((c) => c.kind === "check").map((c) => c.id)); let n = 0;
      for (const id of ids) if (checks.has(id) && (await resolveCue(p, id, "right")).ok) n++;
      return json({ ok: true, confirmed: n, learning: teach.stats(p.dir) }, 200); }) },
    "/api/learning": withPerson(async (_req, p) => json(teach.stats(p.dir), 200)),
    "/api/topic/move": { POST: withPerson(async (req, p) => { const b = await req.json(); return json({ ok: await topics.move(p.dir, String(b.project), String(b.item), String(b.topic)) }, 200); }) },
    "/guide": (req: Request) => guidePage(req),
    // Shown until finished on this kind of device; finishing (Done) is what marks it, not opening it.
    "/api/welcomed": { POST: withPerson(async (req, p) => { await setWelcomed(p.email, true, deviceKind(req.headers.get("user-agent") ?? "")); return json({ ok: true }, 200); }) },
    // Recall for Chrome, added by hand until the Chrome Web Store has it: the steps, and the extension itself.
    "/extension": withPerson(async (req) => page(req, "extension.html")),
    "/extension/recall-chrome.zip": withPerson(async () => new Response((await import("./extension-zip.ts")).zipFolder(join(CODE, "extension")), { headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="recall-chrome.zip"', "cache-control": "no-cache" } })),
    "/welcome": withPerson(async (req) => page(req, "welcome.html")),
    "/board": (req: Request) => page(req, "board.html"),
    ...boardRoutes(withPerson), // team boards: members only (boards-routes.ts)
    "/my-shortcut": withPerson(shareShortcut),
    // Meeting recorders: connect once, then every meeting lands in this person's library (meetings.ts).
    "/connect/:vendor": withPerson(async (req, p) => {
      const v = (req as any).params?.vendor; if (!meetings.isVendor(v)) return new Response("not found", { status: 404 });
      // Roam's app takes over its sign-in page on an iPhone or iPad: there, the link to finish elsewhere (apple-signin.ts).
      const q = new URL(req.url).searchParams, callback = `${PUBLIC_URL}/connect/${v}/callback`;
      if (v === "roam" && q.get("link")) try { return json({ url: (await meetings.startConnect(v, p, callback, true)).toString() }, 200); } catch (e) { console.error(`[meetings] connect ${v} ${p.id}: ${String(e).slice(0, 200)}`); return json({ error: "Roam's sign-in didn't open. Try again in a minute." }, 502); }
      const apple = v === "roam" && appleSignIn.appleTouch(req.headers.get("user-agent") ?? "") !== "no";
      if (apple && !q.get("go")) return appleSignIn.page(p.name);
      try { return Response.redirect((await meetings.startConnect(v, p, callback, apple)).toString(), 302); }
      catch (e) { console.error(`[meetings] connect ${v} ${p.id}: ${String(e).slice(0, 200)}`); return new Response(`${meetings.VENDORS[v].name}'s sign-in didn't open. Try again in a minute.`, { status: 502 }); }
    }),
    "/connect/:vendor/callback": async (req: Request) => { const u = new URL(req.url); const v = (req as any).params?.vendor; return meetings.isVendor(v) ? meetingsReturn(req, u, v) : new Response("not found", { status: 404 }); },
    // Onboarding: the person's starting projects (up to three names).
    "/api/starter-projects": {
      GET: withPerson(async (_req, p) => { const known = new Map(projects.projectsOf(await loadCatalog()).map((x) => [x.id, x.name])); return json({ projects: projects.starters(p.dir).filter((id) => known.has(id)).map((id) => ({ id, name: known.get(id) })) }, 200); }),
      POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})); const names = Array.isArray(b?.names) ? b.names : [];
        const made = await projects.setStarters(p.dir, await loadCatalog(), names); return json({ projects: made.map((x) => ({ id: x.id, name: x.name })) }, 200); }),
    },
    // Find's +: a new project with the name typed. Rename: only a project on this person's own home.
    "/api/project/new": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({}));
      const r = await projects.createProject(p.dir, String(b?.name ?? "")); if (r.error) return json({ error: r.error });
      projects.invalidate(p.dir); indexCache.delete(p.id); return json({ project: r.project, existed: !!r.existed }, 200); }) },
    "/api/project/rename": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})); const id = String(b?.id ?? "");
      const cat = await loadCatalog(), mine = new Set(projects.projectsFor(p.dir, cat).map((x) => x.id));
      if (!mine.has(id) && !projects.projectsOf(cat).some((x) => x.id === id && x.parent && mine.has(x.parent))) return json({ error: "You can rename only your own projects." }, 403);
      const r = await projects.renameProject(id, String(b?.name ?? "")); if (r.error) return json({ error: r.error });
      projects.invalidate(p.dir); indexCache.delete(p.id); boards.invalidate(); return json({ project: r.project }, 200); }) },
    // Areas of life (owner only): set the areas, place projects in them, and take projects away. A removed project's
    // saves stay; they leave it and join the pool, to be sorted again into the areas (Max, 16 Dec 2026).
    "/api/areas": { POST: withPerson(async (req, p) => { if (!(await isOwner(p))) return json({ error: "Only the owner sets the areas." }, 403);
      const b = await req.json().catch(() => ({})) as any;
      const made = Array.isArray(b.areas) ? await projects.setAreas(b.areas.map(String), b.place && typeof b.place === "object" ? b.place : {}) : [];
      let freed = 0; const gone: string[] = [];
      for (const name of Array.isArray(b.remove) ? b.remove.map(String) : []) {
        const cat = await loadCatalog(); const x = projects.projectsOf(cat).find((q) => q.id === name || q.name.toLowerCase() === name.toLowerCase()); if (!x) continue;
        for (const person of await allPeople()) for (const it of projects.scanPages(person.dir).filter((i) => i.project === x.id)) {
          await setItemProject(person, it.id, null, false); await organize.setAside(person.dir, [it.id]); freed++; // left out of projects (Max, 16 Dec); Find still has it
        }
        await updateCatalog((c) => { (c as any).projects = projects.projectsOf(c).filter((q) => q.id !== x.id).map((q) => (q.parent === x.id ? { ...q, parent: undefined } : q));
          (c as any).retired = [...new Set([...((c as any).retired ?? []), x.name])]; }); // never proposed again (organize.ts)
        for (const person of await allPeople()) await cues.dropProject(person.dir, x.id).catch(() => {});
        for (const person of await allPeople()) await store.update<string[]>(join(person.dir, "my-projects.json"), [], (l) => l.filter((i) => i !== x.id)).catch(() => {});
        gone.push(x.name);
      }
      for (const person of await allPeople()) { projects.invalidate(person.dir); indexCache.delete(person.id); } boards.invalidate();
      return json({ ok: true, areas: made.map((x) => x.name), removed: gone, freed }, 200); }) },
    "/api/connectors": withPerson(async (_req, p) => json(Object.fromEntries((Object.keys(meetings.VENDORS) as meetings.Vendor[]).map((v) => [v, meetings.status(v, p.id)])), 200)),
    "/api/connectors/:vendor/sync": { POST: withPerson(async (req, p) => { const v = (req as any).params?.vendor; if (!meetings.isVendor(v)) return json({ error: "unknown" }, 404); meetings.syncPerson(v, p, meetingSaver(p)).catch(() => {}); return json({ ok: true, started: true }, 200); }) },
    // Fathom: the person pastes their own API key once; it's checked, then their meetings start coming in.
    "/api/connectors/:vendor/key": { POST: withPerson(async (req, p) => {
      const v = (req as any).params?.vendor; if (!meetings.isVendor(v) || !meetings.VENDORS[v].key) return json({ error: "unknown" }, 404);
      const b: any = await req.json().catch(() => ({}));
      try { await meetings.setKey(v, p.id, String(b.key ?? "")); } catch (e) { return json({ error: String((e as Error).message ?? e) }, 400); }
      meetings.syncPerson(v, p, meetingSaver(p)).catch(() => {}); return json({ ok: true, ...meetings.status(v, p.id) }, 200);
    }) },
    // The "send here" link for any other notetaker. POST makes a new one (the old one stops working).
    "/api/connectors/link": {
      GET: withPerson(async (_req, p) => json({ url: `${PUBLIC_URL}/in/${meetings.inboundToken(p.id)}`, ...meetings.inboundStatus(p.id) }, 200)),
      POST: withPerson(async (_req, p) => json({ url: `${PUBLIC_URL}/in/${meetings.inboundToken(p.id, true)}`, ...meetings.inboundStatus(p.id) }, 200)),
    },
    // The team's pulse (owner only): for each person, what flows in and when it last did, so a connection that
    // breaks (an expired sign-in, a rebuilt server) is seen the same day instead of weeks later.
    "/api/team/intake": { GET: withPerson(async (_req, me) => {
      if (!(await isOwner(me))) return json({ error: "owner only" }, 403);
      const people = await listPeople(); const out: unknown[] = [];
      for (const [email, r] of Object.entries(people.people)) {
        if ((r as any).alias_of) continue;
        const p = await whoIs("127.0.0.1", email); if (!p) continue;
        let last = 0; try { for (const d of readdirSync(join(p.dir, "files"))) last = Math.max(last, statSync(join(p.dir, "files", d)).mtimeMs); } catch {}
        const m = Object.fromEntries((Object.keys(meetings.VENDORS) as meetings.Vendor[]).map((v) => [v, meetings.status(v, p.id)]));
        out.push({ id: p.id, name: p.name, meetings: m, link: meetings.inboundStatus(p.id), drive: connectors.living(p.id), last_save: last ? new Date(last).toISOString() : null });
      }
      return json(out, 200);
    }) },
    // A transcript pasted from Granola's app (its free plan gives Recall only summaries): saved as a meeting.
    "/api/meetings/paste": { POST: withPerson(async (req, p) => { const b: any = (await req.json().catch(() => null)) ?? {};
      try { const r = await meetings.pasted(p, meetingSaver(p), { title: b.title, date: b.date, text: b.text, app: b.app }); console.log(`[meetings] ${p.id}: pasted "${r.title.slice(0, 60)}"`); return json({ ok: true, ...r }, 200); }
      catch (e) { return json({ error: String((e as Error).message ?? e).slice(0, 200) }, 400); } }) },
    // Older meetings, on purpose: the first sync reaches back 30 days; this reaches back `days` (default a year).
    "/api/connectors/:vendor/older": { POST: withPerson(async (req, p) => { const v = (req as any).params?.vendor; if (!meetings.isVendor(v) || !meetings.connected(v, p.id)) return json({ error: "unknown" }, 404); const b: any = (await req.json().catch(() => null)) ?? {}; meetings.bringOlder(v, p.id, Number(b?.days) || 365); meetings.syncPerson(v, p, meetingSaver(p)).catch(() => {}); return json({ ok: true, ...meetings.status(v, p.id) }, 200); }) },
    "/api/connectors/:vendor/disconnect": { POST: withPerson(async (req, p) => { const v = (req as any).params?.vendor; if (!meetings.isVendor(v)) return json({ error: "unknown" }, 404); meetings.disconnect(v, p.id); return json({ ok: true }, 200); }) },
    // Remind (remind.ts): the card a notification opens, the list, and turning it on for a phone.
    "/remind": withPerson(async (req) => page(req, "remind.html")),
    "/remind/:id": withPerson(async (req) => page(req, "remind.html")),
    "/sw.js": () => new Response(Bun.file(join(import.meta.dir, "static/sw.js")), { headers: { "content-type": "text/javascript", "cache-control": "no-cache", "service-worker-allowed": "/" } }),
    "/api/remind/key": () => json({ key: remind.publicKey() }, 200),
    "/api/remind/status": withPerson(async (_req, p) => json({ on: remind.on(p.dir), sparks: remind.ledger(p.dir).sparks.map(remind.view) }, 200)),
    "/api/remind/evidence": withPerson(async (_req, p) => { try { return json({ groups: await remind.clusters(p.dir) }, 200); } catch (e) { console.error(`[remind] clusters: ${(e as Error).message}`); return json({ groups: null }, 200); } }),
    "/api/remind/spark": withPerson(async (req, p) => { const s = remind.ledger(p.dir).sparks.find((x) => x.id === new URL(req.url).searchParams.get("id")); return s ? json(remind.view(s), 200) : json({ error: "not found" }, 404); }),
    "/api/remind/answer": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})); if (!["lived", "landing", "let-go", "back"].includes(b.answer)) return json({ error: "unknown answer" });
      const s = await remind.answer(p.dir, String(b.id), b.answer); return s ? json(remind.view(s), 200) : json({ error: "not found" }, 404); }) },
    // From a project's Remind tab: the chosen items go into Remind with the person's note (how, when, what for).
    "/api/remind/asset": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any; const want = new Set((Array.isArray(b.items) ? b.items : []).map(String));
      const items = projects.scanPages(p.dir).filter((it) => want.has(it.id)); if (!items.length) return json({ error: "Pick something first." });
      const made = await remind.addAssets(p.dir, items, String(b.note ?? ""), (said) => parseWhen(said));
      return made.length ? json({ added: items.length, first: made[0].next }, 200) : json({ error: String(b.note ?? "").trim().length < 3 ? "Say how, when and what for." : "Those are already in Remind with that note." }); }) },
    "/api/remind/subscribe": { POST: withPerson(async (req, p) => { try { await remind.subscribe(p.dir, await req.json(), req.headers.get("user-agent") ?? ""); return json({ ok: true }, 200); } catch (e) { return json({ error: String(e) }); } }) },
    "/api/remind/log": { POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})); console.log(`[remind phone ${p.id}] ${JSON.stringify(b).slice(0, 600)}`); return json({ ok: true }, 200); }) },
    "/api/remind/now": { POST: withPerson(async (_req, p) => json({ sent: await remind.now(p.dir, PUBLIC_URL) }, 200)) },
    "/api/today": withPerson(async (_req, p) => json(await todayView(p, await loadCatalog()), 200)),
    "/api/sparks": { GET: withPerson(async (_req, p) => json(sparks.status(p.dir), 200)), POST: withPerson(async (req, p) => { const b = await req.json().catch(() => ({})) as any; return json({ on: await sparks.setOn(p.dir, !!b.on) }, 200); }) },
    ...create.createRoutes(withPerson, { kick: kickCreate, projectName: async (id) => projects.projectsOf(await loadCatalog()).find((x) => x.id === id)?.name ?? null,
      // A draft in the scheduling tool, with the caption the person wrote. Never published from here (social.ts).
      canSend: () => social.ready(),
      send: async (p, job, body) => { const urls = await create.publish(p, job.id, share.base()); const r = await social.queuePost(p, { networks: body.networks.filter((n): n is social.Network => (social.NETWORKS as readonly string[]).includes(n)), text: body.caption, mediaUrls: urls }); return r.ok ? { ok: true, note: r.note } : { error: r.error || r.note }; },
      canCanva: (p) => canva.ready() && !!canva.status(p.id).connected,
      toCanva: (p, file, name) => canva.uploadAsset(p, file, name) }),
    "/connectors": withPerson(async (req) => page(req, "connectors.html")),
    ...connectorRoutes(withPerson, { save: autoSaver, keyBoxes: ["metricool", "canva", "google", "googlepicker", "googlepicker-secret"],
      notesUrl: async (p) => `${PUBLIC_URL}/k/${await mintKey(p.email, "computer")}/api/save` }),
    "/api/intake": withPerson(async (_req, p) => { intake.resuggest(p); return json({ items: intake.waiting(p), limit: intake.LIMIT, projects: projects.projectsOf(await loadCatalog()).map((x) => x.name) }, 200); }),
    "/api/intake/keep": { POST: withPerson(async (req, p) => { const b: any = await req.json().catch(() => ({})); try { return json(await intake.keep(p, String(b.id ?? ""), { project: b.project ? String(b.project).slice(0, 60) : undefined, private: b.private !== false, remind: !!b.remind, tabs: Array.isArray(b.tabs) ? b.tabs.map((t: any) => ({ keep: !!t?.keep, private: t?.private !== false, remind: !!t?.remind })) : undefined }), 200); } catch (e) { return json({ error: String((e as Error).message) }, 400); } }) },
    "/api/intake/skip": { POST: withPerson(async (req, p) => { const b: any = await req.json().catch(() => ({})); await intake.skip(p, String(b.id ?? "")); return json({ ok: true }, 200); }) },
    ...agents.agentRoutes(withPerson, { kick: kickAgents,
      sparkWords: (p, id) => { const s = remind.ledger(p.dir).sparks.find((x) => x.id === id); return s ? { directive: ["do", "learn", "idea"].includes(s.kind) ? remind.directiveFor(s) : [s.words, s.when_then].filter(Boolean).join("\n"), title: s.title } : null; },
      itemWords: async (p, id) => { const it = await item(p, id).catch(() => null); return it ? { directive: [it.title, it.summary, it.markdown].filter(Boolean).join("\n").slice(0, 3000), title: it.title } : null; } }),
    // The connector for outside agents (mcp.ts): a key for this person's own agent, and the Grok routine Recall starts.
    "/api/agent-key": {
      GET: withPerson(async (_req, p) => json({ ...mcp.agentKeyStatus(p.email, "Grok Bot"), url: `${PUBLIC_URL}/mcp` }, 200)),
      POST: withPerson(async (req, p) => { const b: any = await req.json().catch(() => ({})); return json({ key: await mcp.mintAgentKey(p.email, b.label ? String(b.label) : "Grok Bot"), url: `${PUBLIC_URL}/mcp` }, 200); }),
    },
    "/api/grok-routine": {
      GET: withPerson(async (_req, p) => json(mcp.routineStatus(p.id), 200)),
      POST: withPerson(async (req, p) => { const b: any = await req.json().catch(() => ({})); const err = mcp.setRoutine(p.id, String(b.url ?? ""), String(b.key ?? "")); return err ? json({ error: err }, 400) : json(mcp.routineStatus(p.id), 200); }),
      DELETE: withPerson(async (_req, p) => { mcp.clearRoutine(p.id); return json({ connected: false }, 200); }),
    },
    "/api/grok-routine/test": { POST: withPerson(async (req, p) => { const b: any = await req.json().catch(() => ({})); const ok = await mcp.startRoutine(p.id, b.event && typeof b.event === "object" ? { ...b.event, test: true } : { event: "test", note: "Recall says hello." }); return json({ ok, ...mcp.routineStatus(p.id) }, ok ? 200 : 502); }) },
    "/api/meetings/recent": withPerson(async (req, p) => json({ meetings: await recentMeetings(p, Math.min(30, Number(new URL(req.url).searchParams.get("limit")) || 10)) }, 200)),
    // What Claude has cost this month, per person (usage.ts). Owner only.
    "/api/usage/limits": { POST: withPerson(async (req, p) => { if (!(await isOwner(p).catch(() => false))) return json({ error: "Only the owner sets the caps." }, 403);
      const b: any = await req.json().catch(() => ({})); return json({ limits: await usage.setLimits({ daily_usd: b.daily_usd, monthly_usd: b.monthly_usd }) }, 200); }) },
    "/api/usage": withPerson(async (req, p) => (await isOwner(p).catch(() => false)) ? json(usage.report(new URL(req.url).searchParams.get("month") || undefined), 200) : json({ error: "Only the owner sees costs." }, 403)),
    "/api/me": withPerson(async (_req, p) => json({ id: p.id, name: p.name, source: p.source }, 200)),
    "/api/health": async () => json({ ok: true, library: await gb.callTool("whoami").catch((e) => ({ error: String(e) })) }, 200),
  },
  async fetch(req) {
    const u = new URL(req.url);
    // Small JPEG thumbnails (any format in, HEIC included), made once and cached next to the library.
    // The Quick Capture shortcut (photo or video, then voice). Opening this on an iPhone offers to add it.
    if (u.pathname === "/quick-capture.shortcut" && existsSync(join(CODE, "shortcuts/quick-capture.shortcut"))) return new Response(Bun.file(join(CODE, "shortcuts/quick-capture.shortcut")), { headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="Quick Capture.shortcut"' } });
    // The app icon and manifest (for "Add to Dock" / home screen). Public, no personal data.
    // The river painting stays out of the public repo (its artist isn't known): without it, the delta photograph shows.
    const staticFile = (p: string) => { const f = join(import.meta.dir, p); return existsSync(f) ? f : join(import.meta.dir, p.replace(/\/river-/, "/delta-")); };
    if (/^\/static\/(icon-(32|180|192|512)\.png|manifest\.webmanifest|find-landscape\.svg|(?:delta|river)-[0-9]+\.(?:jpg|webp)|ui\/[a-z0-9-]+\.(?:js|css)|onboard\/[a-z0-9-]+\.jpg)$/.test(u.pathname)) return new Response(Bun.file(staticFile(u.pathname)), { headers: { "cache-control": u.pathname.startsWith("/static/ui/") ? "no-cache" : "public, max-age=86400", ...(u.pathname.endsWith(".webmanifest") ? { "content-type": "application/manifest+json" } : {}) } });
    if (u.pathname.startsWith("/thumb/")) {
      const p = await who(req); if (p instanceof Response) return p;
      const rel = decodeURIComponent(u.pathname.slice(7));
      if (rel.includes("..")) return new Response("no", { status: 400 });
      const abs = join(ROOT, rel);
      if (!(abs.startsWith(join(p.dir, "files") + "/") || abs.startsWith(join(p.dir, "vault") + "/")) || !existsSync(abs)) return new Response("not found", { status: 404 });
      const cacheDir = join(p.dir, ".thumbs"); mkdirSync(cacheDir, { recursive: true });
      const out = join(cacheDir, rel.replace(/[\/]/g, "_").replace(/\.[^.]+$/, "") + ".720.jpg"); // 720px: sharp on a high-density screen at the largest tile size (Max, 22 Nov)
      if (!existsSync(out)) {
        if (/\.(mp4|mov|m4v|webm)$/i.test(abs)) {
          // A frame one second in (or the first frame of a very short clip).
          for (const at of ["1", "0"]) { if (existsSync(out)) break; await Bun.spawn(["ffmpeg", "-v", "error", "-y", "-ss", at, "-i", abs, "-frames:v", "1", "-vf", "scale=720:-2", "-q:v", "4", out]).exited; }
          if (!existsSync(out)) return new Response("no frame", { status: 404 });
        } else {
          const r = Bun.spawn(jpegArgs(abs, out, 720, 80), { stdout: "pipe", stderr: "pipe" });
          if ((await r.exited) !== 0 || !existsSync(out)) return new Response(Bun.file(abs));
        }
      }
      return new Response(Bun.file(out), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } }); // a saved file never changes
    }
    if (u.pathname.startsWith("/files/")) {
      const p = await who(req); if (p instanceof Response) return p;
      const rel = decodeURIComponent(u.pathname.slice(7));
      if (rel.includes("..")) return new Response("no", { status: 400 });
      const abs = join(ROOT, rel);
      // A person may only read files under their own library.
      if (!(abs.startsWith(join(p.dir, "files") + "/") || abs.startsWith(join(p.dir, "vault") + "/")) || !existsSync(abs)) return new Response("not found", { status: 404 });
      return new Response(Bun.file(abs), { headers: { "cache-control": "private, max-age=31536000, immutable" } }); // a saved file never changes
    }
    return new Response("not found", { status: 404 });
  },
  development: { hmr: false, console: false },
});
console.log(`Recall app: ${server.url} (inner ${routed.url}, public door ${door.url})`);

// Creator mode's Higgsfield sign-in lasts a day and carries a refresh token: a check-in every 30 minutes lets the
// CLI renew it before it runs out (and the log says so if it can't, so Max can run higgsfield auth login).
if (!TWIN && existsSync("/opt/homebrew/bin/higgsfield")) setInterval(async () => {
  const p = Bun.spawn(["/opt/homebrew/bin/higgsfield", "account", "status"], { stdout: "ignore", stderr: "pipe" });
  if ((await p.exited) !== 0) console.error(`[higgsfield] sign-in check failed: ${(await new Response(p.stderr).text()).trim().slice(0, 160)}. Max: run higgsfield auth login`);
}, 30 * 60_000);

// Warm up, so the first person to open Recall after a restart doesn't wait: the team board, everyone's Find,
// and the small picture of every saved photo (what the folders and grids show). One at a time, in the background.
setTimeout(async () => {
  const t0 = Date.now(); let pics = 0;
  try {
    await boards.teamPanels(await loadCatalog());
    const ppl = await listPeople();
    for (const email of Object.keys(ppl.people)) { const p = await whoIs("127.0.0.1", email).catch(() => null); if (p) await browse(p).catch(() => {}); }
    const dirs = [join(ROOT, "library/files"), ...(existsSync(join(ROOT, "libraries")) ? readdirSync(join(ROOT, "libraries")).map((d) => join(ROOT, "libraries", d, "files")) : [])];
    for (const d of dirs.filter((x) => existsSync(x))) for (const f of await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: d }))) {
      if (!/\.(png|jpe?g|gif|webp|heic|heif)$/i.test(f)) continue;
      await boards.warmSmall(join(d, f).replace(ROOT + "/", "")); pics++;
    }
  } catch (e) { console.error(`[warm] ${String(e).slice(0, 200)}`); }
  console.log(`[warm] ready in ${Date.now() - t0} ms (${pics} pictures)`);
}, 2000);
