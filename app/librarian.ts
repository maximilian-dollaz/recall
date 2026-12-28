// The librarian: a model that files a saved item onto a shelf, tags it,
// writes a one-line summary, and describes images. It never edits content.
// Claude when this install has an ANTHROPIC_API_KEY (no model has to run on the server),
// else the local model through Ollama. LIBRARIAN_ENGINE=local|claude overrides.

import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

import { DATA as ROOT } from "./paths.ts";
import * as store from "./store.ts";
import "./config.ts"; // loads .env, where ANTHROPIC_API_KEY lives
import * as usage from "./usage.ts";
import { RULE as THOUGHT_RULE, isThought } from "./thoughts.ts";
const OLLAMA = (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434/v1").replace(/\/v1\/?$/, "");
const MODEL = process.env.LIBRARIAN_MODEL ?? "gemma3:4b"; // sees pictures
// Text (titles, summaries, sorting, pieces) on a computer goes to a larger model: in a side-by-side on 15 real meeting
// pieces (22 Nov), qwen3:8b named the subject and the point; gemma3:4b mostly repeated the meeting's name.
const TEXT_MODEL = process.env.LIBRARIAN_TEXT_MODEL ?? "qwen3:8b";
// How long a local model stays in memory after a request. Unset: Ollama's own setting (5 minutes by default).
const KEEP_ALIVE = process.env.RECALL_MODEL_KEEP_ALIVE || undefined;
const CLAUDE_KEY = process.env.ANTHROPIC_API_KEY ?? "";
const CLAUDE_MODEL = process.env.LIBRARIAN_CLAUDE_MODEL ?? "claude-haiku-5-5";
export const ENGINE: "claude" | "local" = process.env.LIBRARIAN_ENGINE === "local" || !CLAUDE_KEY ? "local" : "claude";

export type Shelf = { id: string; name: string; type: string; description: string };
export type Catalog = { version: number; shelves: Shelf[]; proposed: Proposal[]; corrections: Correction[]; projects?: { id: string; name: string; aliases?: string[] }[] };
export type Proposal = { name: string; reason: string; items: string[]; created: string };
export type Correction = { slug: string; from: string; to: string; at: string };
export type Filing = { shelf: string; tags: string[]; summary: string; title: string; confidence: number; proposed_shelf?: string; image_description?: string; resurface_days?: number; resurface_when?: string; project?: string; project_confidence?: number; thought?: string; sensitive?: boolean; action?: boolean; key?: string };

// The catalog (shelves, proposals, corrections, projects) is one file everyone's saves touch.
// A missing or unreadable catalog stops filing with a plain error; it is never replaced by an empty one.
const CATALOG = join(ROOT, "library/categories.json");
const must = (c: Catalog | null): Catalog => { if (!c) throw new Error(`${CATALOG} is missing or empty`); return c; };
const loud = (e: any): never => { console.error(`[catalog] ${CATALOG} left untouched: ${e?.message ?? e}`); throw e; };

export async function loadCatalog(): Promise<Catalog> {
  try { return must(store.read<Catalog | null>(CATALOG, null)); } catch (e) { return loud(e); }
}

/** Change the catalog safely: `fn` gets a fresh copy inside the lock, changes it in place, and may return a
 *  result (e.g. the project it made). Changes made meanwhile by other saves are kept. Keep `fn` quick:
 *  no model calls inside, everyone's catalog changes wait on it. */
export async function updateCatalog<R = void>(fn: (c: Catalog) => R | Promise<R>): Promise<R> {
  let out!: R;
  await store.update<Catalog | null>(CATALOG, null, async (c) => { const fresh = must(c); out = await fn(fresh); return fresh; }).catch(loud);
  return out;
}

/** Write a whole catalog (serialised and atomic). It replaces changes made since `c` was read,
 *  so prefer updateCatalog for anything that reads, changes and saves. */
export async function saveCatalog(c: Catalog) { await store.update<Catalog | null>(CATALOG, null, () => c).catch(loud); }

// Ollama-style messages ({ role, content, images: [base64] }) as Claude content blocks.
const mediaType = (b64: string) => b64.startsWith("/9j/") ? "image/jpeg" : b64.startsWith("iVBOR") ? "image/png" : b64.startsWith("R0lGOD") ? "image/gif" : b64.startsWith("UklGR") ? "image/webp" : "image/jpeg";
const toClaude = (m: any) => ({
  role: m.role === "assistant" ? "assistant" : "user",
  content: [...(m.images ?? []).map((data: string) => ({ type: "image", source: { type: "base64", media_type: mediaType(data), data } })), { type: "text", text: String(m.content ?? "") }],
});
// The first {...} in a reply, so a stray sentence or code fence around the JSON doesn't lose the filing.
const jsonOnly = (s: string) => { const a = s.indexOf("{"), b = s.lastIndexOf("}"); return a >= 0 && b > a ? s.slice(a, b + 1) : s; };

async function claudeChat(messages: any[], opts: { json?: boolean; model?: string; max_tokens?: number }): Promise<string> {
  if (!CLAUDE_KEY) throw new Error("no Claude key on this install"); // never send someone's words out with no key to read them
  usage.guard(); // the spending stop: past today's or this month's cap, nothing is sent
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const model = opts.model ?? CLAUDE_MODEL;
  const body: any = { model, max_tokens: opts.max_tokens ?? 2048, messages: messages.filter((m) => m.role !== "system").map(toClaude) };
  if (system || opts.json) body.system = [system, opts.json ? "Reply with one JSON object only, no other text." : ""].filter(Boolean).join("\n\n");
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(120_000),
      headers: { "content-type": "application/json", "x-api-key": CLAUDE_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    // Busy or rate-limited: wait and try again a few times before the save is retried later.
    if ((res.status === 429 || res.status >= 500) && attempt < 3) { await Bun.sleep(2000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`librarian model error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const d = await res.json();
    await usage.record(model, d.usage);
    const text = (d.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    return opts.json ? jsonOnly(text) : text;
  }
}

// Which model reads an item (Max, 3 Dec 2026: Recall works from any phone, with no Mac to keep open): with a Claude
// key on the server, Claude reads every save, phone or computer, meetings included. Nothing waits for a computer.
// RECALL_USE_COMPUTERS=1 brings back the earlier rule (18 Nov): a computer save, and meetings, go to the local model
// on that person's own computer when they have one, reached over its link to the server. The person's computer
// address is in library/local-models.json ({ "<person id>": "http://127.0.0.1:<port>" }). withEngine() sets the
// model for everything a job does (filing, describing pictures, pieces), so no caller passes it along.
const USE_COMPUTERS = /^(1|true|yes|on)$/i.test(process.env.RECALL_USE_COMPUTERS ?? "");
export type Engine = { kind: "claude" } | { kind: "local"; url: string };
const engineNow = new AsyncLocalStorage<Engine>();
export const withEngine = <T>(e: Engine, fn: () => Promise<T>) => engineNow.run(e, fn);
const LOCAL_FILE = join(ROOT, "library/local-models.json");
export function localUrl(personId: string): string | undefined { try { return store.read<Record<string, string>>(LOCAL_FILE, {})[personId] || undefined; } catch { return undefined; } }
/** The model for one save: Claude whenever this server has a key; else the server's own local model. Only with
 *  RECALL_USE_COMPUTERS on: a computer save (or a meeting) goes to that person's own computer when they have one. */
export function engineFor(personId: string, from: { device?: string; source?: string }): Engine {
  const url = USE_COMPUTERS || ENGINE === "local" ? localUrl(personId) : undefined;
  const computer = from.device === "computer" || !!from.source?.startsWith("meeting:");
  return url && computer ? { kind: "local", url } : ENGINE === "local" ? { kind: "local", url: OLLAMA } : { kind: "claude" };
}
export const laneOf = (e: Engine) => (e.kind === "claude" ? "claude" : e.url);

// The deeper reads (seeing what keeps coming up across a whole pool of saves) use a stronger model than filing one save.
export const DEEP_MODEL = process.env.LIBRARIAN_DEEP_MODEL ?? "claude-sonnet-5-5";
export async function chat(messages: any[], opts: { json?: boolean; images?: string[]; model?: string; max_tokens?: number } = {}): Promise<string> {
  const e = engineNow.getStore() ?? (ENGINE === "claude" ? { kind: "claude" as const } : { kind: "local" as const, url: OLLAMA });
  if (e.kind === "claude") return claudeChat(messages, opts);
  const res = await fetch(`${e.url}/api/chat`, {
    method: "POST", signal: AbortSignal.timeout(180_000), // a hung model must not stop all filing
    body: JSON.stringify({
      model: messages.some((m) => m.images?.length) ? MODEL : TEXT_MODEL, stream: false, think: false, messages,
      keep_alive: KEEP_ALIVE, // on a person's own Mac (set by install.sh): free the model's memory soon after use
      format: opts.json ? "json" : undefined,
      options: { temperature: 0, num_ctx: 8192 },
    }),
  });
  if (!res.ok) throw new Error(`librarian model error ${res.status}: ${await res.text()}`);
  return (await res.json()).message?.content ?? "";
}

/** True while the current job runs on a person's own computer (a smaller model than Claude). */
export const onComputer = () => (engineNow.getStore()?.kind ?? (ENGINE === "claude" ? "claude" : "local")) === "local";

/** A title for one passage, asked on its own. A computer's model writes much clearer titles this way than in the middle
 *  of pulling pieces out of a whole meeting (tested 22 Nov on a real meeting). `around` is the text near the passage. */
export async function titleFor(passage: string, around: string, from: string): Promise<string | undefined> {
  const raw = await chat([{ role: "user", content: `Write a title for THIS PASSAGE ONLY: what the passage itself says. It is not the title of the item it came from.

Passage:
"""${passage}"""

(Context only, do not copy it: the passage comes from "${from}". The text around it: """${around}""". Use these just to name who or what "he", "they" or "it" refers to.)

${TITLE_RULE}

Reply with JSON only: {"title": "..."}` }], { json: true });
  try { const t = String(JSON.parse(raw).title ?? "").trim(); return t.length >= 8 ? t.slice(0, 100) : undefined; } catch { return undefined; }
}

/** Describe a picture so it becomes searchable text. */
export async function describeImage(base64: string, notes: string): Promise<string> {
  const text = await chat([{
    role: "user",
    images: [base64],
    content: `Describe this image so it can be found again months later from a plain description. The person saving it wrote: "${notes || "(no notes)"}".

Write, in plain text:
1. OBJECTS: the main things in the picture, each named specifically (e.g. "throw pillow", "bar counter", "pendant light", "earplugs"), with material, colour, pattern and style words a person would use to search ("Middle Eastern geometric pattern", "brass and dark walnut", "mid-century", "boho", "industrial").
2. SETTING: where it seems to be (a bar, a lounge, a shop, a dance studio, outdoors) and the mood or style of the space.
3. TEXT: if there is any readable text (a sign, a label, a price tag, a screenshot, a whiteboard), transcribe it faithfully.
Three to six sentences. No preamble.`,
  }]);
  return text.trim();
}

/** How every note, piece and document is titled. Recall is built for finding things again (Max, 22 Nov): the title is
 *  what a person scans and what search matches first, so it must say exactly what the text says. */
export const TITLE_RULE = `The title is a one-line summary of what the text actually says, so the owner can find it again by scanning or searching a month later:
- Name the specific subject: the person, company, place, product or project it is about, by name when the text names it.
- Then the point: the decision, idea, fact, task or finding, stated plainly.
- 5 to 12 words. Plain words a person would search for. Accurate before short: never claim more or less than the text says.
- State the point directly: never "Speaker says", "Discussing", "Discussion about", "Notes on".
- No vague phrases ("maximizing potential", "key insights", "moving forward"), no labels ("Meeting notes", "Ideas", "Quotes"), no dates unless the date is the point.
Examples of the pattern (not facts about this text): "Partnership potential remains despite plan failure" → "Rolling Home still open to partnering after booking pilot failed". "Woodworker Quotes" → "Two woodworker quotes for Zero Proof bar top: $4k and $6.5k".`;

/** Decide where an item goes. Returns the filing; never touches the item. */
export async function file(input: { notes: string; text?: string; filename?: string; url?: string; kind?: string; lessons?: string; guess?: boolean }, catalog: Catalog): Promise<Filing> {
  const shelves = catalog.shelves.map((s) => `- ${s.id}: ${s.description}`).join("\n");
  const recent = catalog.corrections.slice(-12).map((c) => `- moved ${c.slug} from ${c.from} to ${c.to}`).join("\n");
  const body = (input.text ?? "").slice(0, 6000);
  // Areas of life and the projects inside them (the lake): "Spiritual evolution (area)", "Spiritual evolution › Faith".
  const all = (catalog.projects ?? []) as { id: string; name: string; aliases?: string[]; area?: boolean; parent?: string }[];
  const areaOf = (id?: string) => all.find((x) => x.id === id)?.name;
  const projects = all.map((p) => `${p.parent && areaOf(p.parent) ? `${areaOf(p.parent)} › ` : ""}${[p.name, ...(p.aliases ?? [])].join(" / ")}${p.area ? " (area of life)" : ""}`).join("; ");
  const prompt = `You are the librarian for one person's private library. File the item below.

Known projects (the businesses, physical spaces and initiatives the owner's items are for): ${projects || "(none yet)"}
${input.lessons ? `\n${input.lessons}\n` : ""}
Shelves (choose exactly one id):
${shelves}

${recent ? `Recent corrections by the owner (learn from them):\n${recent}\n` : ""}
Item notes from the owner, usually three parts: what it's for, why they saved it, when to resurface it (most important signal; "what it's for" decides the shelf, "why" becomes part of the summary, "when" becomes the resurface fields): """${input.notes || "(none)"}"""
${input.filename ? `Filename: ${input.filename}\n` : ""}${input.url ? `URL: ${input.url}\n` : ""}${body ? `${input.kind === "image" || input.kind === "video" ? "What the picture shows (written by the vision model; title and summarize the PICTURE, never this description)" : "Content"}:\n"""${body}"""` : ""}

Rules:
- "writing" is ONLY for things the owner wrote themselves as a piece of writing (an essay, a draft, a journal entry). An essay, article, artwork, sign, video or post by someone else goes to "inspiration" (if saved because it sparked something) or "reference" (if saved to look facts up). A voice note or typed note ABOUT something is not writing; file by what the something is.
- When the item is a photo of a document, sign, poster or artwork, or a link, take the TITLE from the item itself (its headline or name), not from the owner's words; the owner's words may contain typos or be casual.
- For a note, voice note, meeting or document, the TITLE follows this rule:
${TITLE_RULE}
- The owner's notes say why it was saved; let that decide between inspiration and reference.
- "people" is for notes about someone the owner knows or deals with (what they said, what was promised). A photo of a poster, article or artwork that happens to name its author is NOT a people item; file it as inspiration or reference. An organization as the subject goes to "companies".
- If the owner's note says nothing useful (e.g. "test", "saving this"), file by what the item itself is.
- Tags are topics, not shelf names. ALWAYS include as tags: every person named (first name is fine), every place or address, every named thing (a shop, an event, a product), and the two or three most vivid phrases a person would remember this by. Up to 8 tags.
- PROJECT: if the owner's notes (or the item itself) say which business, physical space, event or initiative this is FOR ("for Elemental", "the Zero Proof bar", "Frequency lounge"), put that name in "project". Use the known project's exact name when it is the same place (only its own name, the part after "›"); otherwise the name as the owner said it. Areas of life are projects too: when a save belongs to an area but to none of the projects inside it, give the area's name.${input.guess ? `
- When nothing names a project, still pick the KNOWN project this most likely belongs to, judging by what it is about and by the owner's own sorting above, if any (what each project means to them, and where they put items like this one), and say how sure you are in "project_confidence" (0..1). The owner checks every guess and Recall learns from it, so an honest low number is better than a confident wrong one. Omit "project" when no known project fits.` : ` Omit "project" when nothing is named. Never guess a project from a tag or the picture alone.`}
- ${THOUGHT_RULE}
- For a photo: the title names the main object and its look ("Middle Eastern patterned throw pillow"), tags are the objects, materials, colours, styles and the room or space; the summary says what it is and what the owner wants it for. Never use words like "image", "photo", "analysis", "description" in the title.

Reply with JSON only:
{"shelf": "<shelf id>", "confidence": <0..1>, "tags": ["3-8 short lowercase tags: people, places, named things, vivid phrases, topics"], "title": "<the title, by the rules above>", "summary": "<one line: what this is and why it was saved, max 30 words>", "proposed_shelf": "<only if confidence < 0.5: a one-or-two-word name for a shelf that would fit better, else omit>", "resurface_days": <only if the notes say when to bring it back as a time ("in two weeks", "next month", "before December"): the number of days from now, else omit>, "resurface_when": "<only if the notes say to bring it back when working on something ("when we do the lobby", "for the launch"): that thing in 2-5 words, else omit>", "project": "<the business, space or initiative this is for, if named; else omit>", "project_confidence": <0..1: how sure the project is right; 1 when the owner named it>, "thought": "<kind id, or omit>", "sensitive": <true only if it is about the owner's health, mental or emotional state, money trouble, intimate relationships, or someone else's private matters; else false>, "action": <true if the owner says something needs to be done (a task, a follow-up, someone to contact); else false>, "key": "<the one sentence, copied word for word from the owner's notes, that is the core reason they saved this (what they want, need or love about it), under 25 words; if the notes say nothing useful, the most important sentence copied word for word from the content; omit if neither has one>"}`;
  const raw = await chat([{ role: "user", content: prompt }], { json: true });
  let parsed: any = {};
  try { parsed = JSON.parse(raw); } catch { parsed = {}; }
  const ids = new Set(catalog.shelves.map((s) => s.id));
  const shelf = ids.has(parsed.shelf) ? parsed.shelf : "reference";
  const tags = Array.isArray(parsed.tags) ? parsed.tags.map((t: unknown) => String(t).toLowerCase().trim().replace(/\s+/g, "-")).filter(Boolean).slice(0, 8) : [];
  return {
    shelf,
    tags,
    title: String(parsed.title || input.filename || input.notes.slice(0, 60) || "Untitled").trim(),
    summary: String(parsed.summary || "").trim(),
    confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.5,
    proposed_shelf: parsed.proposed_shelf ? String(parsed.proposed_shelf).toLowerCase().trim() : undefined,
    resurface_days: typeof parsed.resurface_days === "number" && parsed.resurface_days > 0 && parsed.resurface_days < 400 ? Math.round(parsed.resurface_days) : undefined,
    resurface_when: parsed.resurface_when ? String(parsed.resurface_when).trim().slice(0, 60) : undefined,
    sensitive: parsed.sensitive === true,
    action: parsed.action === true,
    key: keyLine(parsed.key, input.notes, body),
    thought: isThought(parsed.thought) && input.kind !== "image" && input.kind !== "video" ? parsed.thought : undefined,
    project_confidence: typeof parsed.project_confidence === "number" ? Math.max(0, Math.min(1, parsed.project_confidence)) : undefined,
    project: parsed.project && typeof parsed.project === "string" && !/^(none|n\/a|null|unknown)$/i.test(parsed.project.trim()) ? parsed.project.trim().slice(0, 60) : undefined,
  };
}

// The key line (Max, 1 Dec): the subtitle under an item's title is the person's own words, never a paraphrase.
// Kept only when it really is in the notes or the content (whitespace and punctuation aside).
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function keyLine(raw: unknown, notes: string, body: string): string | undefined {
  const k = typeof raw === "string" ? raw.trim().replace(/^["“]|["”]$/g, "").trim() : "";
  if (k.length < 8 || k.length > 220) return undefined;
  const f = flat(k); return f && (flat(notes).includes(f) || flat(body).includes(f)) ? k : undefined;
}

/** Record a low-confidence filing as evidence for a new shelf. Three items make a proposal visible. */
export async function noteProposal(catalog: Catalog, name: string, slug: string, reason: string) {
  // On a fresh read: the caller's copy is from before the model call, and may be missing projects made since.
  const proposed = await updateCatalog((c) => {
    const existing = c.proposed.find((p) => p.name === name);
    if (existing) { if (!existing.items.includes(slug)) existing.items.push(slug); }
    else c.proposed.push({ name, reason, items: [slug], created: new Date().toISOString() });
    return c.proposed;
  });
  catalog.proposed = proposed; // keep the caller's copy in step, as before
}
