// Find, as a conversation (Max, 21 Dec 2026): "it should basically be like talking with Claude and having Claude find
// something". Its only job is finding: Claude searches the person's library the way a person would (try words, read
// what looks close, try again), then shows what it found, with a few lines on why each one fits. A follow-up refines
// the same hunt. Nothing is changed in the library from here.
//
// Like a root system: many thin searches spread out, and only what feeds the question is drawn back up.
// Private (on-device) items never go to Claude, the same rule as agents (mcp.ts).

import "./config.ts";
import * as usage from "./usage.ts";

const KEY = process.env.ANTHROPIC_API_KEY ?? "";
const API = process.env.FINDER_API_URL ?? "https://api.anthropic.com"; // the QA twin points this at qa/fake-model.ts
export const FINDER_MODEL = process.env.FINDER_MODEL ?? "claude-haiku-5-5";
const EFFORT = process.env.FINDER_EFFORT ?? "low"; // quick turns; raise if answers need more digging
const MAX_STEPS = 8;

export type Hit = { id: string; title: string; snippet?: string; thumb?: string; local?: boolean; saved?: string; kind?: string };
export type Deps = {
  search: (q: string, deeper?: boolean) => Promise<Hit[]>;
  read: (id: string) => Promise<{ title: string; markdown?: string; summary?: string; tags?: string[]; files?: string[]; url?: string; saved?: string; project?: string; projectName?: string } | null>;
  projects: () => Promise<{ id: string; name: string; count?: number }[]>;
  projectItems: (id: string) => Promise<Hit[]>;
};
export type Turn = { role: "user" | "assistant"; content: string };
export type Found = { id: string; title: string; why: string; snippet?: string; thumb?: string; kind?: string; saved?: string };
export type Event = { step: string } | { done: true; answer: string; items: Found[] } | { error: string };

const SYSTEM = `You are Find, inside Recall: the person's own library of everything they saved (notes, voice notes, meeting transcripts, photos, links, documents), sorted into projects.
Your only job is to find things in it for them and hand them back. You don't do other tasks, and you never change the library.

How to search:
- Search several ways before you answer: their words, then synonyms, people, places, project names, the likely title. A broad question needs several searches and usually several kinds of results (a meeting, a voice note, a photo, a doc).
- Read an item when you need to be sure it fits or to quote what it says. Don't guess what an item says from its title.
- Browse a project when the question is about one.
- Follow-ups refine the same hunt: "the other one", "only meetings", "older" refer to what you showed before.
- When they ask for one kind ("only voice notes", "photos"), show only items of that kind (each search result says its kind).
- Don't say there's nothing more until you've tried at least three different searches with deeper set, plus the likely project. Usually there is more: show it.
- Never claim how much exists ("only one", "little else", "no others"): you see a slice, not the whole library. Say what you found; they can always ask you to keep looking.
- It's one continuous hunt. When they say it's not what they meant ("not that", "keep looking", "something else", "no, the one where…"), don't show those items again: think about what they likely mean instead, search new words, read candidates, look in other projects or kinds, and show only new finds. If you've truly run out, say what you tried and ask one short question that would help.
- Never comment on or correct your earlier replies; just answer the newest ask.

When you have it, call show_results once: a short answer in plain words (one to four sentences, quote their own words when that helps), then the items, best first, each with one line on why it fits. Show only items you actually found with the tools, by their exact id. If nothing fits, say so plainly and suggest what they could try; show_results with no items.`;

const TOOLS = [
  { name: "search_library", description: "Search the person's library by meaning and by keyword. Returns up to 30 items: id, title, kind, when saved, a snippet; items already shown in this conversation are marked. Set deeper to dig past the top matches.", input_schema: { type: "object", properties: { query: { type: "string", description: "What to look for: words, a name, a topic, a phrase they might have said." }, deeper: { type: "boolean", description: "true to go further down the list of matches (for \"keep looking\")." } }, required: ["query"], additionalProperties: false } },
  { name: "read_item", description: "Read one item in full (its text, transcript, notes, tags, project).", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } },
  { name: "list_projects", description: "The person's projects, with how many items each holds.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "project_items", description: "Everything in one project: id, title, kind, when saved.", input_schema: { type: "object", properties: { project: { type: "string", description: "The project's id or name." } }, required: ["project"], additionalProperties: false } },
  { name: "show_results", description: "Finish: show the person your answer and the items you found. Call once, last.", input_schema: { type: "object", properties: {
    items: { type: "array", description: "The items you found, best first, by their exact ids. Put them here, never inside answer.", items: { type: "object", properties: { id: { type: "string" }, why: { type: "string", description: "One short line on why it fits." } }, required: ["id", "why"], additionalProperties: false } },
    answer: { type: "string", description: "One to four plain sentences, words only: no ids, lists or tags." },
  }, required: ["items", "answer"], additionalProperties: false } },
];

// Smaller models sometimes write show_results out as text, in loose shapes seen on Haiku (21 Dec 2026):
// <parameter name="items">[json] with no closing tag, or <answer>…</answer><items><item><id>…</id><why>…</why></item></items>.
// Read the answer and items back out of any of these, and never show the markup itself.
const TAG = /<\/?(?:antml:)?(?:parameter|invoke|function_calls|answer|items|item|id|why)\b[^>]*>/i;
export const looksLikeMarkup = (t: string) => TAG.test(t) || /\bshow_results\b/.test(t);
export function typedShow(t: string): { answer: string; items: { id: string; why?: string }[] } | null {
  if (!looksLikeMarkup(t)) return null;
  const strip = (x: string) => x.replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  const answerParam = t.match(/<(?:antml:)?parameter name="answer">([\s\S]*?)(?:<\/(?:antml:)?parameter>|<(?:antml:)?parameter\b|$)/)?.[1];
  const answerTag = t.match(/<answer>([\s\S]*?)<\/answer>/)?.[1];
  const before = t.slice(0, t.search(TAG) < 0 ? t.length : t.search(TAG)).replace(/show_results/g, "");
  const answer = strip(answerParam ?? (before.trim() ? before : answerTag ?? ""));
  let items: { id: string; why?: string }[] = [];
  const rawItems = t.match(/<(?:antml:)?parameter name="items">([\s\S]*?)(?:<\/(?:antml:)?parameter>|$)/)?.[1] ?? t;
  const arr = rawItems.slice(rawItems.indexOf("["), rawItems.lastIndexOf("]") + 1);
  if (arr.startsWith("[")) { try { const v = JSON.parse(arr); if (Array.isArray(v)) items = v.filter((x) => x && typeof x.id === "string").map((x) => ({ id: x.id, why: typeof x.why === "string" ? x.why : "" })); } catch {} }
  if (!items.length) for (const m of t.matchAll(/<item>([\s\S]*?)(?:<\/item>|$)/g)) {
    const id = m[1].match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim(); const why = m[1].match(/<why>([\s\S]*?)<\/why>/)?.[1]?.trim();
    if (id) items.push({ id, why: why ?? "" });
  }
  if (!answer && !items.length) return null;
  return { answer: answer || "Here's what I found.", items };
}
const RESULT_SCHEMA = { type: "object", properties: { answer: { type: "string" }, items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, why: { type: "string" } }, required: ["id", "why"], additionalProperties: false } } }, required: ["answer", "items"], additionalProperties: false };

// The whole conversation goes to Claude, so "keep looking" knows everything already said and shown. A very long one
// keeps its first question (what they were after) and the latest turns.
const KEEP = 40;
export function keepThread(turns: Turn[]): { role: "user" | "assistant"; content: string }[] {
  const all = turns.map((t) => ({ role: t.role, content: t.content }));
  if (all.length <= KEEP) return all;
  let tail = all.slice(-KEEP); while (tail.length && tail[0].role !== "user") tail = tail.slice(1);
  const first = all.find((t) => t.role === "user");
  if (first && tail[0]) tail[0] = { role: "user", content: `(This search began with: "${first.content.slice(0, 500)}")\n\n${tail[0].content}` };
  return tail;
}

const KIND: Record<string, string> = { image: "photo", document: "document", voice: "voice note", note: "note", link: "link", video: "video" };

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + `\n[… ${s.length - n} more characters]` : s);

/** One conversational find. `say` gets progress steps and the final result as they happen. */
export async function converse(turns: Turn[], deps: Deps, say: (e: Event) => void): Promise<void> {
  if (!KEY && !process.env.FINDER_API_URL) return say({ error: "Find needs a Claude key on this Recall." });
  const seen = new Map<string, Hit>(); // everything the tools returned, by id: what may be shown
  const remember = (h: Hit) => { if (!h.local && !seen.has(h.id)) seen.set(h.id, h); };
  const messages: any[] = keepThread(turns);
  // what earlier answers showed (their "Shown: … [id]" lines), so keep-looking can put new finds first
  const shownBefore = new Set(turns.filter((t) => t.role === "assistant").flatMap((t) => [...t.content.matchAll(/\[([^\]\s]+)\]/g)].map((m) => m[1])));
  if (!messages.length || messages[0].role !== "user" || messages.at(-1).role !== "user") return say({ error: "Ask something to find." });

  const run = async (name: string, input: any): Promise<string> => {
    if (name === "search_library") {
      const q = String(input.query ?? "").slice(0, 200); say({ step: `Searching “${q}”` });
      const all = (await deps.search(q, !!input.deeper)).filter((h) => !h.local);
      const hits = [...all.filter((h) => !shownBefore.has(h.id)), ...all.filter((h) => shownBefore.has(h.id))].slice(0, 30); hits.forEach(remember); // new finds first
      return hits.length ? hits.map((h) => `- [${h.id}] ${h.title} (${[KIND[h.kind ?? ""] ?? h.kind, h.saved].filter(Boolean).join(", ") || "item"})${shownBefore.has(h.id) ? " [already shown]" : ""}${h.snippet ? `: ${h.snippet.replace(/\s+/g, " ").slice(0, 220)}` : ""}`).join("\n") : "Nothing found for that.";
    }
    if (name === "read_item") {
      const id = String(input.id ?? ""); if (id.startsWith("vault:")) return "That item is private to this device; it can't be read here.";
      const it = await deps.read(id); if (!it) return "No item with that id.";
      say({ step: `Reading “${it.title}”` });
      remember({ id, title: it.title, snippet: it.summary, saved: it.saved });
      return clip([`# ${it.title}`, it.saved ? `Saved ${it.saved}` : "", it.projectName ? `Project: ${it.projectName}` : "", it.tags?.length ? `Tags: ${it.tags.join(", ")}` : "", it.url ?? "", it.summary ?? "", it.markdown ?? ""].filter(Boolean).join("\n"), 12000);
    }
    if (name === "list_projects") {
      say({ step: "Looking at your projects" });
      return (await deps.projects()).map((p) => `- [${p.id}] ${p.name}${p.count != null ? ` (${p.count})` : ""}`).join("\n") || "No projects yet.";
    }
    if (name === "project_items") {
      const want = String(input.project ?? "").toLowerCase(); const all = await deps.projects();
      const p = all.find((x) => x.id === want || x.name.toLowerCase() === want) ?? all.find((x) => x.name.toLowerCase().includes(want)); if (!p) return "No project by that name.";
      say({ step: `Opening ${p.name}` });
      const items = (await deps.projectItems(p.id)).filter((h) => !h.local); items.forEach(remember);
      return items.map((h) => `- [${h.id}] ${h.title}${h.kind ? ` (${h.kind}` : " ("}${h.saved ? `, ${h.saved}` : ""})${h.snippet ? `: ${h.snippet.replace(/\s+/g, " ").slice(0, 160)}` : ""}`).join("\n") || "That project is empty.";
    }
    return "Unknown tool.";
  };

  const finish = (answer: string, picks: { id: string; why?: string }[]) => {
    const items = picks.flatMap((p) => { const h = seen.get(p.id); return h ? [{ id: h.id, title: h.title, why: String(p.why ?? ""), snippet: h.snippet, thumb: h.thumb, kind: h.kind, saved: h.saved }] : []; });
    say({ done: true, answer: answer.replace(new RegExp(TAG.source, "gi"), " ").replace(/[ \t]{2,}/g, " ").trim(), items: [...new Map(items.map((i) => [i.id, i])).values()] });
  };

  let searched = false; // a find always looks before it answers
  const call = async (body: any): Promise<any | null> => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${API}/v1/messages`, { method: "POST", signal: AbortSignal.timeout(120_000), headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" }, body: JSON.stringify(body) });
      if ((res.status === 429 || res.status >= 500) && attempt < 2) { await Bun.sleep(1500 * (attempt + 1)); continue; }
      if (!res.ok) { console.error(`[find] ${res.status}: ${(await res.text()).slice(0, 300)}`); return null; }
      const d = await res.json(); await usage.record(FINDER_MODEL, d.usage); return d;
    }
  };
  say({ step: "Thinking where to look" });
  for (let step = 0; step < MAX_STEPS; step++) {
    const last = step === MAX_STEPS - 1;
    const body: any = { model: FINDER_MODEL, max_tokens: 16000, system: SYSTEM, tools: TOOLS, tool_choice: { type: "auto" }, messages, output_config: { effort: EFFORT } };
    if (last) messages.push({ role: "user", content: "Time to show what you have: call show_results now." });
    const d = await call(body);
    if (!d) return say({ error: "Find couldn't reach Claude just now. Try again." });
    if (d.stop_reason === "refusal") return say({ error: "Claude wouldn't search for that one." });
    const content: any[] = d.content ?? [];
    messages.push({ role: "assistant", content });
    const calls = content.filter((c) => c.type === "tool_use");
    const show = calls.find((c) => c.name === "show_results");
    if (show && !searched && !last) { // it may only show what it found this time, so it looks first
      searched = true;
      messages.push({ role: "user", content: calls.map((c) => ({ type: "tool_result", tool_use_id: c.id, content: "Not yet: search the library with the tools first (only items found with them can be shown), then call show_results.", is_error: true })) });
      continue;
    }
    if (show || !calls.length) {
      const text = show ? String(show.input?.answer ?? "") : content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
      const given = show && Array.isArray(show.input?.items) ? show.input.items.filter((x: any) => x && typeof x.id === "string") : [];
      if (!show && !searched && !last) { searched = true; messages.push({ role: "user", content: "Search the library with the tools before you answer; don't answer from memory. Then call show_results." }); continue; }
      // Haiku sometimes writes the item list into the text (or the answer) as markup: read it back out.
      const typed = typedShow(text);
      if (given.length) return finish(typed?.answer ?? text, given);
      if (typed?.items.length) return finish(typed.answer, typed.items);
      if (show && !looksLikeMarkup(text)) return finish(text, []); // a clean "nothing fits"
      if (show) messages.push({ role: "user", content: calls.map((c) => ({ type: "tool_result", tool_use_id: c.id, content: "Shown." })) });
      // No usable result list: ask once more for just the result, as JSON that must fit the schema.
      const fin = await call({ model: FINDER_MODEL, max_tokens: 4000, system: SYSTEM, tools: TOOLS, tool_choice: { type: "none" },
        messages: [...messages, { role: "user", content: "Give the final result now: a short answer and the items you found (exact ids from the tools), best first." }],
        output_config: { effort: EFFORT, format: { type: "json_schema", schema: RESULT_SCHEMA } } });
      try { const v = JSON.parse((fin?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("")); if (typeof v?.answer === "string" && Array.isArray(v.items)) return finish(v.answer, v.items); } catch {}
      // answered in words: show those (never markup), with what it looked at
      return finish(typed?.answer ?? (looksLikeMarkup(text) ? "Here's what I found." : text || "I couldn't find it."), [...seen.values()].slice(0, 6).map((h) => ({ id: h.id, why: "" })));
    }
    searched = true;
    const results = await Promise.all(calls.map(async (c) => {
      try { return { type: "tool_result", tool_use_id: c.id, content: await run(c.name, c.input ?? {}) }; }
      catch (e) { return { type: "tool_result", tool_use_id: c.id, content: `Failed: ${(e as Error).message}`, is_error: true }; }
    }));
    messages.push({ role: "user", content: results });
  }
  finish("Here's what I found so far.", [...seen.values()].slice(0, 6).map((h) => ({ id: h.id, why: "" })));
}
