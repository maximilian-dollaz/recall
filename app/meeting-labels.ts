// Meeting labels (Max, 17 Dec 2026): the company Recall's main job is being the team's shared source of truth for
// meetings, so every meeting says who was in it, what it was about, what was decided and who owes what.
//
// When a meeting is filed, the librarian reads it once more and writes four things onto its page:
//   attendees  the people in it (frontmatter list, and "## Who was there")
//   topics     3 to 5 subjects, short and reusable ("launch order", "fundraising") (frontmatter list, "## Subjects")
//   decisions  what was agreed ("## Decisions")
//   actions    who does what, by when if said ("## Action items")
//   next step  the one most important thing the group does next ("## Next step", first on the page)
//   speakers   "Speaker A" → a real name, only where the meeting makes it clear (introductions, names said aloud, the
//              invite, who recorded it); every such line of the transcript then carries the name (Max, 18 Dec 2026:
//              "exactly which words came from which person")
// Only what the meeting itself says: an empty list beats a guess. The Meetings view on the company side, search and
// agents (company_meetings) all read these.

import { chat, onComputer } from "./librarian.ts";

export type Action = { who: string; what: string; when?: string };
export type Labels = { attendees: string[]; topics: string[]; decisions: string[]; actions: Action[]; nextStep?: string; speakers?: Record<string, string>; talk?: Talk };
/** Work, personal (health, relationships, family, personal money, self-reflection, a friend's chat) or a mix. */
export type Talk = "work" | "personal" | "mixed";

const clean = (s: unknown, max = 120) => String(s ?? "").replace(/\s+/g, " ").replace(/^[-*•\d.)\s]+/, "").trim().slice(0, max);
const list = (v: unknown, max: number, len = 120) => [...new Set((Array.isArray(v) ? v : []).map((x) => clean(x, len)).filter(Boolean))].slice(0, max);

/** Turn the model's answer into labels, keeping only well-formed parts. */
export function parse(raw: string): Labels | null {
  let j: any; try { j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const actions = (Array.isArray(j.actions) ? j.actions : []).map((a: any) => ({ who: clean(a?.who, 60), what: clean(a?.what, 200), ...(clean(a?.when, 40) ? { when: clean(a?.when, 40) } : {}) }))
    .filter((a: Action) => a.what).slice(0, 12);
  const speakers: Record<string, string> = {};
  for (const [k, v] of Object.entries(j.speakers && typeof j.speakers === "object" ? j.speakers : {})) {
    const label = clean(k, 30), name = clean(v, 60);
    if (/^speaker\s*[a-z0-9]{1,3}$/i.test(label) && name && !/^speaker\b|unknown|unclear/i.test(name)) speakers[label] = name;
  }
  const nextStep = clean(j.next_step, 240);
  const talk = (["work", "personal", "mixed"] as const).find((t) => t === String(j.talk ?? "").toLowerCase().trim());
  return { attendees: list(j.attendees, 12, 60), topics: list(j.topics, 5, 40).map((t) => t.toLowerCase()), decisions: list(j.decisions, 8, 200), actions,
    ...(nextStep ? { nextStep } : {}), ...(Object.keys(speakers).length ? { speakers } : {}), ...(talk ? { talk } : {}) };
}

/** Read one meeting and label it. `known` are names the notetaker already gave (its "With:" line). Null when the
 *  model can't be reached or answers badly: the meeting is filed without labels and can be labelled later. */
export async function labelMeeting(title: string, text: string, known: string[] = [], recorder?: string): Promise<Labels | null> {
  // A computer's model reads about 8k tokens: a shorter slice keeps the instructions in view.
  const body = text.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n?/, "").slice(0, onComputer() ? 14_000 : 24_000);
  const prompt = `You label a meeting for a team's shared memory. Read it and answer with JSON only:
{"attendees": [names of the people in the meeting], "topics": [3 to 5 short subjects, 1 to 3 words each, lowercase, reusable across meetings], "decisions": [what was agreed, one line each], "actions": [{"who": a name, "what": the task, "when": a date or time if one was said}], "next_step": "the one most important next step for the group, one line", "speakers": {"Speaker A": "the real name of the person behind that label"}, "talk": "work" or "personal" or "mixed"}
Rules: only what the meeting itself says. Use full names when the meeting gives them. No guesses: an empty list is fine. Speaker labels like "Speaker 2" are not names.
For talk: "personal" when it is mainly private life (health, relationships, family, dating, personal money, self-reflection, a chat between friends), "work" when it is mainly about a business or project, "mixed" when both take real space.
For speakers: name a label only when the meeting makes it clear (they introduce themselves, someone addresses them by name and they answer, or only one listed person fits). Leave out any label you are unsure of.${known.length ? `\nThe notetaker lists these people: ${known.join(", ")}.` : ""}${recorder ? `\nIt was recorded by ${recorder}, who was in it.` : ""}

Meeting: ${title}

${body}${clues(text, body)}`;
  try { return parse(await chat([{ role: "user", content: prompt }], { json: true, max_tokens: 1800 })); } catch (e) { console.error(`[labels] ${title.slice(0, 60)}: ${String(e).slice(0, 160)}`); return null; }
}

/** Who-is-who clues from the whole transcript, not just the part read above: every line where a name is said, with
 *  the line before and after it (who answers to a name), so a long meeting's speakers can still be named. */
export function clues(text: string, already: string, max = 6000): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"); const take = new Set<number>();
  lines.forEach((l, i) => { if (/^(?:\[[^\]]*\]\s*)?Speaker\s*[A-Z0-9]{1,3}:/i.test(l) && /\b[A-Z][a-z]{2,}\b/.test(l.replace(/^[^:]*:/, "").replace(/^\s*\S+/, ""))) for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < lines.length) take.add(j); });
  let out = ""; for (const i of [...take].sort((a, b) => a - b)) { const l = lines[i].slice(0, 300); if (already.includes(l)) continue; if (out.length + l.length > max) break; out += l + "\n"; }
  return out ? `\n\nMore lines from later in the meeting where names come up (for naming speakers only):\n${out}` : "";
}

/** The people a notetaker named on the page ("With: Pat Lee, Sam Doe"). */
export const named = (text: string) => (text.match(/^With:\s*(.+)$/m)?.[1] ?? "").split(/,\s*/).map((x) => x.replace(/\(.*?\)/g, "").trim()).filter(Boolean).slice(0, 20);

/** Whether a page already carries labels. */
export const labelled = (md: string) => /^attendees:/m.test(md.replace(/\r\n?/g, "\n").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "");

/** A page with its labels: lists in the frontmatter, and a short block people read right under the summary. */
export function withLabels(md: string, l: Labels): string {
  md = md.replace(/\r\n?/g, "\n");
  const m = md.match(/^---\n([\s\S]*?)\n---\n?/); if (!m) return md;
  const fm = m[1].replace(/^(attendees|topics|next_step|speakers):.*(\n[ \t]*-.*|\n[ \t]+\S.*)*\n?/gm, "").replace(/\n+$/, "");
  const q = (xs: string[]) => `[${xs.map((x) => JSON.stringify(x)).join(", ")}]`;
  const sp = Object.entries(l.speakers ?? {});
  const head = `---\n${fm}\nattendees: ${q(l.attendees)}\ntopics: ${q(l.topics)}\n${l.nextStep ? `next_step: ${JSON.stringify(l.nextStep)}\n` : ""}${sp.length ? `speakers: {${sp.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")}}\n` : ""}---\n`;
  // A page labelled before is relabelled: its old blocks go first.
  let rest = md.slice(m[0].length);
  if (labelled(md)) for (const h of ["Next step", "Who was there", "Subjects", "Decisions", "Action items"]) rest = rest.replace(new RegExp(`\\n## ${h}\\n[\\s\\S]*?(?=\\n## |$)`), "");
  // Every line a known speaker said carries their name ("[00:12] Speaker B: …" → "[00:12] Pat Lee: …").
  for (const [label, name] of sp) rest = rest.replace(new RegExp(`^((?:\\[[^\\]\\n]*\\]\\s*)?)${label.replace(/\s+/g, "\\s*")}:`, "gim"), (_m, pre) => `${pre}${name}:`);
  const block = [
    l.nextStep ? `## Next step\n\n${l.nextStep}` : "",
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
