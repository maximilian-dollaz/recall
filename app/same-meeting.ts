// One call, one page (29 Dec 2026). The same call often reaches one person twice: their Granola and their Roam both
// recorded it, or a teammate's recording already put a copy in their library. Before a meeting that a notetaker sent
// is read by the AI (so a repeat costs nothing), it's compared with what this library already holds:
//
//   skip       Recall already has this call, as full or fuller: nothing new is made.
//   fuller     the new recording has more of the call, or has names where the old one says "Others": it takes the old
//              page's place. The page keeps its address, its project and every choice made by hand.
//   different  not the same call after all (two sessions with one title on one day): both are kept.
//
// "The same call" means the same title on the same day (board.ts meetingKey). No date or a notetaker's default title
// ("Zoom meeting") never matches. The words must agree too: two different calls under one title on one day (Granola had
// the morning one, Roam the afternoon one) share almost no phrases, and both are kept.

const APPS = /^meeting:(granola|otter|fathom|roam)$/;
/** Only what a notetaker sends by itself is compared; a transcript someone pasted on purpose is always kept. */
export const automatic = (source?: string) => APPS.test(source ?? "");
/** Held more than three days ago: part of someone's history, not news. No date counts as news. */
export const past = (day?: string, now = Date.now()) => !!day && now - Date.parse(day) >= 3 * 864e5;
/** A call a notetaker sent on its own from someone's history: filed and findable, but it starts nothing. */
export const pastCall = (source?: string, notes?: string, now = Date.now()) => automatic(source) && past(/\((\d{4}-\d{2}-\d{2})\)\.?\s*$/.exec(notes ?? "")?.[1], now);
export const appOf = (notes?: string) => /^Meeting from ([^:]+?)(?: \(pasted\))?:/m.exec(notes ?? "")?.[1]?.trim().toLowerCase() ?? "";

const LINE = /^(?:\[[^\]\n]*\]\s*)?([^:\n]{1,60}):\s+(\S.*)$/;
const UNNAMED = /^(others?|speaker(\s*[a-z0-9]{1,3})?|system audio.*|microphone|unknown|guest)$/i;
/** The spoken part of a page (or of a notetaker's file): its words, its lines, and how many carry a real name. */
export function spoken(md: string) {
  const t = /^## Transcript[ \t]*\n([\s\S]*?)(?=^## (?!Transcript)|(?![\s\S]))/m.exec(md.replace(/\r\n?/g, "\n"))?.[1] ?? "";
  const lines = t.split("\n").map((l) => LINE.exec(l.trim())).filter(Boolean).map((m) => ({ who: m![1].trim(), text: m![2].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() }));
  return { words: t.split(/\s+/).filter(Boolean).length, lines, named: lines.length ? lines.filter((l) => !UNNAMED.test(l.who)).length / lines.length : 0 };
}

/** Every four words in a row that were said, without names and times. */
function phrases(md: string): Set<string> {
  const t = /^## Transcript[ \t]*\n([\s\S]*?)(?=^## (?!Transcript)|(?![\s\S]))/m.exec(md.replace(/\r\n?/g, "\n"))?.[1] ?? "";
  const w = t.replace(/^\s*\[[^\]\n]*\]\s*/gm, "").replace(/^[^:\n]{1,60}:\s+/gm, "").toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const out = new Set<string>(); for (let i = 0; i + 4 <= w.length; i++) out.add(w.slice(i, i + 4).join(" ")); return out;
}
/** Two transcripts that can't be the same call. Two apps hear the same words a little differently, yet a good part of
 *  their phrases agree; two different calls share hardly any. Too few words to tell: false, the title and day decide. */
export function otherCall(a: string, b: string): boolean {
  let [small, big] = [phrases(a), phrases(b)]; if (small.size > big.size) [small, big] = [big, small];
  if (small.size < 20) return false;
  let hits = 0; for (const p of small) if (big.has(p)) hits++;
  return hits < small.size * 0.08;
}

/** Filed without its content: Granola's "not written up yet" sentence, its list of meetings still on, or an error from its
 *  rate limit (the first syncs, 14 Dec 2026) stands where the notes go. */
export const unfinished = (md: string) => !spoken(md).words && /^\(notes unavailable: |^No summary yet\. This meeting is still being recorded|^<upcoming_meetings\b/m.test(md);

export type Match = "skip" | "fuller" | "different";
export function compare(old: { md: string; app: string }, now: { md: string; app: string }): Match {
  const a = spoken(old.md), b = spoken(now.md);
  if (otherCall(old.md, now.md)) return "different";
  if (unfinished(old.md) && !unfinished(now.md)) return "fuller"; // the old page was filed before the call was written up
  if (old.app === now.app) {
    // One app never records a call twice for one person, so the words must agree (a teammate's copy of this recording).
    // With no transcript, the same notes are the same recording.
    const notes = /^## Notes[ \t]*\n+([\s\S]*)/m.exec(now.md)?.[1]?.trim() ?? "";
    if (!b.words && notes.length >= 20 && old.md.includes(notes)) return "skip";
    const some = b.lines.filter((l) => l.text.length >= 20).slice(0, 12); const had = a.lines.map((l) => l.text).join("\n");
    if (!some.length || some.filter((l) => had.includes(l.text)).length < some.length / 2) return "different";
  }
  if (!b.words) return "skip"; // only notes, and the call is already here
  if (b.words > a.words * 1.15) return "fuller";
  return b.words >= a.words * 0.8 && b.named >= 0.8 && a.named < 0.6 ? "fuller" : "skip";
}

/** What the person typed themselves on a page (after the notetaker's own "Meeting from ..." line). */
export const ownWords = (md: string) => (/^## Why I saved this[ \t]*\n+([\s\S]*?)(?=\n+## (?:Attached|Content|Pieces)\b|(?![\s\S]))/m.exec(md)?.[1] ?? "").replace(/^Meeting from .*$/m, "").trim();

/** What the person decided by hand on the old page, carried onto the page that takes its place. */
export function keepChoices(old: string, md: string): string {
  const fm = (s: string) => /^---\n([\s\S]*?)\n---/.exec(s)?.[1] ?? ""; const line = (k: string) => new RegExp(`^${k}: *(.*)$`, "m").exec(fm(old))?.[0];
  if (!fm(old) || !fm(md)) return md;
  let head = fm(md).split("\n");
  const set = (k: string, l?: string) => { if (!l) return; head = head.filter((x) => !x.startsWith(`${k}:`)); head.push(l); };
  set("saved", line("saved")); // it doesn't jump to the top as if it were new
  set("state", line("state")); set("thought", line("thought")); // done, parked, a kind of thought: set in the item view
  if (line("unplaced")) { head = head.filter((x) => !/^(project|placed):/.test(x)); set("unplaced", line("unplaced")); }
  else { set("project", line("project")); set("placed", line("placed")); }
  if (/^company_why: *hand\s*$/m.test(fm(old))) { set("company", line("company")); set("company_why", line("company_why")); }
  if (/^personal: *true\s*$/m.test(fm(old))) set("personal", "personal: true");
  return `---\n${head.join("\n")}\n---${md.slice(/^---\n[\s\S]*?\n---/.exec(md)![0].length)}`;
}
