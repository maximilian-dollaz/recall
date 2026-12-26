// Cues: the few decisions only the person can make, each answered with one click. Clarify asks only what
// sorts a save into the right place (Max, 3 Nov 2026):
//   privacy  The librarian thinks a save looks personal and the person didn't say. It waits, unsorted,
//            in held/ until they choose Private (the local vault) or Shareable (the library Claude can read).
//   project  Which project a save belongs to, when nobody named one (or named two), or a new one the librarian made.
//   check    "Right place?": Recall placed a save in a project nobody named. Right, or where it goes (teach.ts).
//   share    Whether a save goes to the company library, when the rules aren't sure (company.ts meetingVerdict).
//            It stays private until answered.
//   company  A rule for the Company Brain the team's corrections point to (company.ts); only the board owner gets it.
// Every card about a save also carries the Company Brain switch for people on the team board.
// "when" (reminders) and "duplicate" cards are no longer asked; old ones are hidden.
//
// Saying it while saving skips the question: "keep this private", "okay to share", "this is for <project>".

import { join } from "node:path";
import { mkdirSync, existsSync, renameSync } from "node:fs";
import * as store from "./store.ts";

export type CueKind = "privacy" | "when" | "project" | "check" | "duplicate" | "company" | "share";
// A cue about many items at once (`items`) answers for all of them: "7 meetings look like one project".
export type Cue = { id: string; kind: CueKind; item: string; title: string; snippet: string; thumb?: string; question: string; options: { id: string; label: string }[]; created: string; items?: string[]; project?: string };

const file = (dir: string) => join(dir, "cues.json");
// An unreadable cues.json is left as it is and said out loud: no questions show and answering one fails,
// rather than an empty list being written over the questions still waiting.
const say = (dir: string, e: any) => console.error(`[cues] ${file(dir)} left untouched: ${e?.message ?? e}`);
function load(dir: string): Cue[] { try { return store.read<Cue[]>(file(dir), []); } catch (e) { say(dir, e); return []; } }
/** The cues for a change: an unreadable file throws here, so the change fails instead of starting from empty. */
function peek(dir: string): Cue[] { try { return store.read<Cue[]>(file(dir), []); } catch (e) { say(dir, e); throw e; } }
/** Change one person's cues on a fresh read, one change at a time. */
async function change(dir: string, fn: (cues: Cue[]) => Cue[] | void) {
  await store.update<Cue[]>(file(dir), [], fn).catch((e) => { say(dir, e); throw e; });
}

const ORDER: Record<string, number> = { privacy: 0, share: 1, project: 2, check: 3, company: 4, duplicate: 5, when: 6 };
const ASKED = new Set<string>(["privacy", "share", "project", "check", "company"]); // company: a rule for the Company Brain, asked of the board owner (company.ts)
export async function list(dir: string): Promise<Cue[]> { return [...load(dir)].filter((c) => ASKED.has(c.kind)).sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9)); }

export async function add(dir: string, cue: Omit<Cue, "id" | "created">) {
  if (!ASKED.has(cue.kind)) return;
  await change(dir, (cues) => {
    const kept = cues.filter((c) => !(c.kind === cue.kind && c.item === cue.item));
    kept.push({ ...cue, id: Math.random().toString(36).slice(2, 10), created: new Date().toISOString() });
    return kept;
  });
}

/** One question for a growing group of items, keyed by `key`: each new item joins it and the wording follows the count. */
export async function group(dir: string, key: string, item: string, make: (n: number) => Omit<Cue, "id" | "created" | "item" | "items" | "kind">) {
  await change(dir, (cues) => {
    const at = cues.find((c) => c.kind === "project" && c.item === key);
    const items = [...new Set([...(at?.items ?? []), item])];
    const cue: Cue = { ...make(items.length), kind: "project", item: key, items, id: at?.id ?? Math.random().toString(36).slice(2, 10), created: at?.created ?? new Date().toISOString() };
    return [...cues.filter((c) => c !== at), cue];
  });
}

/** Names of the new projects suggested and still waiting for an answer (organize.ts adds to them by name). */
export const openGroups = (dir: string) => load(dir).filter((c) => c.kind === "project" && c.item.startsWith("make:")).map((c) => c.title);
/** Whether a group question with this key is still waiting. */
export const hasGroup = (dir: string, key: string) => load(dir).some((c) => c.kind === "project" && c.item === key);

/** Take a cue off the list. Inside the lock, so two taps on the same card answer it once. */
export async function take(dir: string, id: string): Promise<Cue | undefined> {
  if (!peek(dir).some((x) => x.id === id)) return undefined;
  let c: Cue | undefined;
  await change(dir, (cues) => { c = cues.find((x) => x.id === id); return cues.filter((x) => x.id !== id); });
  return c;
}

/** Drop one kind of cue about an item (a hand placement answers "which project?" but not "when"). */
export async function forgetKind(dir: string, item: string, kind: CueKind) {
  if (!peek(dir).some((c) => c.item === item && c.kind === kind)) return;
  await change(dir, (cues) => cues.filter((c) => !(c.item === item && c.kind === kind)));
}
/** Drop one single-item question about an item, by its wording. */
export async function forgetQuestion(dir: string, items: string[], question: string) {
  const set = new Set(items), hit = (c: Cue) => set.has(c.item) && !c.items && c.question === question;
  if (!peek(dir).some(hit)) return;
  await change(dir, (cues) => cues.filter((c) => !hit(c)));
}
/** A project was removed: its "move here" and "Right place?" cards go, and no card offers it any more. */
export async function dropProject(dir: string, id: string) {
  await change(dir, (cues) => cues.filter((c) => c.item !== `move:${id}` && !(c.kind === "check" && c.project === id))
    .map((c) => ({ ...c, options: c.options.filter((o) => o.id !== `to:${id}`) })));
}
/** Options that point at a project no longer in the catalog go; a card left with nothing to pick goes too. */
export async function pruneOptions(dir: string, alive: Set<string>) {
  const dead = (o: { id: string }) => o.id.startsWith("to:") && !alive.has(o.id.slice(3)) || o.id.startsWith("in:") && !alive.has(o.id.slice(3));
  if (!peek(dir).some((c) => c.options.some(dead))) return;
  await change(dir, (cues) => cues.map((c) => ({ ...c, options: c.options.filter((o) => !dead(o)) })).filter((c) => c.options.length > 1 || c.kind === "privacy"));
}
/** A project's own questions ("Keep it?") once it has been given a place: placing it answered them. */
export async function settleProject(dir: string, id: string, name: string) {
  const hit = (c: Cue) => c.kind === "project" && c.question.startsWith("The librarian started a new project") && (c.project === id || c.question.includes(`for this: "${name}"`));
  if (!peek(dir).some(hit)) return;
  await change(dir, (cues) => cues.filter((c) => !hit(c)));
}
/** Cards that named pieces of a long item name the item itself, once each; the count in the question follows. */
export async function wholeItems(dir: string, pieceOf: Map<string, string>) {
  if (!peek(dir).some((c) => pieceOf.has(c.item) || (c.items ?? []).some((i) => pieceOf.has(i)))) return;
  await change(dir, (cues) => {
    const out: Cue[] = [];
    for (const c of cues) {
      const item = pieceOf.get(c.item) ?? c.item;
      if (c.kind === "check" && out.some((x) => x.kind === "check" && x.item === item)) continue;
      if (!c.items) { out.push({ ...c, item }); continue; }
      const items = [...new Set(c.items.map((i) => pieceOf.get(i) ?? i))];
      out.push({ ...c, item, items, question: c.question.replace(/^\d+ (saves?|meetings?)\b/, (_m, w) => `${items.length} ${items.length === 1 ? w.replace(/s$/, "") : w.replace(/s?$/, "s")}`) });
    }
    return out;
  });
}
/** "Move these saves to X" cards drop the saves that are already in X (moved by hand, or placed since);
 *  a card with none left goes. */
export async function settleMoves(dir: string, projectOf: (id: string) => string | undefined) {
  const stale = (c: Cue) => c.item.startsWith("move:") && (c.items ?? []).some((i) => projectOf(i) === c.item.slice(5));
  if (!peek(dir).some(stale)) return;
  await change(dir, (cues) => cues.flatMap((c) => {
    if (!stale(c)) return [c];
    const items = (c.items ?? []).filter((i) => projectOf(i) !== c.item.slice(5)); if (!items.length) return [];
    const n = items.length, one = n === 1;
    let q = c.question.replace(/^\d+ (saves?|meetings?)\b/, (_m, w) => `${n} ${one ? w.replace(/s$/, "") : w.replace(/s?$/, "s")}`);
    q = one ? q.replace("look like they belong", "looks like it belongs").replace("Move them there?", "Move it there?") : q.replace("looks like it belongs", "look like they belong").replace("Move it there?", "Move them there?");
    return [{ ...c, items, question: q }];
  }));
}
/** Drop any cue about an item (it was deleted, moved or answered elsewhere). */
export async function forget(dir: string, item: string) {
  if (!peek(dir).some((c) => c.item === item)) return;
  await change(dir, (cues) => cues.filter((c) => c.item !== item));
}

// Spoken cues that answer the question up front.
export const saidPrivate = (s: string) => /\b(keep (this|it) private|this is private|private note|just for me)\b/i.test(s);
export const saidShareable = (s: string) => /\b(okay to share|ok to share|shareable|share this|fine to share)\b/i.test(s);

// Care rule: real distress stays private, gets no reminder and is never resurfaced, shared or turned into a card.
export const showsDistress = (s: string) => /\b(kill myself|killing myself|suicid\w*|want to die|wanna die|end my life|end it all|hurt myself|self[- ]harm|jump off|no reason to live)\b/i.test(s);

// Held saves (waiting on Private or Shareable).
export const heldDir = (dir: string) => { const d = join(dir, "held"); mkdirSync(d, { recursive: true }); return d; };
export function release(dir: string, jobId: string, inbox: string) {
  const from = join(heldDir(dir), `${jobId}.json`);
  if (existsSync(from)) renameSync(from, join(inbox, `${jobId}.json`));
}
