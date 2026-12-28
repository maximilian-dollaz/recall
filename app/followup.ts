// After a meeting (Max, 28 Dec 2026): a company meeting reaches everyone on the team who was in it, in their own
// library, and each person gets a ping from their own Grok with the action items that are theirs.
//
//  - Only meetings that went to the company library. Personal, unsure ("ask") and kept-out meetings stay with the
//    person who recorded them, and nobody is pinged about them.
//  - A teammate's copy is private in their library (company: false, why "copy"): the company library already has
//    the recorder's copy, so it shows once there.
//  - An action whose owner can't be told apart (no name, a name nobody on the team goes by, a first name two people
//    share) stays on the meeting page only. Nobody gets someone else's task.
//  - The ping is the person's own Grok routine (mcp.ts startRoutine). Someone without one gets nothing sent; their
//    items are on the meeting in their library.
import type { Action, Labels } from "./meeting-labels.ts";

export type Member = { pid: string; names: string[] };
const first = (n: string) => n.toLowerCase().replace(/[^a-z\s-]/g, " ").trim().split(/[\s-]+/)[0] ?? "";
const ME = new Set(["me", "i", "myself"]);

/** The teammate a name means, or undefined when nobody or more than one person goes by it. */
export function memberFor(name: string, team: Member[], recorder?: string): string | undefined {
  if (ME.has(name.trim().toLowerCase())) return recorder;
  if (name.includes("@")) return undefined;
  const f = first(name); if (f.length < 2) return undefined;
  const hits = team.filter((m) => m.names.some((n) => first(n) === f));
  return hits.length === 1 ? hits[0].pid : undefined;
}

/** Who on the team was in the meeting (the recorder first), and each one's action items. */
export function plan(lab: Pick<Labels, "attendees" | "actions">, recorder: string, team: Member[]) {
  const people = new Set<string>([recorder]);
  for (const a of lab.attendees) { const p = memberFor(a, team, recorder); if (p) people.add(p); }
  const items = new Map<string, Action[]>();
  for (const a of lab.actions) {
    const p = a.who ? memberFor(a.who, team, recorder) : undefined; if (!p) continue;
    people.add(p); // given a task in it: they were in it
    items.set(p, [...(items.get(p) ?? []), a]);
  }
  return { people: [...people], items };
}

/** The meeting as it goes into a teammate's library: private there, saying whose recording it is, their tasks first. */
export function copyFor(md: string, from: string, mine: Action[]): string {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(md); if (!m) return md;
  const fm = m[1].split("\n").filter((l) => !/^(company|company_why|copy_of|saved_by):/.test(l));
  fm.push("company: false", "company_why: copy", `copy_of: ${JSON.stringify(from)}`);
  const yours = mine.length ? `## Your action items\n\n${mine.map((a) => `- ${a.what}${a.when ? ` (${a.when})` : ""}`).join("\n")}\n\n` : "";
  return `---\n${fm.join("\n")}\n---\n\n> Recorded by ${from}, shared because you were in it.\n\n${yours}${md.slice(m[0].length).replace(/^\n+/, "")}`;
}

/** What the person's Grok routine receives. It reads the meeting itself with read_item. */
export function event(x: { id: string; title: string; date?: string; recordedBy: string; mine: Action[]; nextStep?: string; project?: string }) {
  return { event: "new_meeting", id: x.id, title: x.title, date: x.date, project: x.project, recorded_by: x.recordedBy,
    your_action_items: x.mine.map((a) => ({ what: a.what, ...(a.when ? { when: a.when } : {}) })), next_step: x.nextStep, read_with: "read_item" };
}
