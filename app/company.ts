// The Company Brain: what's on the team board (the default board) one item at a time (Max, 14 Dec 2026).
//
// Every item has one switch, "Company Brain". On: everyone on the team board sees it. Off: it leaves, even when
// its project is shared. It lives on the item's own page as `company: true|false` with `company_why`, so the
// person who saved it owns it, nothing is copied, and turning it off takes it away everywhere at once.
//
// What turns it on by itself:
//   said     the person's own words when saving say so ("save to Company Brain", "send this to True Nature")
//   text     the thing itself says so (a Google Doc with "Save to Company Brain" in it)
//   meeting  every meeting, from any notetaker
// Nothing private ever goes: a vault save, or anything the care rule keeps, is never in the Company Brain.
//
// Getting better over time: every time someone flips the switch by hand it's written down. When the same kind
// of correction keeps happening (three meetings titled "1:1" taken out; three saves that say "for the team" put in
// by hand), the board owner gets one Clarify card proposing a rule. Yes adds the rule; No is remembered and never
// asked again. The rules live in library/company-brain.json and can be edited by hand.

import { join } from "node:path";
import { DATA as ROOT } from "./paths.ts";
import * as store from "./store.ts";

export type Why = "hand" | "said" | "text" | "meeting";
export type Flip = { at: string; person: string; item: string; on: boolean; was: Why | "default"; title: string; meeting: boolean; notes: string };
export type Suggestion = { key: string; kind: "skip-meetings" | "phrase"; word: string; n: number; question: string };
export type Rules = {
  meetings: boolean;          // every meeting goes in
  phrases: string[];          // learned: words that send a save in, besides "save to Company Brain"
  skipMeetings: string[];     // learned: a meeting whose title has one of these words stays out
  declined: string[];         // suggestion keys someone said No to
  flips: Flip[];              // the last few hundred hand flips, newest last
};

export const FILE = join(ROOT, "library/company-brain.json");
const EMPTY: Rules = { meetings: true, phrases: [], skipMeetings: [], declined: [], flips: [] };
const KEEP = 400;

export function rules(): Rules { try { return { ...EMPTY, ...store.read<Rules>(FILE, EMPTY) }; } catch { return { ...EMPTY }; } }
async function change(fn: (r: Rules) => void) { await store.update<Rules>(FILE, structuredClone(EMPTY), (r) => { for (const [k, v] of Object.entries(EMPTY)) (r as any)[k] ??= structuredClone(v); fn(r); }); }

// "save to Company Brain", "send this to the company recall", "add it to True Nature", "#companybrain".
const ASKED = /(?:\b(?:save|send|share|add|put|file|post)\s+(?:this\s+|it\s+|these\s+)?(?:to|in|into|on|onto)\s+(?:the\s+|our\s+)?(?:company\s+(?:brain|recall)|true\s+nature(?:\s+(?:brain|recall|board))?|team\s+(?:brain|recall))\b|#\s?company\s?brain\b)/i;
const low = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

/** Whether these words ask for the Company Brain: the built-in wording, or a phrase the team taught it. */
export function asks(text: string, r = rules()): boolean {
  if (!text) return false;
  if (ASKED.test(text)) return true;
  const t = low(text);
  return r.phrases.some((p) => p && t.includes(low(p)));
}

/** A meeting the rules keep out (its title has a word the team chose to keep out). */
export function skipped(title: string, r = rules()): boolean {
  const t = ` ${low(title).replace(/[^a-z0-9: ]+/g, " ")} `;
  return r.skipMeetings.some((w) => w && t.includes(` ${low(w)} `));
}

/** At filing: should this go to the Company Brain, and why. `notes` is what the person said, `body` the thing itself. */
export function decide(x: { notes: string; body: string; meeting: boolean; title: string; private: boolean }, r = rules()): Why | null {
  if (x.private) return null;
  if (asks(x.notes, r)) return "said";
  if (asks(x.body.slice(0, 200_000), r)) return "text";
  if (x.meeting && r.meetings && !skipped(x.title, r)) return "meeting";
  return null;
}

/** An item as read from its page: on, off, or not set (then a meeting counts as on, everything else off). */
export function isOn(it: { company?: boolean; tags?: string[]; notes?: string; title: string }, r = rules()): boolean {
  if (typeof it.company === "boolean") return it.company;
  return r.meetings && isMeeting(it) && !skipped(it.title, r);
}
export const isMeeting = (it: { tags?: string[]; notes?: string }) => (it.tags ?? []).includes("meeting") || /^Meeting from \S/.test(it.notes ?? "");

/** Set the switch on a page's markdown (frontmatter `company` and `company_why`). */
export function mark(md: string, on: boolean, why: Why): string {
  const clean = md.replace(/^(---[\s\S]*?)^company: *[^\n]*\n/m, "$1").replace(/^(---[\s\S]*?)^company_why: *[^\n]*\n/m, "$1");
  if (!/^---\n/.test(clean)) return clean;
  return clean.replace(/^(---\n[\s\S]*?)\n---/, `$1\ncompany: ${on}\ncompany_why: ${why}\n---`);
}
/** What a page says about the switch. */
export function read(md: string): { company?: boolean; why?: Why } {
  const fm = md.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const v = fm.match(/^company: *(true|false)\s*$/m)?.[1];
  const why = fm.match(/^company_why: *(\w+)/m)?.[1] as Why | undefined;
  return v ? { company: v === "true", why } : {};
}

/** Write down a hand flip, and return what the team might want as a rule now. */
export async function logFlip(f: Omit<Flip, "at">): Promise<Suggestion[]> {
  await change((r) => { r.flips.push({ ...f, notes: f.notes.slice(0, 400), title: f.title.slice(0, 160), at: new Date().toISOString() }); if (r.flips.length > KEEP) r.flips.splice(0, r.flips.length - KEEP); });
  return suggest();
}

const STOP = new Set("the a an and or of to for in on at with from by this that these it is was be are my our your me we you i about just into over call meeting meetings sync weekly daily notes note new re fw fwd granola otter fireflies fathom zoom google meet".split(" "));
const words = (s: string) => low(s).replace(/[^a-z0-9: ]+/g, " ").split(" ").filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w) || /^\d+:\d+$/.test(w));
const grams = (s: string) => { const w = low(s).replace(/[^a-z0-9 ]+/g, " ").split(" ").filter(Boolean); const out = new Set<string>();
  for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= w.length; i++) { const g = w.slice(i, i + n); if (STOP.has(g[0]) && STOP.has(g[n - 1])) continue; if (g.every((x) => STOP.has(x))) continue; out.add(g.join(" ")); }
  return out; };

/** Patterns in the hand flips worth a rule: the latest state of each item counts once. Three makes a pattern. */
export function suggest(r = rules(), now = Date.now()): Suggestion[] {
  const recent = r.flips.filter((f) => now - Date.parse(f.at) < 90 * 864e5);
  const last = new Map<string, Flip>(); for (const f of recent) last.set(`${f.person}:${f.item}`, f);
  const out: Suggestion[] = [];
  // Meetings taken out by hand: a word their titles share.
  const off = [...last.values()].filter((f) => !f.on && f.meeting && f.was !== "hand");
  const byWord = new Map<string, Set<string>>();
  for (const f of off) for (const w of new Set(words(f.title))) { if (!byWord.has(w)) byWord.set(w, new Set()); byWord.get(w)!.add(`${f.person}:${f.item}`); }
  for (const [w, s] of byWord) if (s.size >= 3 && !r.skipMeetings.includes(w) && !r.declined.includes(`skip:${w}`))
    out.push({ key: `skip:${w}`, kind: "skip-meetings", word: w, n: s.size, question: `${s.size} meetings with "${w}" in the title were taken out of the Company Brain. Keep meetings like that out from now on?` });
  // Saves put in by hand: words their notes share.
  const on = [...last.values()].filter((f) => f.on && f.was === "default" && f.notes);
  const byGram = new Map<string, Set<string>>();
  for (const f of on) for (const g of grams(f.notes)) { if (!byGram.has(g)) byGram.set(g, new Set()); byGram.get(g)!.add(`${f.person}:${f.item}`); }
  const phrases = [...byGram].filter(([g, s]) => s.size >= 3 && !r.phrases.includes(g) && !r.declined.includes(`phrase:${g}`)).sort((a, b) => b[1].size - a[1].size || b[0].length - a[0].length);
  for (const [g, s] of phrases.slice(0, 1))
    out.push({ key: `phrase:${g}`, kind: "phrase", word: g, n: s.size, question: `${s.size} saves that say "${g}" were sent to the Company Brain by hand. Send anything that says "${g}" automatically?` });
  return out.sort((a, b) => b.n - a.n);
}

/** The owner's answer to a suggestion card. */
export async function answer(key: string, yes: boolean) {
  await change((r) => {
    const [kind, ...rest] = key.split(":"); const word = rest.join(":");
    if (!yes) { if (!r.declined.includes(key)) r.declined.push(key); return; }
    if (kind === "skip" && !r.skipMeetings.includes(word)) r.skipMeetings.push(word);
    if (kind === "phrase" && !r.phrases.includes(word)) r.phrases.push(word);
  });
}
