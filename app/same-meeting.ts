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
// ("Zoom meeting") never matches. Two recordings by the SAME app are one call only when their words match too.

const APPS = /^meeting:(granola|otter|fathom|roam)$/;
/** Only what a notetaker sends by itself is compared; a transcript someone pasted on purpose is always kept. */
export const automatic = (source?: string) => APPS.test(source ?? "");
export const appOf = (notes?: string) => /^Meeting from ([^:]+?)(?: \(pasted\))?:/m.exec(notes ?? "")?.[1]?.trim().toLowerCase() ?? "";

const LINE = /^(?:\[[^\]\n]*\]\s*)?([^:\n]{1,60}):\s+(\S.*)$/;
const UNNAMED = /^(others?|speaker(\s*[a-z0-9]{1,3})?|system audio.*|microphone|unknown|guest)$/i;
/** The spoken part of a page (or of a notetaker's file): its words, its lines, and how many carry a real name. */
export function spoken(md: string) {
  const t = /^## Transcript[ \t]*\n([\s\S]*?)(?=^## (?!Transcript)|(?![\s\S]))/m.exec(md.replace(/\r\n?/g, "\n"))?.[1] ?? "";
  const lines = t.split("\n").map((l) => LINE.exec(l.trim())).filter(Boolean).map((m) => ({ who: m![1].trim(), text: m![2].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() }));
  return { words: t.split(/\s+/).filter(Boolean).length, lines, named: lines.length ? lines.filter((l) => !UNNAMED.test(l.who)).length / lines.length : 0 };
}

export type Match = "skip" | "fuller" | "different";
export function compare(old: { md: string; app: string }, now: { md: string; app: string }): Match {
  const a = spoken(old.md), b = spoken(now.md);
  if (old.app === now.app) {
    // One app never records a call twice for one person, so the words must agree (a teammate's copy of this recording).
    const some = b.lines.filter((l) => l.text.length >= 20).slice(0, 12); const had = a.lines.map((l) => l.text).join("\n");
    if (!some.length || some.filter((l) => had.includes(l.text)).length < some.length / 2) return "different";
  }
  if (!b.words) return "skip"; // only notes, and the call is already here
  if (b.words > a.words * 1.15) return "fuller";
  return b.words >= a.words * 0.8 && b.named >= 0.8 && a.named < 0.6 ? "fuller" : "skip";
}

/** What the person decided by hand on the old page, carried onto the page that takes its place. */
export function keepChoices(old: string, md: string): string {
  const fm = (s: string) => /^---\n([\s\S]*?)\n---/.exec(s)?.[1] ?? ""; const line = (k: string) => new RegExp(`^${k}: *(.*)$`, "m").exec(fm(old))?.[0];
  if (!fm(old) || !fm(md)) return md;
  let head = fm(md).split("\n");
  const set = (k: string, l?: string) => { if (!l) return; head = head.filter((x) => !x.startsWith(`${k}:`)); head.push(l); };
  set("saved", line("saved")); // it doesn't jump to the top as if it were new
  if (line("unplaced")) { head = head.filter((x) => !/^(project|placed):/.test(x)); set("unplaced", line("unplaced")); }
  else { set("project", line("project")); set("placed", line("placed")); }
  if (/^company_why: *hand\s*$/m.test(fm(old))) { set("company", line("company")); set("company_why", line("company_why")); }
  if (/^personal: *true\s*$/m.test(fm(old))) set("personal", "personal: true");
  return `---\n${head.join("\n")}\n---${md.slice(/^---\n[\s\S]*?\n---/.exec(md)![0].length)}`;
}
