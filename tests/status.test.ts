// The public health answer (app/status.ts): right about trouble, and never anything about anyone.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { savesMoving, backupAge, status } from "../app/status.ts";

const T = mkdtempSync(join(tmpdir(), "recall-status-"));
afterAll(() => rmSync(T, { recursive: true, force: true }));
const HOUR = 3600_000;
const put = (path: string, hoursOld: number) => { writeFileSync(path, "{}"); const t = (Date.now() - hoursOld * HOUR) / 1000; utimesSync(path, t, t); };

test("a save waiting over 6 hours means sorting has stopped", () => {
  const a = join(T, "a"), b = join(T, "b"); mkdirSync(join(a, "inbox"), { recursive: true });
  expect(savesMoving([a, b])).toBe(true); // empty, and no inbox at all
  put(join(a, "inbox/1.json"), 1); expect(savesMoving([a, b])).toBe(true);
  put(join(a, "inbox/2.json"), 7); expect(savesMoving([a, b])).toBe(false);
});

test("the backup is none, fresh or old", () => {
  const f = join(T, "ok");
  expect(backupAge(f)).toBe("none");
  put(f, 20); expect(backupAge(f)).toBe("fresh");
  put(f, 40); expect(backupAge(f)).toBe("old");
});

test("a failing library gives ok:false with no error text or names, and is asked once a minute", async () => {
  let calls = 0; const now = Date.now();
  const lib = async () => { calls++; throw new Error("secret-token jane@example.com"); };
  const s = await status(lib, async () => [join(T, "jane")], now);
  expect(s.ok).toBe(false); expect(s.library).toBe(false);
  expect(Object.keys(s).sort()).toEqual(["backup", "checked", "disk", "library", "ok", "saves_moving", "version"]);
  expect(JSON.stringify(s)).not.toMatch(/secret|jane/);
  await status(lib, async () => [], now + 30_000); expect(calls).toBe(1);
  await status(lib, async () => [], now + 61_000); expect(calls).toBe(2);
});
