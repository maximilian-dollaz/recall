// Opening a project never waits on the model: a slow or stuck embedding server must not hold the view.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stuck = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => {}) }); // answers never
Bun.env.OLLAMA_BASE_URL = `http://127.0.0.1:${stuck.port}/v1`;
const { quickTopics, lastKnown } = await import("../app/topics.ts");

const project = { id: "brand", name: "Brand", aliases: [] } as any;
const item = (id: string) => ({ id, title: id, summary: "", notes: "", tags: [], kind: "note", saved: "2026-12-01", files: [] }) as any;

test("a stuck model: the project view comes back in well under a second, with the last known topics", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qt-"));
  writeFileSync(join(dir, "topics.json"), JSON.stringify({ v: 1, projects: { brand: { topics: [{ id: "t1", name: "Logos", by: "person", created: "2026-12-01", members: ["a", "b", "c", "gone"] }], loose: [], pinned: {} } } }));
  const t0 = performance.now();
  const g = await quickTopics(dir, project, [item("a"), item("b"), item("c"), item("new")], () => []);
  expect(performance.now() - t0).toBeLessThan(1000);
  expect(g.find((x) => x.name === "Logos")?.items).toEqual(["a", "b", "c"]); // the deleted item is left out
  expect(g.find((x) => x.id === "loose")?.items).toEqual(["new"]);          // a new one waits in Loose ends
});

test("no topics yet: the simple grouping, at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qt-"));
  expect(lastKnown(dir, project, [item("a")])).toBeNull();
  const t0 = performance.now();
  const g = await quickTopics(dir, project, [item("a")], () => [{ id: "all", name: "Everything", by: "librarian", items: ["a"] }]);
  expect(performance.now() - t0).toBeLessThan(1000);
  expect(g[0].name).toBe("Everything");
});
