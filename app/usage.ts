// What Claude costs, per person per month, so the server owner knows what sorting everyone's saves costs
// (Max pays with one key for now; who pays long term is open, 3 Dec 2026).
// Every Claude call made while a person's work runs (withPerson) is counted against that person;
// anything else is counted as "server". Kept in library/usage.json: { "2026-12": { "<person>": Tally } }.

import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { DATA } from "./paths.ts";
import * as store from "./store.ts";

export type Tally = { calls: number; input: number; output: number; usd: number };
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
export const month = (d = new Date()) => d.toISOString().slice(0, 7);

/** Add one Claude reply's `usage` to the ledger. Never throws: counting must not stop a save. */
export async function record(model: string, usage: any): Promise<void> {
  try {
    const input = Number(usage?.input_tokens ?? 0) + Number(usage?.cache_creation_input_tokens ?? 0) + Number(usage?.cache_read_input_tokens ?? 0);
    const output = Number(usage?.output_tokens ?? 0);
    if (!input && !output) return;
    const [pin, pout] = price(model);
    const usd = (input * pin + output * pout) / 1e6;
    const pid = who.getStore() ?? "server", m = month();
    await store.update<Ledger>(FILE, {}, (l) => {
      const t = ((l[m] ??= {})[pid] ??= { calls: 0, input: 0, output: 0, usd: 0 });
      t.calls++; t.input += input; t.output += output; t.usd += usd;
    });
  } catch (e) { console.error(`[usage] not counted: ${String(e).slice(0, 160)}`); }
}

/** This month's (or a given month's) costs, biggest first, rounded to cents. */
export function report(m = month()) {
  let l: Ledger = {}; try { l = store.read<Ledger>(FILE, {}); } catch {}
  const people = Object.entries(l[m] ?? {}).map(([person, t]) => ({ person, calls: t.calls, usd: Math.round(t.usd * 100) / 100 })).sort((a, b) => b.usd - a.usd);
  return { month: m, total_usd: Math.round(people.reduce((s, p) => s + p.usd, 0) * 100) / 100, people };
}
