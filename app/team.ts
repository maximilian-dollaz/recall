// The Grok team (Max, 4 Dec 2026): ready-made Grok Bots that plug into the back of Recall, one job each, working
// together through Recall.
//
//   Insight         After each meeting: one insight the person hadn't seen, and one next step they didn't know AI
//                   could take. Their "yes" hands the step to Doer.
//   Doer            Does the step it was handed (research, drafts, plans). Everything outgoing stays a draft.
//   Follow-through  Keeps track of what was promised in meetings, and offers to take the small ones off their plate.
//
// The bots themselves live in each person's Grok Bot (made from the templates in grok-team/). Recall gives them
// what they share: the person's library (mcp.ts), a team board where they hand work to each other, and a wake-up:
// a meeting lands → Insight and Follow-through start; a card is handed to a bot → that bot starts.
//
// One board per person, private to them, like their library. Kept to the newest 300 cards.

import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DATA } from "./paths.ts";
import * as store from "./store.ts";

export const BOTS = {
  insight: { name: "Insight", line: "After each meeting: one thing you hadn't seen, and one next step you didn't know AI could take for you.", wakes: "when a meeting lands" },
  doer: { name: "Doer", line: "Does the step you said yes to: research, drafts, plans. Anything outgoing stays a draft for you.", wakes: "when a teammate hands it work" },
  followthrough: { name: "Follow-through", line: "Keeps track of what was promised in your meetings, and offers to take the small ones off your plate.", wakes: "when a meeting lands, and each morning" },
} as const;
export type Bot = keyof typeof BOTS;
export const isBot = (v: unknown): v is Bot => typeof v === "string" && v in BOTS;
/** A bot's name as a person or a bot might write it ("Follow-through", "follow through", "doer") → its id. */
export function botId(v: unknown): Bot | null {
  const s = String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return isBot(s) ? s : null;
}

export type Status = "open" | "working" | "needs_you" | "done";
export type Card = { id: string; from: Bot | "person"; to: Bot | "person"; title: string; details: string; meeting?: string;
  status: Status; result?: string; created: string; updated: string };

const KEEP = 300;
const file = (pid: string) => join(DATA, "library/team", `${pid.replace(/[^a-z0-9_-]/gi, "_")}.json`);
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const who = (v: unknown): Bot | "person" | null => String(v ?? "").toLowerCase().trim() === "person" ? "person" : botId(v);

/** The board, newest first. `open` leaves out finished cards; `to` keeps only one bot's (or the person's). */
export function list(pid: string, opts: { open?: boolean; to?: Bot | "person" } = {}): Card[] {
  let cards: Card[] = [];
  try { cards = store.read<Card[]>(file(pid), []); } catch (e) { console.error(`[team] ${pid}: ${(e as Error).message}`); }
  return cards.filter((c) => (!opts.open || c.status !== "done") && (!opts.to || c.to === opts.to))
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

/** Hand a piece of work to a teammate (or to the person, for a judgment call). Returns the card, or why not. */
export async function post(pid: string, b: { from: unknown; to: unknown; title: unknown; details?: unknown; meeting?: unknown }): Promise<Card | string> {
  const from = who(b.from), to = who(b.to), title = str(b.title, 200);
  if (!from) return `Say who it's from: ${Object.keys(BOTS).join(", ")} or person.`;
  if (!to) return `Say who it's for: ${Object.keys(BOTS).join(", ")} or person.`;
  if (from === to) return "A card goes to someone else.";
  if (!title) return "Give the card a title: the work, in a line.";
  const now = new Date().toISOString();
  const card: Card = { id: `c_${randomBytes(5).toString("hex")}`, from, to, title, details: str(b.details, 8000), status: "open", created: now, updated: now,
    ...(str(b.meeting, 300) ? { meeting: str(b.meeting, 300) } : {}) };
  await store.update<Card[]>(file(pid), [], (all) => {
    all.push(card);
    if (all.length > KEEP) { // drop the oldest finished ones first, then the oldest
      all.sort((x, y) => (x.status === "done" ? 0 : 1) - (y.status === "done" ? 0 : 1) || x.updated.localeCompare(y.updated));
      all.splice(0, all.length - KEEP);
    }
  });
  return card;
}

/** Move a card on: working, needs_you (one question for the person in `result`), or done (what came of it). */
export async function move(pid: string, id: unknown, status: unknown, result?: unknown): Promise<Card | string> {
  const cid = str(id, 40), st = str(status, 20) as Status;
  if (!["open", "working", "needs_you", "done"].includes(st)) return "Status is one of: working, needs_you, done.";
  if (st === "needs_you" && !str(result, 10)) return "Say what you need from the person.";
  let found: Card | null = null;
  await store.update<Card[]>(file(pid), [], (all) => {
    const c = all.find((x) => x.id === cid); if (!c) return;
    c.status = st; c.updated = new Date().toISOString();
    if (str(result, 8000)) c.result = str(result, 8000);
    found = { ...c };
  });
  return found ?? "No card with that id.";
}

// ── The template links ──────────────────────────────────────────────────────
// The owner builds each bot once in their own Grok Bot from grok-team/, publishes it (Share → Create a copy → Publish
// → Copy link) and pastes the link here. Everyone's setup page then has an "Add to Grok" button for each bot.
const LINKS = join(DATA, "library/grok-team-links.json");
export function links(): Partial<Record<Bot, string>> { try { return store.read(LINKS, {}); } catch { return {}; } }
export async function setLinks(b: Record<string, unknown>): Promise<string | null> {
  const next: Partial<Record<Bot, string>> = {};
  for (const [k, v] of Object.entries(b ?? {})) {
    const bot = botId(k), url = str(v, 600); if (!bot) continue;
    if (!url) continue; // blank clears it
    let u: URL; try { u = new URL(url); } catch { return `${BOTS[bot].name}: that isn't a web address.`; }
    if (u.protocol !== "https:") return `${BOTS[bot].name}: the link starts with https://.`;
    next[bot] = u.toString();
  }
  await store.update(LINKS, {}, () => next); return null;
}
