// "Move these saves to X" cards forget saves that are already in X, and go when none are left (16 Dec 2026).
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as cues from "../app/cues.ts";

const DIR = mkdtempSync(join(tmpdir(), "recall-cues-settle-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

test("a move card drops saves already there, then goes", async () => {
  const mk = (n: number) => ({ title: "Next Mission SI", snippet: "", question: `${n} saves look like they belong in Next Mission SI. Move them there?`, options: [{ id: "yes", label: "Move" }, { id: "no", label: "No" }] });
  for (const i of ["a", "b", "c"]) await cues.group(DIR, "move:nmsi", i, mk);
  const where: Record<string, string> = { a: "nmsi" };
  await cues.settleMoves(DIR, (id) => where[id]);
  let c = (await cues.list(DIR)).find((x) => x.item === "move:nmsi")!;
  expect(c.items).toEqual(["b", "c"]); expect(c.question.startsWith("2 saves")).toBe(true);
  where.b = "nmsi"; await cues.settleMoves(DIR, (id) => where[id]);
  c = (await cues.list(DIR)).find((x) => x.item === "move:nmsi")!;
  expect(c.question).toBe("1 save looks like it belongs in Next Mission SI. Move it there?");
  where.c = "nmsi";
  await cues.settleMoves(DIR, (id) => where[id]);
  expect((await cues.list(DIR)).find((x) => x.item === "move:nmsi")).toBeUndefined();
});
