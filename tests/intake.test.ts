import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as intake from "../app/intake.ts";

let p: any, kept: any[];
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "intake-")); p = { id: "t", name: "T", email: "t@x", source: "t", dir }; kept = [];
  intake.use({ keep: async (_p, input) => { kept.push(input); }, suggest: async () => ({ project: "Music", private: false, remind: true }), refill: () => {} });
});
const file = (name: string, text: string) => { const f = join(p.dir, name); writeFileSync(f, text); return f; };

test("holds ten, then says full", async () => {
  for (let i = 0; i < 10; i++) await intake.offer(p, { notes: `From Google Drive: Doc ${i}`, files: [file(`d${i}.txt`, "hello")], source: `drive:${i}` });
  expect(intake.waiting(p).length).toBe(10);
  let err: unknown; try { await intake.offer(p, { notes: "x", files: [], source: "drive:x" }); } catch (e) { err = e; }
  expect(intake.isFull(err)).toBe(true);
});

test("keep saves with the choices and learns; skip saves nothing; empty queue refills", async () => {
  let refilled = 0; intake.use({ refill: () => { refilled++; } });
  const a = await intake.offer(p, { notes: "From Google Drive: Plan", files: [file("a.txt", "plan")], source: "drive:a" });
  const b = await intake.offer(p, { notes: "From Google Drive: Old", files: [file("b.txt", "old")], source: "drive:b" });
  await Bun.sleep(20);
  expect(intake.waiting(p)[0].proposal?.project).toBe("Music");
  await intake.keep(p, a.id, { project: "Lounges", private: true, remind: false });
  expect(kept[0]).toMatchObject({ project: "Lounges", keepLocal: true, remind: false });
  expect(intake.examples(p)[0].chosen.project).toBe("Lounges");
  await intake.skip(p, b.id);
  expect(kept.length).toBe(1); expect(intake.waiting(p).length).toBe(0); expect(refilled).toBe(1);
});

test("a doc with tabs is saved as one public doc and one private doc, skipped tabs left out", async () => {
  const sections = [{ title: "Ideas", text: "album ideas" }, { title: "Money", text: "march budget" }, { title: "Old", text: "old chapter" }];
  const a = await intake.offer(p, { notes: "From Google Drive: Journal", files: [file("j.txt", "x")], source: "drive:j", sections });
  await intake.keep(p, a.id, { private: true, remind: false, tabs: [{ keep: true, private: false, remind: true }, { keep: true, private: true, remind: false }, { keep: false, private: true, remind: false }] });
  expect(kept.length).toBe(2);
  expect(kept[0]).toMatchObject({ keepLocal: false, remind: true }); expect(kept[0].notes).toContain("Remind me about: Ideas");
  expect(kept[1]).toMatchObject({ keepLocal: true, remind: false });
});

test("a suggestion that can't be read is private", () => {
  expect(intake.parseProposal("nonsense", 2)).toMatchObject({ private: true, remind: false, tabs: [{ private: true }, { private: true }] });
  expect(intake.parseProposal('{"project":"Music","private":false}')).toMatchObject({ project: "Music", private: false });
});
