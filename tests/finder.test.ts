// Find's chat (finder.ts) with a scripted model: it must search before it answers, and a show_results written out as
// text (smaller models do this) still shows the items instead of raw markup.
import { test, expect, beforeAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.RECALL_DATA ??= mkdtempSync(join(tmpdir(), "recall-finder-"));
process.env.FINDER_API_URL = "http://finder.test";
let finder: typeof import("../app/finder.ts");
beforeAll(async () => { finder = await import("../app/finder.ts"); });

const deps = {
  search: async (q: string) => [{ id: "notes/oats", title: "Overnight oats", snippet: `about ${q}` }],
  read: async () => null, projects: async () => [], projectItems: async () => [],
};
function script(replies: any[]) {
  const sent: any[] = []; const real = globalThis.fetch;
  globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return Response.json({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: replies.shift() }); }) as any;
  return { sent, restore: () => { globalThis.fetch = real; } };
}
async function ask(q: string) { const ev: any[] = []; await finder.converse([{ role: "user", content: q }], deps as any, (e) => ev.push(e)); return ev.find((e) => e.done || e.error); }

test("an answer from memory is sent back to search first", async () => {
  const s = script([
    [{ type: "text", text: "You like oats." }],
    [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "breakfast" } }],
    [{ type: "tool_use", id: "t2", name: "show_results", input: { answer: "Your oats recipe.", items: [{ id: "notes/oats", why: "breakfast" }] } }],
  ]);
  try {
    const done = await ask("what do I eat for breakfast");
    expect(done.answer).toBe("Your oats recipe."); expect(done.items.map((i: any) => i.id)).toEqual(["notes/oats"]);
    expect(JSON.stringify(s.sent[1].messages)).toContain("don't answer from memory");
  } finally { s.restore(); }
});

test("show_results written out as text still shows the items, never the markup", async () => {
  const typed = `<parameter name="answer">Your oats recipe.</parameter>\n<parameter name="items">[{"id":"notes/oats","why":"breakfast"}]</parameter>`;
  const s = script([
    [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "oats" } }],
    [{ type: "text", text: typed }],
  ]);
  try {
    const done = await ask("oats");
    expect(done.answer).toBe("Your oats recipe."); expect(done.items.map((i: any) => i.id)).toEqual(["notes/oats"]);
  } finally { s.restore(); }
});

test("Haiku's loose shapes from the Mac test read back as cards (no closing tag; <items><item> XML)", () => {
  const a = finder.typedShow(`You decided to merge the funnels.</answer>\n<parameter name="items">[{"id":"notes/oats","why":"the decision"}]`);
  expect(a).toEqual({ answer: "You decided to merge the funnels.", items: [{ id: "notes/oats", why: "the decision" }] });
  const b = finder.typedShow(`Four voice notes about training.</answer><answer>items</answer><items><item><id>voice/run</id><why>morning run</why></item><item><id>voice/lift</id><why>lifting</why></item></items>`);
  expect(b).toEqual({ answer: "Four voice notes about training.", items: [{ id: "voice/run", why: "morning run" }, { id: "voice/lift", why: "lifting" }] });
});

test("show_results with the list stuffed into answer (seen on Haiku) still shows cards and clean words", async () => {
  for (const answer of [
    `Your oats recipe.</answer><answer></answer><items><item><id>notes/oats</id><why>breakfast</why></item></items>`,
    `Your oats recipe.</answer>\n<parameter name="items">[{"id":"notes/oats","why":"breakfast"}]`,
  ]) {
    const s = script([
      [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "oats" } }],
      [{ type: "tool_use", id: "t2", name: "show_results", input: { items: [], answer } }],
    ]);
    try {
      const done = await ask("oats");
      expect(done.answer).toBe("Your oats recipe."); expect(done.items.map((i: any) => i.id)).toEqual(["notes/oats"]);
    } finally { s.restore(); }
  }
});

test("show_results with markup but no readable list asks once for JSON", async () => {
  const s = script([
    [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "oats" } }],
    [{ type: "tool_use", id: "t2", name: "show_results", input: { items: [], answer: "<items>" } }],
    [{ type: "text", text: JSON.stringify({ answer: "Your oats recipe.", items: [{ id: "notes/oats", why: "breakfast" }] }) }],
  ]);
  try {
    const done = await ask("oats");
    expect(done.answer).toBe("Your oats recipe."); expect(done.items.map((i: any) => i.id)).toEqual(["notes/oats"]);
    const last = s.sent[2].messages.at(-2); expect(last.content[0].type).toBe("tool_result"); // the tool call was answered first
  } finally { s.restore(); }
});

test("garbled markup with no items asks once for the result as JSON, and never shows markup", async () => {
  const s = script([
    [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "oats" } }],
    [{ type: "text", text: "<invoke name=\"show_results\">" }],
    [{ type: "text", text: JSON.stringify({ answer: "Your oats recipe.", items: [{ id: "notes/oats", why: "breakfast" }] }) }],
  ]);
  try {
    const done = await ask("oats");
    expect(done.answer).toBe("Your oats recipe."); expect(done.items.map((i: any) => i.id)).toEqual(["notes/oats"]);
    expect(s.sent[2].output_config.format.type).toBe("json_schema");
  } finally { s.restore(); }
});

test("if that JSON ask fails too, a plain line and what it found, no markup", async () => {
  const s = script([
    [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "oats" } }],
    [{ type: "text", text: "<invoke name=\"show_results\">" }],
    [{ type: "text", text: "not json" }],
  ]);
  try {
    const done = await ask("oats");
    expect(done.answer).not.toContain("<"); expect(done.items.map((i: any) => i.id)).toEqual(["notes/oats"]);
  } finally { s.restore(); }
});

test("a long conversation keeps its first question and the latest turns, starting with the person", () => {
  const turns: any[] = [];
  for (let i = 0; i < 30; i++) turns.push({ role: "user", content: `q${i}` }, { role: "assistant", content: `a${i}` });
  turns.push({ role: "user", content: "keep looking" });
  const kept = finder.keepThread(turns);
  expect(kept[0].role).toBe("user"); expect(kept[0].content).toContain('began with: "q0"'); expect(kept.at(-1)!.content).toBe("keep looking");
  expect(kept.length).toBeLessThanOrEqual(40);
  for (let i = 1; i < kept.length; i++) expect(kept[i].role).not.toBe(kept[i - 1].role);
});

test("keep looking: search puts new finds first, marks what was shown, and can dig deeper", async () => {
  let asked: any[] = [];
  const d = { ...deps, search: async (q: string, deeper?: boolean) => { asked.push(deeper); return [{ id: "notes/old", title: "Old", kind: "voice" }, { id: "notes/new", title: "New", kind: "note" }]; } };
  const s = script([
    [{ type: "tool_use", id: "t1", name: "search_library", input: { query: "oats", deeper: true } }],
    [{ type: "tool_use", id: "t2", name: "show_results", input: { items: [{ id: "notes/new", why: "new" }], answer: "One more." } }],
  ]);
  try {
    const ev: any[] = [];
    await finder.converse([{ role: "user", content: "oats" }, { role: "assistant", content: "Here.\nShown: 1. [notes/old] Old" }, { role: "user", content: "Not it. Keep looking" }], d as any, (e) => ev.push(e));
    expect(asked).toEqual([true]);
    const result = s.sent[1].messages.at(-1).content[0].content as string;
    expect(result.indexOf("notes/new")).toBeLessThan(result.indexOf("notes/old"));
    expect(result).toContain("[notes/old] Old (voice note) [already shown]");
  } finally { s.restore(); }
});
