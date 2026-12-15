// Projects by hand (15 Dec 2026): the + in Find makes a project with the name typed, and a project can be renamed.
// A rename keeps the id, so items, sharing and the team flag stay with it, and the old name still routes saves.
// Runs in its own process against a temp data folder; no network.

import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "recall-projects-test-"));
const ME = join(ROOT, "people/max");
mkdirSync(join(ROOT, "library"), { recursive: true }); mkdirSync(join(ME, "projects"), { recursive: true });
writeFileSync(join(ROOT, "library/categories.json"), JSON.stringify({ version: 1, shelves: [], proposed: [], corrections: [],
  projects: [{ id: "elemental", name: "Elemental", aliases: [], team: true }] }));
writeFileSync(join(ME, "projects/2026-12-01-bar-sketch-abc123.md"), "---\ntitle: Bar sketch\nproject: elemental\nsaved: 2026-12-01\n---\n> A sketch.\n");
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const APP = join(import.meta.dir, "../app");
async function run(code: string): Promise<any> {
  const script = `const projects = await import(${JSON.stringify(APP + "/projects.ts")}); const lib = await import(${JSON.stringify(APP + "/librarian.ts")}); const ME = ${JSON.stringify(ME)};\n${code}`;
  const p = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, RECALL_DATA: ROOT }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  if (await p.exited) throw new Error(err);
  return JSON.parse(out);
}

test("+ makes a named project that shows on the home at once, empty, and the librarian can file into it", async () => {
  const r = await run(`const a = await projects.createProject(ME, "Elemental Lounge"); const again = await projects.createProject(ME, "elemental lounge");
    const c = await lib.loadCatalog(); console.log(JSON.stringify({ a, again, rows: projects.projectsFor(ME, c).map((x) => [x.id, x.count]), spoken: projects.namedIn(c, "this is for the elemental lounge").map((x) => x.id) }));`);
  expect(r.a.project).toMatchObject({ id: "elemental-lounge", name: "Elemental Lounge" });
  expect(r.again.existed).toBe(true);
  expect(r.rows).toEqual([["elemental", 1], ["elemental-lounge", 0]]);
  expect(r.spoken[0]).toBe("elemental-lounge");
  expect((await run(`console.log(JSON.stringify(await projects.createProject(ME, " ")))`)).error).toBeTruthy();
});

test("rename keeps the id, items and team flag; the old name still routes", async () => {
  const r = await run(`const out = await projects.renameProject("elemental", "Zero Proof Bar"); const c = await lib.loadCatalog();
    console.log(JSON.stringify({ out, p: projects.projectsOf(c).find((x) => x.id === "elemental"), rows: projects.projectsFor(ME, c).map((x) => [x.id, x.name, x.count]),
      old: projects.matchProject(c, "Elemental")?.id, clash: await projects.renameProject("elemental", "Elemental Lounge") }));`);
  expect(r.p).toMatchObject({ id: "elemental", name: "Zero Proof Bar", team: true, aliases: ["Elemental"] });
  expect(r.rows[0]).toEqual(["elemental", "Zero Proof Bar", 1]);
  expect(r.old).toBe("elemental");
  expect(r.clash.error).toContain("already");
});
