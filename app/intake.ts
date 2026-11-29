// New context comes in 10 at a time, for a yes (Max, 27 Nov).
//
// Connectors (Google Drive, Granola, Otter, Apple Notes) no longer save straight into the library. Each new item
// waits here until the person says Keep or Skip. At most LIMIT wait at once: when the queue is full, a connector
// stops and picks up where it left off once the person has worked through what's waiting.
//
// For each item the librarian suggests a project, private or public, and remind me. The person changes what's
// wrong. Every change is kept as an example (sorting-examples.json), and the next suggestions are made with the
// latest examples in view, so the sorting learns from how this person actually sorts.
//
// A long Google Doc stays one doc. Its tabs are rows: each tab is kept or skipped, private or public, and
// reminded or not. Kept tabs are saved as one doc per privacy (public tabs together, private tabs together).
//
// Private is the default: anything the librarian isn't sure about is suggested private (Privacy by Design).
// Private items go to the person's vault, which outside agents never see.

import { join } from "node:path";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import * as store from "./store.ts";
import type { Person } from "./identity.ts";

export const LIMIT = 10;
export type Section = { title: string; text: string };
export type Proposal = { project?: string; private: boolean; remind: boolean; reason?: string; tabs?: { private: boolean; remind: boolean }[] };
export type Item = {
  id: string; source: string; title: string; notes: string; files: string[]; created: string;
  sections?: Section[]; preview?: string; proposal?: Proposal;
};
export type Choice = {
  project?: string; private: boolean; remind: boolean;
  tabs?: { keep: boolean; private: boolean; remind: boolean }[];
};
type Queue = { items: Item[] };
type Example = { title: string; preview: string; suggested: Proposal; chosen: { project?: string; private: boolean; remind: boolean }; at: string };

const qFile = (p: Person) => join(p.dir, "intake", "queue.json");
const exFile = (p: Person) => join(p.dir, "intake", "sorting-examples.json");
const itemDir = (p: Person, id: string) => join(p.dir, "intake", id);

export class Full extends Error { code = "intake-full"; constructor() { super(`${LIMIT} new items are waiting for a yes`); } }
export const isFull = (e: unknown) => (e as any)?.code === "intake-full";

export function waiting(p: Person): Item[] { try { return store.read<Queue>(qFile(p), { items: [] }).items; } catch { return []; } }
export const room = (p: Person) => Math.max(0, LIMIT - waiting(p).length);

// ── Deps the server fills in (kept out of this file so tests can pass their own) ──
type Deps = {
  suggest?: (p: Person, item: Item, examples: Example[]) => Promise<Proposal>;
  keep?: (p: Person, input: { notes: string; files: string[]; project?: string; source: string; keepLocal: boolean; remind: boolean }) => Promise<unknown>;
  refill?: (p: Person) => void;
};
const deps: Deps = {};
export function use(d: Deps) { Object.assign(deps, d); }

/** A connector offers one new item. Throws Full when LIMIT are already waiting (the connector stops and tries later). */
export async function offer(p: Person, input: { notes: string; files: string[]; source: string; sections?: Section[] }): Promise<{ id: string }> {
  if (room(p) <= 0) throw new Full();
  const id = `${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = itemDir(p, id); mkdirSync(dir, { recursive: true });
  const files = input.files.map((src) => { const to = join(dir, src.split("/").pop()!); copyFileSync(src, to); return to; });
  const title = (input.notes.split("\n")[0] ?? "").replace(/^(From Google Drive|From Apple Notes|Meeting from \w+):\s*/i, "").replace(/\.$/, "").slice(0, 140) || "Untitled";
  const text = files.filter((f) => /\.(md|txt)$/i.test(f)).map((f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } }).join("\n");
  const preview = (input.sections?.[0]?.text ?? text ?? input.notes).replace(/^#{1,6}\s+/gm, "").replace(/\s+/g, " ").trim().slice(0, 400);
  const item: Item = { id, source: input.source, title, notes: input.notes, files, created: new Date().toISOString(), preview, ...(input.sections?.length ? { sections: input.sections } : {}) };
  let added = false;
  await store.update<Queue>(qFile(p), { items: [] }, (q) => { if (q.items.length < LIMIT) { q.items.push(item); added = true; } });
  if (!added) { rmSync(dir, { recursive: true, force: true }); throw new Full(); }
  suggestFor(p, id).catch((e) => console.error(`[intake] ${p.id}: no suggestion for ${id}: ${String(e?.message ?? e).slice(0, 160)}`));
  return { id };
}

/** Ask the librarian for a suggestion, with the person's latest choices as examples. Private when unsure. */
async function suggestFor(p: Person, id: string) {
  const item = waiting(p).find((i) => i.id === id); if (!item || !deps.suggest) return;
  const proposal = await deps.suggest(p, item, examples(p).slice(-20));
  await store.update<Queue>(qFile(p), { items: [] }, (q) => { const it = q.items.find((i) => i.id === id); if (it) it.proposal = proposal; });
}

/** Items still without a suggestion (the server restarted mid-way, or the model was busy): ask again, one at a time. */
const asking = new Set<string>();
export function resuggest(p: Person) {
  for (const it of waiting(p)) if (!it.proposal && !asking.has(it.id) && Date.now() - Date.parse(it.created) > 15_000) {
    asking.add(it.id); suggestFor(p, it.id).catch(() => {}).finally(() => asking.delete(it.id)); break;
  }
}

export function examples(p: Person): Example[] { try { return store.read<Example[]>(exFile(p), []); } catch { return []; } }

const md = (title: string, tabs: Section[]) => [`# ${title}`, ...tabs.flatMap((t) => ["", `## ${t.title}`, "", t.text.trim()])].join("\n") + "\n";

/** Keep an item with the person's choices: saved into the library, the choice learned from, the item gone from the queue. */
export async function keep(p: Person, id: string, c: Choice): Promise<{ saved: number }> {
  const item = waiting(p).find((i) => i.id === id); if (!item) throw new Error("That item isn't waiting any more.");
  if (!deps.keep) throw new Error("Saving isn't set up.");
  let saved = 0;
  if (item.sections?.length && c.tabs?.length) {
    // One doc per privacy, holding only the tabs kept. Tabs marked remind are named in the note.
    for (const priv of [false, true]) {
      const tabs = item.sections.map((s, i) => ({ s, t: c.tabs![i] })).filter(({ t }) => t?.keep && t.private === priv);
      if (!tabs.length) continue;
      const remindTabs = tabs.filter(({ t }) => t.remind).map(({ s }) => s.title);
      const f = join(itemDir(p, id), `${item.title.replace(/[/\\:*?"<>|]+/g, "-").slice(0, 80)}${priv ? " (private tabs)" : ""}.md`);
      writeFileSync(f, md(item.title, tabs.map(({ s }) => s)));
      const notes = `${item.notes}${remindTabs.length ? `\nRemind me about: ${remindTabs.join(", ")}.` : ""}`;
      await deps.keep(p, { notes, files: [f], project: c.project, source: item.source, keepLocal: priv, remind: remindTabs.length > 0 });
      saved++;
    }
  } else {
    await deps.keep(p, { notes: item.notes, files: item.files, project: c.project, source: item.source, keepLocal: c.private, remind: c.remind });
    saved++;
  }
  await learn(p, item, c);
  await drop(p, id);
  return { saved };
}

/** Skip an item: it's not saved, and the connector has already marked it seen, so it isn't offered again. */
export async function skip(p: Person, id: string) { await drop(p, id); }

async function drop(p: Person, id: string) {
  await store.update<Queue>(qFile(p), { items: [] }, (q) => { q.items = q.items.filter((i) => i.id !== id); });
  rmSync(itemDir(p, id), { recursive: true, force: true });
  if (waiting(p).length === 0) deps.refill?.(p); // the batch is done: fetch the next ten
}

async function learn(p: Person, item: Item, c: Choice) {
  const s = item.proposal; if (!s) return;
  const chosen = { project: c.project, private: c.tabs ? c.tabs.some((t) => t.keep && t.private) : c.private, remind: c.tabs ? c.tabs.some((t) => t.keep && t.remind) : c.remind };
  const same = (s.project ?? "") === (chosen.project ?? "") && s.private === chosen.private && s.remind === chosen.remind && !c.tabs?.some((t, i) => s.tabs?.[i] && (t.private !== s.tabs[i].private));
  // Confirmed suggestions are examples too, but corrections teach more: both are kept, newest last.
  await store.update<Example[]>(exFile(p), [], (ex) => { ex.push({ title: item.title, preview: item.preview ?? "", suggested: s, chosen, at: new Date().toISOString() }); return ex.slice(-200); });
  if (!same) console.log(`[intake] ${p.id}: learned from a correction on "${item.title.slice(0, 60)}"`);
}

/** Leftover folders from items no longer in the queue (a crash mid-keep). */
export function tidy(p: Person) {
  const root = join(p.dir, "intake"); if (!existsSync(root)) return;
  const live = new Set(waiting(p).map((i) => i.id));
  for (const d of readdirSync(root)) if (/^\d{4}-\d{2}-\d{2}-/.test(d) && !live.has(d)) rmSync(join(root, d), { recursive: true, force: true });
}

// ── The librarian's suggestion ──────────────────────────────────────────────────
// Contextual Integrity (Nissenbaum): information is fine to move only when the move fits how it was shared.
// So: the person's own ideas, project work and inspiration may be public; anything about health, money,
// relationships, family, or other people's words and details stays private. Unsure → private.
export function suggestPrompt(item: Item, projects: string[], ex: Example[]): { system: string; user: string } {
  const system = `You sort one new item for a person's library. Answer with JSON only:
{"project": "<one of the projects, or a short new project name>", "private": true|false, "remind": true|false, "reason": "<under 15 words>"${item.sections?.length ? `, "tabs": [{"private": true|false, "remind": true|false}, ... one per tab, in order]` : ""}}
Private: health, money, relationships, family, personal struggles, passwords or account details, and anything quoting or describing other people's private matters. Public: the person's own ideas, creative and project work, inspiration, plans for their work. When unsure, private.
Remind: true only for an idea, plan or intention the person would want brought back later; false for reference material and records.
Follow the person's own past choices below over these rules wherever they apply.`;
  const exLines = ex.map((e) => `- "${e.title}": project ${e.chosen.project ?? "none"}, ${e.chosen.private ? "private" : "public"}, remind ${e.chosen.remind ? "yes" : "no"}${e.suggested.project !== e.chosen.project || e.suggested.private !== e.chosen.private ? " (the person corrected the suggestion)" : ""}`).join("\n");
  const tabs = item.sections?.map((s, i) => `Tab ${i + 1}: ${s.title}\n${s.text.replace(/\s+/g, " ").slice(0, 300)}`).join("\n\n");
  const user = `Projects: ${projects.slice(0, 200).join("; ") || "(none yet)"}\n\nThe person's past choices:\n${exLines || "(none yet)"}\n\nThe item: ${item.title}\n${item.notes}\n\n${tabs ?? (item.preview ?? "")}`;
  return { system, user };
}

export function parseProposal(raw: string, tabCount = 0): Proposal {
  let d: any = {}; try { d = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch {}
  const priv = d.private !== false; // unsure → private
  const out: Proposal = { project: typeof d.project === "string" && d.project.trim() ? d.project.trim().slice(0, 60) : undefined, private: priv, remind: d.remind === true, reason: typeof d.reason === "string" ? d.reason.slice(0, 120) : undefined };
  if (tabCount) out.tabs = Array.from({ length: tabCount }, (_, i) => ({ private: d.tabs?.[i]?.private !== false, remind: d.tabs?.[i]?.remind === true }));
  return out;
}
