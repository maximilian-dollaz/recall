// The spending stop (28 Dec 2026): past the daily or monthly cap, every paid model call is refused before it is sent,
// the owner is told once, and a day far above the usual raises an early alert.
import { test, expect, beforeAll } from "bun:test";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIR = mkdtempSync(join(tmpdir(), "recall-spend-test-"));
mkdirSync(join(DIR, "library"), { recursive: true });
process.env.RECALL_DATA = DIR;
let usage: typeof import("../app/usage.ts");
beforeAll(async () => { usage = await import("../app/usage.ts"); });

test("caps stop paid calls, alert once, and can be changed", async () => {
  const { DATA } = await import("../app/paths.ts");
  if (!DATA.startsWith(DIR)) return; // paths.ts read another data folder first: this run can't isolate the ledger
  const alerts: string[] = []; usage.onAlert((a) => { alerts.push(a.kind); });
  await usage.setLimits({ daily_usd: 1, monthly_usd: 20 }); // this test sets its own caps
  const now = new Date();
  expect(() => usage.guard(now)).not.toThrow();
  await usage.spend(0.6, "test", now);
  expect(() => usage.guard(now)).not.toThrow();
  await usage.spend(0.5, "test", now);
  expect(() => usage.guard(now)).toThrow(/spending stop/);
  await usage.spend(0.1, "test", now);
  expect(alerts.filter((k) => k === "daily").length).toBe(1);
  // Tomorrow starts fresh.
  expect(() => usage.guard(new Date(now.getTime() + 864e5))).not.toThrow();
  // Raising the cap lets calls through again today.
  await usage.setLimits({ daily_usd: 5 });
  expect(() => usage.guard(now)).not.toThrow();
  expect(usage.limits()).toEqual({ daily_usd: 5, monthly_usd: 20 });
  expect(usage.daysReport().spent.today).toBeCloseTo(1.2, 2);
});

test("a day far above the usual raises one early alert", async () => {
  const { DATA } = await import("../app/paths.ts");
  if (!DATA.startsWith(DIR)) return;
  const alerts: string[] = []; usage.onAlert((a) => { alerts.push(a.kind); });
  await usage.setLimits({ daily_usd: 100, monthly_usd: 1000 });
  const base = new Date(Date.UTC(2030, 0, 10, 12));
  for (let i = 1; i <= 5; i++) await usage.spend(0.1, "test", new Date(base.getTime() - i * 864e5));
  await usage.spend(0.2, "test", base); expect(alerts).not.toContain("unusual");
  await usage.spend(0.2, "test", base); expect(alerts).toContain("unusual");
  await usage.spend(0.5, "test", base); expect(alerts.filter((k) => k === "unusual").length).toBe(1);
});
