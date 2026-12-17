// Meeting labels (Max, 17 Dec 2026): the company Recall's main job is being the team's shared source of truth for
// meetings, so every meeting says who was in it, what it was about, what was decided and who owes what.
//
// When a meeting is filed, the librarian reads it once more and writes four things onto its page:
//   attendees  the people in it (frontmatter list, and "## Who was there")
//   topics     3 to 5 subjects, short and reusable ("launch order", "fundraising") (frontmatter list, "## Subjects")
//   decisions  what was agreed ("## Decisions")
//   actions    who does what, by when if said ("## Action items")
// Only what the meeting itself says: an empty list beats a guess. The Meetings view on the company side, search and
// agents (company_meetings) all read these.

import { chat, onComputer } from "./librarian.ts";

export type Action = { who: string; what: string; when?: string };
export type Labels = { attendees: string[]; topics: string[]; decisions: string[]; actions: Action[] };

const clean = (s: unknown, max = 120) => String(s ?? "").replace(/\s+/g, " ").replace(/^[-*•\d.)\s]+/, "").trim().slice(0, max);
const list = (v: unknown, max: number, len = 120) => [...new Set((Array.isArray(v) ? v : []).map((x) => clean(x, len)).filter(Boolean))].slice(0, max);

/** Turn the model's answer into labels, keeping only well-formed parts. */
export function parse(raw: string): Labels | null {
  let j: any; try { j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const actions = (Array.isArray(j.actions) ? j.actions : []).map((a: any) => ({ who: clean(a?.who, 60), what: clean(a?.what, 200), ...(clean(a?.when, 40) ? { when: clean(a?.when, 40) } : {}) }))
    .filter((a: Action) => a.what).slice(0, 12);
  return { attendees: list(j.attendees, 12, 60), topics: list(j.topics, 5, 40).map((t) => t.toLowerCase()), decisions: list(j.decisions, 8, 200), actions };
}

/** Read one meeting and label it. `known` are names the notetaker already gave (its "With:" line). Null when the
 *  model can't be reached or answers badly: the meeting is filed without labels and can be labelled later. */
export async function labelMeeting(title: string, text: string, known: string[] = []): Promise<Labels | null> {
  // A computer's model reads about 8k tokens: a shorter slice keeps the instructions in view.
  const body = text.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n?/, "").slice(0, onComputer() ? 14_000 : 24_000);
  const prompt = `You label a meeting for a team's shared memory. Read it and answer with JSON only:
{"attendees": [names of the people in the meeting], "topics": [3 to 5 short subjects, 1 to 3 words each, lowercase, reusable across meetings], "decisions": [what was agreed, one line each], "actions": [{"who": a name, "what": the task, "when": a date or time if one was said}]}
Rules: only what the meeting itself says. Use full names when the meeting gives them. No guesses: an empty list is fine. Speaker labels like "Speaker 2" are not names.${known.length ? `\nThe notetaker lists these people: ${known.join(", ")}.` : ""}

Meeting: ${title}

${body}`;
  try { return parse(await chat([{ role: "user", content: prompt }], { json: true, max_tokens: 900 })); } catch (e) { console.error(`[labels] ${title.slice(0, 60)}: ${String(e).slice(0, 160)}`); return null; }
}

/** The people a notetaker named on the page ("With: Pat Lee, Sam Doe"). */
export const named = (text: string) => (text.match(/^With:\s*(.+)$/m)?.[1] ?? "").split(/,\s*/).map((x) => x.replace(/\(.*?\)/g, "").trim()).filter(Boolean).slice(0, 20);

/** Whether a page already carries labels. */
export const labelled = (md: string) => /^attendees:/m.test(md.replace(/\r\n?/g, "\n").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "");

/** A page with its labels: lists in the frontmatter, and a short block people read right under the summary. */
export function withLabels(md: string, l: Labels): string {
  md = md.replace(/\r\n?/g, "\n");
  const m = md.match(/^---\n([\s\S]*?)\n---\n?/); if (!m) return md;
  const fm = m[1].replace(/^(attendees|topics):.*(\n[ \t]*-.*)*\n?/gm, "").replace(/\n+$/, "");
  const q = (xs: string[]) => `[${xs.map((x) => JSON.stringify(x)).join(", ")}]`;
  const head = `---\n${fm}\nattendees: ${q(l.attendees)}\ntopics: ${q(l.topics)}\n---\n`;
  // A page labelled before is relabelled: its old blocks go first.
  let rest = md.slice(m[0].length);
  if (labelled(md)) for (const h of ["Who was there", "Subjects", "Decisions", "Action items"]) rest = rest.replace(new RegExp(`\\n## ${h}\\n[\\s\\S]*?(?=\\n## |$)`), "");
  const block = [
    l.attendees.length ? `## Who was there\n\n${l.attendees.join(", ")}` : "",
    l.topics.length ? `## Subjects\n\n${l.topics.join(" · ")}` : "",
    l.decisions.length ? `## Decisions\n\n${l.decisions.map((d) => `- ${d}`).join("\n")}` : "",
    l.actions.length ? `## Action items\n\n${l.actions.map((a) => `- ${a.who ? `**${a.who}:** ` : ""}${a.what}${a.when ? ` (${a.when})` : ""}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  if (!block) return head + rest;
  // Under the summary line ("> …") when there is one, else at the top.
  const sm = rest.match(/^(\s*> .+\n)/);
  rest = sm ? `${sm[1]}\n${block}\n${rest.slice(sm[1].length)}` : `\n${block}\n\n${rest.replace(/^\n+/, "")}`;
  return head + rest;
}
