// Recall from any phone (3 Dec 2026): with a Claude key on the server, Claude reads every save, phone,
// computer and meeting alike, even for a person who has a local model on their Mac. And every Claude call
// is counted against the person whose save it was. Each check runs in its own process (the app reads its
// settings once, when it loads), in a temp folder with a fake key; no network.

import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "recall-phone-first-test-"));
mkdirSync(join(ROOT, "library"), { recursive: true });
writeFileSync(join(ROOT, "library/local-models.json"), JSON.stringify({ max: "http://127.0.0.1:9999" }));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const APP = join(import.meta.dir, "../app");
/** Run `code` (top-level await allowed) with the app's librarian and usage loaded; returns what it prints as JSON. */
async function run(code: string, env: Record<string, string> = {}): Promise<any> {
  const script = `const librarian = await import(${JSON.stringify(APP + "/librarian.ts")}); const usage = await import(${JSON.stringify(APP + "/usage.ts")});\n${code}`;
  const base = { ...process.env, RECALL_DATA: ROOT, ANTHROPIC_API_KEY: "test-key" } as Record<string, string | undefined>;
  delete base.LIBRARIAN_ENGINE; delete base.RECALL_USE_COMPUTERS;
  const p = Bun.spawn([process.execPath, "-e", script], { env: { ...base, ...env }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  if (await p.exited) throw new Error(err);
  return JSON.parse(out);
}

const ROUTES = `console.log(JSON.stringify({ engine: librarian.ENGINE, routes: [{ device: "phone" }, { device: "computer" }, { source: "meeting:granola" }].map((f) => librarian.engineFor("max", f)) }));`;

test("Claude reads every save, even for a person with a computer model", async () => {
  const r = await run(ROUTES);
  expect(r.engine).toBe("claude");
  expect(r.routes).toEqual([{ kind: "claude" }, { kind: "claude" }, { kind: "claude" }]);
});

test("RECALL_USE_COMPUTERS brings back the computer for computer saves and meetings", async () => {
  const r = await run(ROUTES, { RECALL_USE_COMPUTERS: "1" });
  const mac = { kind: "local", url: "http://127.0.0.1:9999" };
  expect(r.routes).toEqual([{ kind: "claude" }, mac, mac]);
});

test("each Claude reply is counted against the person whose work it was; an unpriced model is never free", async () => {
  const r = await run(`
    await usage.withPerson("amanda", () => usage.record("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 200_000 }));
    await usage.withPerson("amanda", () => usage.record("claude-haiku-5-5", { input_tokens: 0, output_tokens: 0 }));
    await usage.record("claude-haiku-5-5", { input_tokens: 10, output_tokens: 10 });
    await usage.withPerson("nick", () => usage.record("claude-some-new-model", { input_tokens: 1_000_000, output_tokens: 0 }));
    console.log(JSON.stringify(usage.report()));`);
  const by = (id: string) => r.people.find((p: any) => p.person === id);
  // $0.10 per million in + $0.50 per million out, times five because the prompt passed 100K tokens (Haiku 5.5's long rate)
  expect(by("amanda")).toMatchObject({ calls: 1, usd: 1 });
  expect(by("server")).toBeTruthy(); // work outside anyone's save
  expect(by("nick").usd).toBeGreaterThan(0);
});

test("a title cut to length never leaves a hyphen at the end of the page name", async () => {
  // The page-name rule in server.ts, run as it is (the library refuses names with -- or a hyphen at the end).
  const src = await Bun.file(join(APP, "server.ts")).text();
  const body = /const slugify = \(s: string\) => (.+?);\n/.exec(src)![1];
  const slugify = new Function("s", `return ${body};`) as (s: string) => string;
  const words = "Workshop with the whole team about the menu and the bar opening day plan and more";
  for (let k = 0; k < 12; k++) expect(slugify("a".repeat(k) + " " + words)).not.toMatch(/^-|-$|--/); // the cut lands on every spot
});
