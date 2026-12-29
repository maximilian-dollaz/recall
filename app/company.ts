// The Company Brain: what's on the team board (the default board) one item at a time (Max, 14 Dec 2026).
//
// Every item has one switch, "Company Brain". On: everyone on the team board sees it. Off: it leaves, even when
// its project is shared. It lives on the item's own page as `company: true|false` with `company_why`, so the
// person who saved it owns it, nothing is copied, and turning it off takes it away everywhere at once.
//
// What turns it on by itself:
//   said     the person's own words when saving say so ("save to Company Brain", "send this to True Nature")
//   text     the thing itself says so (a Google Doc with "Save to Company Brain" in it)
//   meeting  a real meeting about the company (Max, 16 Dec 2026: "only the ones that are True Nature related and
//            are actual meetings"): it has real notes or a transcript, AND it's filed in a company project or names
//            True Nature or one of its projects. A teammate being there isn't enough (friends and family talk too).
//            A meeting that isn't stays in the person's own Recall; its switch can still be flipped by hand.
// Nothing private ever goes: a vault save, or anything the care rule keeps, is never in the Company Brain.
//
// Getting better over time: every time someone flips the switch by hand it's written down. When the same kind
// of correction keeps happening (three meetings titled "1:1" taken out; three saves that say "for the team" put in
// by hand), the board owner gets one Clarify card proposing a rule. Yes adds the rule; No is remembered and never
// asked again. The rules live in library/company-brain.json and can be edited by hand.

import { join } from "node:path";
import { DATA as ROOT } from "./paths.ts";
import * as store from "./store.ts";

export type Why = "hand" | "said" | "text" | "meeting" | "about" | "rule";
export type Flip = { at: string; person: string; item: string; on: boolean; was: Why | "default"; title: string; meeting: boolean; notes: string };
export type Suggestion = { key: string; kind: "skip-meetings" | "phrase"; word: string; n: number; question: string };
export type Rules = {
  meetings: boolean;          // every meeting goes in
  phrases: string[];          // learned: words that send a save in, besides "save to Company Brain"
  skipMeetings: string[];     // learned: a meeting whose title has one of these words stays out
  declined: string[];         // suggestion keys someone said No to
  buckets?: boolean;          // the company side laid out in Max's buckets (buckets.ts), on once he says so
  everything?: string[];      // people whose every True Nature save goes in, not only meetings (Max, 16 Dec 2026); never photos or videos
  flips: Flip[];              // the last few hundred hand flips, newest last
};

export const FILE = join(ROOT, "library/company-brain.json");
const EMPTY: Rules = { meetings: true, phrases: [], skipMeetings: [], declined: [], flips: [], everything: [] };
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

// ── Which meetings are the company's ──────────────────────────────────────────
/** What the company is: its projects (shared on the team board or marked team) and the names they go by. */
/** `teammates`: one entry per person on the team, every name they go by (an alias account's too). */
/** `held`: projects in a bucket that never shares by itself (Ecoversity, EWOC, People): their meetings ask at most. */
export type Company = { projects: Set<string>; names: string[]; teammates?: string[][]; held?: Set<string> };
const first = (n: string) => low(n).replace(/[^a-z0-9 '-]+/g, " ").trim().split(" ")[0] ?? "";
/** Teammates besides the person who saved it, among the people in a meeting (by first name). The saver is left out
 *  under every name they go by; an email address is never a name. */
export function withTeammates(attendees: string[], c: Company, saver?: string): string[] {
  const groups = (c.teammates ?? []).map((g) => new Set(g.map(first).filter((n) => n.length > 1)));
  const me = first(saver ?? ""); const mine = groups.find((g) => g.has(me)) ?? new Set([me]);
  const others = new Set(groups.filter((g) => g !== mine).flatMap((g) => [...g]).filter((n) => !mine.has(n)));
  return attendees.filter((a) => { if (a.includes("@")) return false; const f = first(a); return !!f && !mine.has(f) && others.has(f); });
}
/** An actual meeting: notes or a transcript with some substance, not an empty notetaker record. */
export const substantive = (text: string) => text.replace(/^---\n[\s\S]*?\n---\n?/, "") // the page's own title, tags and summary don't count
  .replace(/\(no notes\)|notes unavailable/gi, "").replace(/^(#.*|>.*|Date:.*|With:.*|From .*|Meeting from .*|Saved by .*|- \S+\.(md|txt|json))$/gm, "").replace(/\s+/g, " ").trim().length >= 200;
/** A meeting about the company: filed in one of its projects, or naming True Nature or one of its projects. */
export function aboutCompany(x: { project?: string; text: string; saver?: string }, c: Company): boolean {
  if (x.project && c.projects.has(x.project)) return true;
  const t = ` ${low(x.text).replace(/[^a-z0-9]+/g, " ")} `;
  if (/ true ?nature /.test(t)) return true;
  // Only a name of two words or more counts in the text: "frequency" or "zero proof" alone are everyday words.
  return c.names.some((n) => n.includes(" ") && n !== "zero proof" && n.length >= 8 && t.includes(` ${n} `));
}
/** How strongly a text names the company: 0 not at all, 1 once in passing, 2 clearly (filed in a company project,
 *  in the title, or named twice or more). */
export function companyStrength(x: { project?: string; text: string; title?: string }, c: Company): 0 | 1 | 2 {
  if (x.project && c.projects.has(x.project)) return 2;
  const norm = (s: string) => ` ${low(s).replace(/[^a-z0-9]+/g, " ")} `;
  // Each mention counts once: a name listed twice, or "wellness lounge" inside "frequency wellness lounge", is one mention.
  const names = [...new Set(["true nature", "truenature", ...c.names.filter((n) => n.includes(" ") && n !== "zero proof" && n.length >= 8)])].sort((a, b) => b.length - a.length);
  const count = (s: string) => { let t = norm(s), k = 0; for (const n of names) { const parts = t.split(` ${n} `); k += parts.length - 1; t = parts.join(" \u0000 "); } return k; };
  if (x.title && count(x.title) > 0) return 2;
  const k = count(x.text); return k >= 2 ? 2 : k === 1 ? 1 : 0;
}
/** The rules' verdict on a real meeting (Max, 26 Dec 2026: "if the sorting has questions about whether something
 *  should go into the company library, it should filter through Clarify"):
 *    in   clearly the company's: filed in a company project, True Nature in its title or named twice or more, or a
 *         teammate was in it and it names True Nature
 *    ask  unsure: True Nature named once in passing, or a teammate was in it but it never names True Nature (a team
 *         meeting that never says the name, or two teammates talking about life). It stays private until answered.
 *    out  filed in a project outside the company (another of the person's businesses), read as personal, or not a
 *         real meeting: stays in the person's own Recall, no question.
 *  A work meeting nobody placed in a project, that names no company and has no teammate, is a doubt too, so it asks
 *  (Max, 28 Dec 2026: any doubt about the company library asks in Clarify). */
export type Verdict = "in" | "ask" | "out";
export function meetingVerdict(x: { title: string; text: string; project?: string; saver?: string; shelf?: string; attendees?: string[] }, r: Rules, c?: Company): Verdict {
  if (x.shelf === "personal") return "out"; // the librarian read it as personal
  if (!c || !r.meetings || skipped(x.title, r) || !substantive(x.text)) return "out";
  const strength = companyStrength(x, c); const team = withTeammates(x.attendees ?? [], c, x.saver).length > 0;
  // Filed in Ecoversity, EWOC or People: never shared by itself (Max, 28 Dec 2026). Naming True Nature or a teammate
  // being in it makes it a question; otherwise it stays theirs.
  if (x.project && c.held?.has(x.project)) return strength > 0 || team ? "ask" : "out";
  if (strength === 2 || (team && strength === 1)) return "in";
  if (team || strength === 1) return "ask";
  return x.project ? "out" : "ask"; // placed in a project that isn't the company's: theirs. Placed nowhere: ask.
}
/** Whether a meeting goes in by the rules (no hand flip). Without the company's facts, nothing goes in by itself. */
export function meetingIn(x: { title: string; text: string; project?: string; saver?: string; shelf?: string; attendees?: string[] }, r: Rules, c?: Company): boolean {
  if (x.shelf === "personal") return false; // the librarian read it as personal (a chat about eye drops in a "Frequency" slot)
  return meetingVerdict(x, r, c) === "in"; // unsure ones wait in Clarify, private until answered
}

/** A save that isn't a meeting, for someone whose True Nature saves all go in: about the company, and not a picture. */
export function itemIn(x: { kind: string; text: string; project?: string; shelf?: string }, c?: Company): boolean {
  if (!c || x.shelf === "personal" || x.kind === "image" || x.kind === "video") return false;
  if (x.project && c.held?.has(x.project)) return false; // Ecoversity, EWOC, People never share by themselves
  return aboutCompany({ project: x.project, text: x.text }, c);
}
/** The rules' answer for one item nobody switched by hand: a meeting by the meeting rule, anything else only for the
 *  people whose every True Nature save goes in. */
export function judge(x: { person: string; kind: string; title: string; text: string; project?: string; shelf?: string; tags?: string[]; notes?: string; attendees?: string[]; saver?: string }, r: Rules, c?: Company): boolean {
  if (isMeeting(x)) return meetingIn({ title: x.title, text: x.text, project: x.project, shelf: x.shelf, attendees: x.attendees, saver: x.saver }, r, c);
  return !!r.everything?.includes(x.person) && itemIn(x, c);
}

/** At filing: should this go to the Company Brain, and why. `notes` is what the person said, `body` the thing itself.
 *  A meeting the rules keep out comes back "kept-out", so the page says so and nobody has to judge it again. */
export function decide(x: { notes: string; body: string; meeting: boolean; title: string; private: boolean; project?: string; saver?: string; shelf?: string; person?: string; kind?: string; attendees?: string[]; talk?: "work" | "personal" | "mixed" }, r = rules(), c?: Company): Why | "kept-out" | "ask" | "personal" | null {
  if (x.private) return null;
  if (asks(x.notes, r)) return "said";
  if (asks(x.body.slice(0, 200_000), r)) return "text";
  // Personal meetings and notes stay out of the company library, for everyone, by every path (Max, 26 Dec 2026).
  if (x.meeting && x.talk === "personal") return "personal";
  if (x.meeting && x.talk === "mixed") { const v = meetingVerdict({ title: x.title, text: `${x.notes}\n${x.body}`, project: x.project, saver: x.saver, shelf: x.shelf, attendees: x.attendees }, r, c); return v === "out" ? "kept-out" : "ask"; }
  if (x.meeting) { const v = meetingVerdict({ title: x.title, text: `${x.notes}\n${x.body}`, project: x.project, saver: x.saver, shelf: x.shelf, attendees: x.attendees }, r, c); return v === "in" ? "meeting" : v === "ask" ? "ask" : "kept-out"; }
  if (x.person && r.everything?.includes(x.person) && itemIn({ kind: x.kind ?? "", text: `${x.title}\n${x.notes}\n${x.body.slice(0, 20_000)}`, project: x.project, shelf: x.shelf }, c)) return "about";
  return null;
}

/** An item as read from its page: on, off, or not set. Not set: a meeting is judged by the rules (`judge` reads its
 *  page only then); anything else is off. */
export function isOn(it: { company?: boolean; tags?: string[]; notes?: string; title: string }, r = rules(), judge?: () => boolean): boolean {
  if (typeof it.company === "boolean") return it.company;
  return !!judge && judge();
}
export const isMeeting = (it: { tags?: string[]; notes?: string }) => (it.tags ?? []).includes("meeting") || /^Meeting from \S/.test(it.notes ?? "");

/** Set the switch on a page's markdown (frontmatter `company` and `company_why`). */
export function mark(md: string, on: boolean, why: Why | "personal"): string {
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
