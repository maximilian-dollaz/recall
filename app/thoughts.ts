// Kinds of thought: a lens on every note (Max, 16 Dec 2026). Found by reading all 279 of Max's Memoket voice notes:
// the same thought comes in different voices (about him, about the world, a rule for him, phrased for others), and
// these ten are the ones that actually occur. A note has one main kind; photos, links and meetings have none.
// It never decides where a note lives (that's the area and project); it lets any project be read one kind at a time.

import { chat } from "./librarian.ts";

export const THOUGHTS = [
  ["realization", "Realization", "a shift in how the owner sees themself (\"I just saw it\"), including a lesson learned"],
  ["insight", "Insight", "how something works: people, business, AI, the mind, including what they learned from a book or talk"],
  ["revelation", "Revelation", "something received: a sign, a word from God, a meditation, a prayer, a dream"],
  ["intention", "Intention", "who they choose to be: \"I am…\" affirmations and the rules they live by"],
  ["vision", "Vision", "the future they see, bigger than one idea"],
  ["idea", "Idea", "something to make: a product, event, content or design"],
  ["question", "Question", "something still open, often weighing two paths"],
  ["decision", "Decision and plan", "a choice made, and the steps to carry it out"],
  ["progress", "Progress", "what happened and what moved: a day recap, a debrief, an experiment's result"],
  ["message", "Message", "a thought phrased for other people: a post, a talk or a story"],
] as const;
export type Thought = (typeof THOUGHTS)[number][0];
const IDS = new Set<string>(THOUGHTS.map((t) => t[0]));
export const isThought = (x: unknown): x is Thought => typeof x === "string" && IDS.has(x);
export const RULE = `"thought": the main kind of thought in the owner's own words, one of: ${THOUGHTS.map(([id, , d]) => `${id} (${d})`).join("; ")}. Omit for a photo, a link, a document someone else wrote, or a recorded conversation between several people.`;

/** Many notes at once (for notes saved before kinds existed): index → kind or null. Returns the kinds, and which notes
 *  the model actually answered for (a reply that didn't parse answers none, so those are tried again later). */
export async function classify(notes: { id: string; title: string; text: string }[], taught: { title: string; kind: string }[] = []): Promise<{ kinds: Record<string, Thought>; answered: string[] }> {
  if (!notes.length) return { kinds: {}, answered: [] };
  const raw = await chat([{ role: "user", content: `For each note from one person's library, name its main kind of thought.

${RULE.replace(/^"thought": /, "Kinds: ")}
${taught.length ? `\nThe owner labelled these by hand. Follow how they see things:\n${taught.slice(-25).map((t) => `- "${t.title}" is a ${t.kind}`).join("\n")}\n` : ""}
Notes:
${notes.map((n, i) => `### ${i + 1}\n${n.title}\n${n.text.slice(0, 700)}`).join("\n\n")}

Reply with JSON only, one entry per note number: {"1": "<kind id or null>", "2": ..., ...}` }], { json: true, max_tokens: 4000 });
  let d: any = {}; try { d = JSON.parse(raw); } catch { try { d = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? ""); } catch { console.error(`[thoughts] unreadable answer: ${raw.slice(0, 160)}`); return { kinds: {}, answered: [] }; } }
  const kinds: Record<string, Thought> = {}, answered: string[] = [];
  notes.forEach((n, i) => { const v = d[String(i + 1)]; if (v === undefined) return; answered.push(n.id); if (isThought(v)) kinds[n.id] = v; });
  return { kinds, answered };
}
