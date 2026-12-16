// Buckets that form on their own (16 Dec 2026): loose saves join one pool, the first look takes in everything
// already filed in no project (and its lone "Which project?" card goes), and deleted saves leave the pool.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as organize from "../app/organize.ts";

const DIR = mkdtempSync(join(tmpdir(), "recall-organize-test-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
const it = (id: string) => ({ id, title: id, summary: "", tags: [] });

test("backfill pools loose saves once and drops their lone Which project? cards; prune drops deleted ones", async () => {
  writeFileSync(join(DIR, "cues.json"), JSON.stringify([
    { id: "a", kind: "project", item: "projects/one", title: "", snippet: "", question: "Which project is this for?", options: [], created: "" },
    { id: "b", kind: "privacy", item: "projects/one", title: "", snippet: "", question: "Private?", options: [], created: "" }]));
  await organize.note(DIR, it("projects/zero"));
  expect(await organize.backfill(DIR, [it("projects/one"), it("projects/two"), it("projects/zero")])).toBe(2);
  expect(await organize.backfill(DIR, [it("projects/three")])).toBe(0); // only the first time
  expect(organize.waiting(DIR)).toBe(3);
  expect(JSON.parse(readFileSync(join(DIR, "cues.json"), "utf8")).map((c: any) => c.id)).toEqual(["b"]);
  await organize.prune(DIR, new Set(["projects/zero", "projects/two"]));
  expect(organize.waiting(DIR)).toBe(2);
});
