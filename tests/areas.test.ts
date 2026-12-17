// Areas of life (16 Dec 2026): areas lead the home, a project inside an area counts toward it and leaves the home,
// and opening an area shows its projects as groups. Runs in its own process against a temp data folder.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "recall-areas-test-"));
const ME = join(ROOT, "people/max");
mkdirSync(join(ROOT, "library"), { recursive: true }); mkdirSync(join(ME, "projects"), { recursive: true });
writeFileSync(join(ROOT, "library/categories.json"), JSON.stringify({ version: 1, shelves: [], proposed: [], corrections: [],
  projects: [{ id: "faith", name: "Faith and surrender", aliases: [] }, { id: "zero-proof", name: "Zero Proof", aliases: [] }] }));
const page = (slug: string, project: string) => writeFileSync(join(ME, `projects/${slug}.md`), `---\ntitle: ${slug}\nproject: ${project}\nsaved: 2026-12-01\n---\n> x\n`);
page("a", "faith"); page("b", "faith"); page("c", "zero-proof"); page("d", "spiritual-evolution");
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
const APP = join(import.meta.dir, "../app");
async function run(code: string): Promise<any> {
  const script = `const projects = await import(${JSON.stringify(APP + "/projects.ts")}); const lib = await import(${JSON.stringify(APP + "/librarian.ts")}); const ME = ${JSON.stringify(ME)};\n${code}`;
  const p = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, RECALL_DATA: ROOT }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  if (await p.exited) throw new Error(err);
  return JSON.parse(out);
}

test("areas lead the home, hold their projects, and open with them as groups", async () => {
  const r = await run(`await projects.setAreas(["Spiritual evolution", "Fitness"], { faith: "Spiritual evolution" }); const c = await lib.loadCatalog();
    const v = await projects.projectView(ME, c, "spiritual-evolution");
    console.log(JSON.stringify({ rows: projects.projectsFor(ME, c).map((x) => [x.id, x.count]), groups: v.groups.map((g) => [g.id, g.items.length]), n: v.items.length,
      full: projects.fullName(c, projects.projectsOf(c).find((x) => x.id === "faith")), made: (await projects.createIn(c, "Morning practice", "spiritual-evolution"))?.id,
      parent: projects.projectsOf(await lib.loadCatalog()).find((x) => x.id === "morning-practice")?.parent }));`);
  expect(r.rows).toEqual([["spiritual-evolution", 3], ["fitness", 0], ["zero-proof", 1]]);
  expect(r.groups).toEqual([["p:faith", 2], ["loose", 1]]);
  expect(r.n).toBe(3);
  expect(r.full).toBe("Spiritual evolution › Faith and surrender");
  expect(r.made).toBe("morning-practice"); expect(r.parent).toBe("spiritual-evolution");
});

test("a project two levels down counts up to its area; placing demotes an old area; Which area? places it", async () => {
  page("e", "deep");
  const r = await run(`await projects.setAreas(["Zero Proof"]); // an earlier run made it an area
    await projects.setAreas(["Spiritual evolution", "Fitness"], { "zero-proof": "Spiritual evolution" });
    let c = await lib.loadCatalog(); const zp = projects.projectsOf(c).find((x) => x.id === "zero-proof");
    await lib.updateCatalog((f) => { f.projects.push({ id: "deep", name: "Deep", aliases: [], parent: "zero-proof" }); }); c = await lib.loadCatalog();
    projects.invalidate(ME);
    const before = projects.projectsFor(ME, c).map((x) => [x.id, x.count]);
    const placed = await projects.placeIn("morning-practice", "fitness"); c = await lib.loadCatalog();
    console.log(JSON.stringify({ zpArea: !!zp.area, zpParent: zp.parent, before, placed, mp: projects.projectsOf(c).find((x) => x.id === "morning-practice")?.parent,
      deep: projects.descendants(c, "spiritual-evolution") }));`);
  expect(r.zpArea).toBe(false); expect(r.zpParent).toBe("spiritual-evolution");
  expect(r.before.find((x: any) => x[0] === "spiritual-evolution")[1]).toBe(5);
  expect(r.placed).toBe(true); expect(r.mp).toBe("fitness");
  expect(r.deep).toContain("deep");
});

test("a whole note taken out of its project by hand doesn't slip back in through its old pieces", async () => {
  const projects = await import("../app/projects.ts");
  writeFileSync(join(ME, "projects/long.md"), `---\ntitle: long\nsaved: 2026-12-01\nunplaced: 2026-12-17T00:00:00Z\n---\n> x\n`);
  for (const i of [1, 2]) writeFileSync(join(ME, `projects/long-p${i}.md`), `---\ntitle: long ${i}\nproject: faith\npiece_of: projects/long\nsaved: 2026-12-01\n---\n> x\n`);
  projects.invalidate(ME);
  const it = projects.scanPages(ME).find((x) => x.id === "projects/long")!;
  expect(it.project).toBeUndefined(); expect(it.unplaced).toBe(true);
});
