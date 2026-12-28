// The deep read must not re-read saves it already grouped (28 Dec 2026). Grouped saves wait for the owner's answer in
// Clarify, still in no project; they used to leave the pool, get put back fresh by the next pass, and be read again
// every 5 minutes. Now they stay in the pool marked as asked, so a second pass with nothing new asks the model nothing.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let calls = 0;
const fake = Bun.serve({ port: 0, fetch: async (req) => {
  calls++;
  const body = await req.json() as any;
  const ids = [...String(body.messages[0].content).matchAll(/^- (projects\/\S+) \|/gm)].map((m) => m[1]);
  return Response.json({ message: { content: JSON.stringify({ groups: [{ name: "Bass fishing trips", existing: null, area: null, items: ids, why: "all about fishing" }] }) } });
} });
import * as organize from "../app/organize.ts";
import { withEngine } from "../app/librarian.ts";
const pass = (dir: string, cat: any) => withEngine({ kind: "local", url: `http://127.0.0.1:${fake.port}` }, () => organize.organize(dir, cat));

const DIR = mkdtempSync(join(tmpdir(), "recall-organize-asked-"));
afterAll(() => { fake.stop(true); rmSync(DIR, { recursive: true, force: true }); });
const it = (id: string) => ({ id, title: `fishing ${id}`, summary: "bass fishing", tags: ["fishing"] });
const catalog = { version: 1, shelves: [], proposed: [], corrections: [], projects: [] } as any;

test("grouped saves stay asked: putting them back and passing again reads nothing", async () => {
  for (const id of ["projects/a", "projects/b", "projects/c"]) await organize.note(DIR, it(id));
  expect(await pass(DIR, catalog)).toBe(1);
  expect(calls).toBe(1);
  expect(organize.waiting(DIR)).toBe(0);
  // The next 5-minute pass: the same saves are still in no project, so they are noted again.
  for (const id of ["projects/a", "projects/b", "projects/c"]) await organize.note(DIR, it(id));
  expect(organize.waiting(DIR)).toBe(0);
  expect(await pass(DIR, catalog)).toBe(0);
  expect(calls).toBe(1);
  // Placed by the owner's answer: they leave the pool for good.
  await organize.drop(DIR, ["projects/a"]);
  expect(organize.waiting(DIR)).toBe(0);
});
