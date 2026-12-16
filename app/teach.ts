// Teach: Recall learns where things go from the person's own yes and no (Max, 16 Dec 2026).
//
// When nobody names a project, the librarian still places the save in the project it most likely belongs to, and
// Clarify asks "Right place?". Every answer, and every move by hand in Find, is a lesson. Built the way living
// things learn:
//   Memory      each answer is kept as an example (title, summary, tags → the project it really belongs to).
//               Old examples fade out (the newest 400 are kept), so the sorter follows how the person works now.
//   Recall      before each save is sorted, the examples most like it are shown to the librarian, along with
//               what each project has come to mean (its most used tags). Paths that get used get stronger.
//   Trust       each project earns trust with every "right" in a row and loses it all on a "wrong" (a burn is
//               remembered). Once a project has earned it, Recall asks about it less and less, though never
//               never: one in ten is still checked, so a drift is caught.
// Everything here is per person (<person>/sorting.json): how one person sorts is their judgment, not the team's.

import { join } from "node:path";
import * as store from "./store.ts";

export type Example = { item: string; title: string; summary: string; tags: string[]; project: string | null; was?: string | null; how: "right" | "moved" | "hand"; at: string };
export type Trust = { right: number; wrong: number; streak: number };
type State = { examples: Example[]; trust: Record<string, Trust>; guesses: Record<string, { project: string; confidence: number; at: string }> };

const KEEP = 400;          // examples remembered; the oldest fade first
const EARN = 5;            // "right" in a row before Recall starts asking less about a project
const FLOOR = 0.1;         // a trusted project is still checked one time in ten
const SURE = 0.75;         // below this confidence, always ask

const file = (dir: string) => join(dir, "sorting.json");
const fresh = (): State => ({ examples: [], trust: {}, guesses: {} });
function load(dir: string): State { try { return { ...fresh(), ...store.read<State>(file(dir), fresh()) }; } catch { return fresh(); } }
const change = (dir: string, fn: (s: State) => void) => store.update<State>(file(dir), fresh(), (s) => { s.examples ??= []; s.trust ??= {}; s.guesses ??= {}; fn(s); });

/** Recall placed this save itself (nobody named the project): remember the guess, so the answer can teach. */
export async function guessed(dir: string, item: string, project: string, confidence: number) {
  await change(dir, (s) => { s.guesses[item] = { project, confidence, at: new Date().toISOString() }; });
}
export const guessOf = (dir: string, item: string) => load(dir).guesses[item];

/** The person said where an item belongs: a "right" on a check card, a move in Clarify or in Find.
 *  `project` null = in no project. Returns what was learned. */
export async function learn(dir: string, it: { item: string; title: string; summary: string; tags: string[] }, project: string | null): Promise<"right" | "moved" | "hand"> {
  let how: Example["how"] = "hand";
  await change(dir, (s) => {
    const g = s.guesses[it.item];
    if (g) {
      const t = (s.trust[g.project] ??= { right: 0, wrong: 0, streak: 0 });
      if (g.project === project) { how = "right"; t.right++; t.streak++; }
      else { how = "moved"; t.wrong++; t.streak = 0; }
      delete s.guesses[it.item];
    }
    s.examples = s.examples.filter((e) => e.item !== it.item);
    s.examples.push({ item: it.item, title: it.title.slice(0, 140), summary: it.summary.slice(0, 240), tags: it.tags.slice(0, 8), project, ...(how === "moved" ? { was: g!.project } : {}), how, at: new Date().toISOString() });
    if (s.examples.length > KEEP) s.examples = s.examples.slice(-KEEP);
  });
  return how;
}

/** An item left the library (deleted): a guess about it teaches nothing. */
export async function forget(dir: string, items: string[]) {
  if (!items.some((i) => load(dir).guesses[i])) return;
  await change(dir, (s) => { for (const i of items) delete s.guesses[i]; });
}

/** Ask "Right place?" about this guess? Always while a project is new to Recall or the guess is unsure; then less
 *  as the project's streak grows (5 right in a row: every time; 10: half; 50 or more: one in ten). */
export function shouldAsk(dir: string, project: string, confidence: number, roll = Math.random()): boolean {
  const t = load(dir).trust[project];
  if (!t || t.streak < EARN || confidence < SURE) return true;
  return roll < Math.max(FLOOR, EARN / t.streak);
}

// ── What the librarian is shown ──────────────────────────────────────────────
const STOP = new Set(["with", "from", "this", "that", "about", "into", "have", "what", "when", "they", "their", "there", "would", "could", "should", "will", "just", "like", "more", "some", "been", "were", "your", "ours", "note", "notes", "voice", "meeting", "idea", "ideas", "saved", "owner"]);
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)));
function likeness(a: Set<string>, b: Set<string>) { let n = 0; for (const w of a) if (b.has(w)) n++; return n ? n / Math.sqrt(a.size * b.size) : 0; }

/** What a project has come to mean: the tags used most on the items the person put there, newer ones weighing more. */
export function profiles(dir: string, names: Map<string, string>): string[] {
  const ex = load(dir).examples, byProject = new Map<string, Map<string, number>>(), count = new Map<string, number>();
  ex.forEach((e, i) => {
    if (!e.project || !names.has(e.project)) return;
    const w = 0.5 + i / Math.max(1, ex.length); // recent lessons count up to three times the oldest
    const m = byProject.get(e.project) ?? byProject.set(e.project, new Map()).get(e.project)!;
    for (const t of e.tags) if (!t.startsWith("project:")) m.set(t, (m.get(t) ?? 0) + w);
    count.set(e.project, (count.get(e.project) ?? 0) + 1);
  });
  return [...byProject].map(([id, m]) => `- ${names.get(id)}: ${[...m].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t]) => t).join(", ")} (${count.get(id)} item${count.get(id) === 1 ? "" : "s"} placed by the owner)`);
}

/** The owner's past answers most like this save, for the librarian to learn from. */
export function nearest(dir: string, text: string, names: Map<string, string>, n = 8): string[] {
  const me = words(text); if (!me.size) return [];
  const label = (id: string | null | undefined) => (id ? names.get(id) ?? id : "no project");
  return load(dir).examples
    .map((e, i) => ({ e, score: likeness(me, words(`${e.title} ${e.summary} ${e.tags.join(" ")}`)) + i * 1e-6 }))
    .filter((x) => x.score > 0.08).sort((a, b) => b.score - a.score).slice(0, n)
    .map(({ e }) => `- "${e.title}" → ${label(e.project)}${e.how === "moved" ? ` (the owner moved it here from ${label(e.was)}: Recall was wrong)` : e.how === "right" ? " (confirmed)" : ""}`);
}

/** The lesson block for the librarian's prompt, or "" when there is nothing learned yet. */
export function lessons(dir: string, text: string, names: Map<string, string>): string {
  const p = profiles(dir, names), near = nearest(dir, text, names);
  if (!p.length && !near.length) return "";
  return [p.length ? `What each project means to the owner (learned from where they put things):\n${p.join("\n")}` : "",
    near.length ? `The owner's own sorting of items most like this one (follow it; a correction outweighs everything else):\n${near.join("\n")}` : ""].filter(Boolean).join("\n\n");
}

/** How the learning is going, for the line at the top of Clarify. */
export function stats(dir: string) {
  const s = load(dir), recent = s.examples.filter((e) => e.how !== "hand").slice(-30);
  const trusted = Object.entries(s.trust).filter(([, t]) => t.streak >= EARN).map(([id]) => id);
  return { lessons: s.examples.length, checked: recent.length, right: recent.filter((e) => e.how === "right").length, trusted };
}
