// Teach (16 Dec 2026): Recall learns where things go from the person's own "Right" and moves.
// Runs against a temp folder; no network, no model.

import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as teach from "../app/teach.ts";

const DIR = mkdtempSync(join(tmpdir(), "recall-teach-test-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
const names = new Map([["zero-proof", "Zero Proof"], ["frequency", "Frequency Wellness"]]);
const item = (i: number, title: string, tags: string[]) => ({ item: `projects/x-${i}`, title, summary: `${title}.`, tags });

test("a guess confirmed builds trust; Recall asks every time until it has earned it", async () => {
  expect(teach.shouldAsk(DIR, "zero-proof", 0.95, 0.99)).toBe(true); // new to Recall: always
  for (let i = 0; i < 5; i++) {
    await teach.guessed(DIR, `projects/x-${i}`, "zero-proof", 0.9);
    expect(await teach.learn(DIR, item(i, `Bar top quote ${i}`, ["bar-top", "woodworker", "zero-proof"]), "zero-proof")).toBe("right");
  }
  expect(teach.shouldAsk(DIR, "zero-proof", 0.95, 0.99)).toBe(true);  // streak 5: still every time
  expect(teach.shouldAsk(DIR, "zero-proof", 0.5, 0)).toBe(true);      // unsure guesses are always checked
  for (let i = 5; i < 50; i++) { await teach.guessed(DIR, `projects/x-${i}`, "zero-proof", 0.9); await teach.learn(DIR, item(i, `Bar stool idea ${i}`, ["bar-stool"]), "zero-proof"); }
  expect(teach.shouldAsk(DIR, "zero-proof", 0.95, 0.2)).toBe(false);  // trusted: asked about one time in ten
  expect(teach.shouldAsk(DIR, "zero-proof", 0.95, 0.05)).toBe(true);
  expect(teach.stats(DIR).trusted).toEqual(["zero-proof"]);
});

test("one wrong guess resets trust, and the correction is shown to the librarian next time", async () => {
  await teach.guessed(DIR, "projects/x-99", "zero-proof", 0.9);
  expect(await teach.learn(DIR, item(99, "Sound bath schedule for the healing room", ["sound-bath", "healing"]), "frequency")).toBe("moved");
  expect(teach.shouldAsk(DIR, "zero-proof", 0.95, 0.99)).toBe(true);
  const l = teach.lessons(DIR, "a voice note about the sound bath in the healing room", names);
  expect(l).toContain(`"Sound bath schedule for the healing room" → Frequency Wellness (the owner moved it here from Zero Proof: Recall was wrong)`);
  expect(l).toContain("- Zero Proof: bar-stool");
});

test("a move by hand with no guess still teaches, and the memory keeps only the newest", async () => {
  expect(await teach.learn(DIR, item(500, "Breathwork class flyer", ["breathwork"]), "frequency")).toBe("hand");
  for (let i = 0; i < 420; i++) await teach.learn(DIR, item(1000 + i, `Note ${i}`, ["misc"]), null);
  const s = teach.stats(DIR); expect(s.lessons).toBe(400);
  expect(teach.lessons(DIR, "nothing alike here", names)).not.toContain("Breathwork");
});
