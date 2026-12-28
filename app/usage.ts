// What Claude costs, per person per month, so the server owner knows what sorting everyone's saves costs
// (Max pays with one key for now; who pays long term is open, 3 Dec 2026).
// Every Claude call made while a person's work runs (withPerson) is counted against that person;
// anything else is counted as "server". Kept in library/usage.json: { "2026-12": { "<person>": Tally } }.

import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { DATA } from "./paths.ts";
import * as store from "./store.ts";

export type Tally = { calls: number; input: number; output: number; usd: number; by?: Record<string, Omit<Tally, "by">> };
type Ledger = Record<string, Record<string, Tally>>;

const FILE = join(DATA, "library/usage.json");
// Dollars per million tokens (input, output), first-party API rates. A model not listed counts at Sonnet's rates,
// so a new model is never counted as free.
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-haiku-4-5": [1, 5],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-opus-5-5": [4, 20],
};
const price = (model: string) => PRICES[model] ?? [2, 10];

const who = new AsyncLocalStorage<string>();
/** Count the Claude calls `fn` makes against this person. */
export const withPerson = <T>(personId: string, fn: () => Promise<T>) => who.run(personId, fn);
// Which step made the call (filing, placing, grouping, kinds of thought…), so the ledger says where the money goes:
// a person's tally also keeps one small tally per "<step> · <model>" under `by`.
const stepNow = new AsyncLocalStorage<string>();
export const withStep = <T>(step: string, fn: () => Promise<T>) => stepNow.run(step, fn);
export const month = (d = new Date()) => d.toISOString().slice(0, 7);

/** Add one Claude reply's `usage` to the ledger. Never throws: counting must not stop a save. */
export async function record(model: string, usage: any): Promise<void> {
  try {
    const input = Number(usage?.input_tokens ?? 0) + Number(usage?.cache_creation_input_tokens ?? 0) + Number(usage?.cache_read_input_tokens ?? 0);
    const output = Number(usage?.output_tokens ?? 0);
    if (!input && !output) return;
    const [pin, pout] = price(model);
    // Haiku 5.5 bills every token of a request at five times the rate once its prompt passes 100K tokens.
    const long = model === "claude-haiku-5-5" && input > 100_000 ? 5 : 1;
    const usd = ((input * pin + output * pout) / 1e6) * long;
    await spend(usd, model);
    const pid = who.getStore() ?? "server", m = month();
    await store.update<Ledger>(FILE, {}, (l) => {
      const t = ((l[m] ??= {})[pid] ??= { calls: 0, input: 0, output: 0, usd: 0 });
      t.calls++; t.input += input; t.output += output; t.usd += usd;
      const k = `${stepNow.getStore() ?? "other"} · ${model}`, b = ((t.by ??= {})[k] ??= { calls: 0, input: 0, output: 0, usd: 0 });
      b.calls++; b.input += input; b.output += output; b.usd += usd;
    });
  } catch (e) { console.error(`[usage] not counted: ${String(e).slice(0, 160)}`); }
}

/** This month's (or a given month's) costs, biggest first, rounded to cents. */
export function report(m = month()) {
  let l: Ledger = {}; try { l = store.read<Ledger>(FILE, {}); } catch {}
  const people = Object.entries(l[m] ?? {}).map(([person, t]) => ({ person, calls: t.calls, usd: Math.round(t.usd * 100) / 100 })).sort((a, b) => b.usd - a.usd);
  const steps: Record<string, number> = {};
  for (const [, t] of Object.entries(l[m] ?? {})) for (const [k, b] of Object.entries(t.by ?? {})) steps[k] = (steps[k] ?? 0) + b.usd;
  return { month: m, total_usd: Math.round(people.reduce((s, p) => s + p.usd, 0) * 100) / 100, people,
    by_purpose: Object.fromEntries(Object.entries(steps).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(v * 100) / 100])), ...daysReport(7) };
}

// ── The spending stop (Max, 28 Dec 2026) ───────────────────────────────────────────────────────────────────────────
// A loop once spent December's whole $236 in the background while Max believed only searches cost anything, in cents.
// So every paid model call Recall makes asks guard() first: once today's or this month's spend reaches its cap, paid
// calls stop until the next day (or month). Saves still arrive and wait to be read; the owner is told once.
// Max set the hard stop at $5 a month (28 Dec 2026); a day may use at most 25 cents of it, so a runaway loop is
// caught within a day. Caps live in library/spend-limits.json ({"daily_usd": 0.25, "monthly_usd": 5}); RECALL_DAILY_CAP_USD and
// RECALL_MONTHLY_CAP_USD set the defaults. Spend per day and purpose is kept in library/usage-days.json.
const LIMITS = join(DATA, "library/spend-limits.json");
const DAYS = join(DATA, "library/usage-days.json");
export const day = (d = new Date()) => d.toISOString().slice(0, 10);
type Day = { usd: number; calls: number; by: Record<string, number>; told?: string[] };
export type Limits = { daily_usd: number; monthly_usd: number };
const num = (v: unknown, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
export function limits(): Limits {
  let f: Partial<Limits> = {}; try { f = store.read<Partial<Limits>>(LIMITS, {}); } catch {}
  return { daily_usd: num(f.daily_usd, num(Bun.env.RECALL_DAILY_CAP_USD, 0.25)), monthly_usd: num(f.monthly_usd, num(Bun.env.RECALL_MONTHLY_CAP_USD, 5)) };
}
export async function setLimits(l: Partial<Limits>) {
  await store.update<Partial<Limits>>(LIMITS, {}, (f) => {
    const out = { ...f };
    if (num(l.daily_usd, -1) >= 0) out.daily_usd = Number(l.daily_usd);
    if (num(l.monthly_usd, -1) >= 0) out.monthly_usd = Number(l.monthly_usd);
    return out;
  });
  return limits();
}
const days = (): Record<string, Day> => { try { return store.read<Record<string, Day>>(DAYS, {}); } catch { return {}; } };
export function spentNow(now = new Date()) {
  const all = days(), m = month(now);
  return { today: all[day(now)]?.usd ?? 0, month: Object.entries(all).filter(([d]) => d.startsWith(m)).reduce((s, [, x]) => s + x.usd, 0) };
}
export class SpendStop extends Error {}
/** Throws a SpendStop (its message says "spending stop") once a cap is reached. Call before every paid model call. */
export function guard(now = new Date()) {
  const s = spentNow(now), l = limits();
  if (s.today >= l.daily_usd) throw new SpendStop(`spending stop: today's $${l.daily_usd.toFixed(2)} cap is reached; paid model calls wait until tomorrow (UTC)`);
  if (s.month >= l.monthly_usd) throw new SpendStop(`spending stop: this month's $${l.monthly_usd.toFixed(2)} cap is reached; paid model calls wait until next month`);
}
export type Alert = { kind: "daily" | "monthly" | "unusual"; message: string };
const hooks: ((a: Alert) => void | Promise<void>)[] = [];
/** Called once per day per kind: a cap reached, or a day that spends far more than usual. */
export const onAlert = (fn: (a: Alert) => void | Promise<void>) => { hooks.push(fn); };
/** Count money spent: record() calls it for Claude; Grok and other paid services call it with their own figure. */
export async function spend(usd: number, what = "other", now = new Date()): Promise<void> {
  if (!(usd > 0)) return;
  try {
    const step = `${stepNow.getStore() ?? "other"} · ${what}`, d = day(now), oldest = day(new Date(now.getTime() - 400 * 864e5));
    let fire: Alert[] = [];
    await store.update<Record<string, Day>>(DAYS, {}, (all) => {
      const t = (all[d] ??= { usd: 0, calls: 0, by: {} });
      t.usd += usd; t.calls++; t.by[step] = (t.by[step] ?? 0) + usd;
      const l = limits(), m = month(now), mon = Object.entries(all).filter(([k]) => k.startsWith(m)).reduce((s, [, x]) => s + x.usd, 0);
      // Out of pattern: today past three times the average of the last 7 days that spent anything, and past 25 cents.
      const weekAgo = day(new Date(now.getTime() - 7 * 864e5));
      const prev = Object.entries(all).filter(([k]) => k < d && k >= weekAgo).map(([, x]) => x.usd).filter((x) => x > 0);
      const avg = prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : 0;
      const told = (t.told ??= []);
      const want: Alert[] = [];
      if (t.usd >= l.daily_usd) want.push({ kind: "daily", message: `Recall reached today's spending cap of $${l.daily_usd.toFixed(2)}. Paid model calls are paused until tomorrow; new saves wait and are read then.` });
      if (mon >= l.monthly_usd) want.push({ kind: "monthly", message: `Recall reached this month's spending cap of $${l.monthly_usd.toFixed(2)}. Paid model calls are paused until next month; new saves wait.` });
      if (t.usd > 0.25 && avg > 0 && t.usd > 3 * avg) want.push({ kind: "unusual", message: `Recall has spent $${t.usd.toFixed(2)} on models today, more than three times its usual $${avg.toFixed(2)} a day. Most of it: ${Object.entries(t.by).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "?"}.` });
      fire = want.filter((a) => !told.includes(a.kind)); told.push(...fire.map((a) => a.kind));
      return Object.fromEntries(Object.entries(all).filter(([k]) => k >= oldest)); // a year of days is plenty
    });
    for (const a of fire) { console.error(`[spend] ${a.message}`); for (const h of hooks) await Promise.resolve(h(a)).catch(() => {}); }
  } catch (e) { console.error(`[usage] spend not counted: ${String(e).slice(0, 160)}`); }
}
/** Spend per day and purpose, newest first, rounded, with the caps and what's spent so far. */
export function daysReport(n = 31) {
  const list = Object.entries(days()).sort((a, b) => b[0].localeCompare(a[0])).slice(0, n).map(([d, x]) => ({ day: d, usd: Math.round(x.usd * 100) / 100, calls: x.calls,
    by: Object.fromEntries(Object.entries(x.by).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) }));
  const s = spentNow();
  return { limits: limits(), spent: { today: Math.round(s.today * 100) / 100, month: Math.round(s.month * 100) / 100 }, days: list };
}
