// Recall as a connector for outside agents (Grok Bot first, Max, 2 Dec 2026): an MCP server at <public address>/mcp.
//
//   Who gets in     A person's own agent key, sent as "Authorization: Bearer <key>". The key opens that person's
//                   library and nothing else. Keys are stored hashed (library/agent-keys.json), like every other key.
//                   Make one: POST /api/agent-key while signed in (or from the server itself, as the owner).
//   What it can do  Search, read a whole item (a meeting's transcript a part at a time), list recent meetings,
//                   save a note, and work with Recall's own agents: see what waits on the person, start one, answer one.
//                   It can't delete, move, share or send anything.
//   How             Every tool is a call to this app's own inner API as that person, the same calls the page makes,
//                   so the rules that hold for the page hold here.
//
// The other direction: Recall wakes the person's Grok team (team.ts). Each bot's routine has a webhook URL and key,
// pasted once by the person (POST /api/grok-routine with the bot). A meeting lands → Insight and Follow-through start;
// a card handed to a bot → that bot starts. The bots read what woke them through this connector.
//
// The team board tools (team_board, hand_off, update_card) are how the bots work together: each does its one job and
// hands the rest on. The rules every bot keeps are in INSTRUCTIONS, so they hold for a bot someone made themselves too.

import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { DATA, TWIN } from "./paths.ts";
import * as store from "./store.ts";
import { BOTS, type Bot } from "./team.ts";

// ── Agent keys ──────────────────────────────────────────────────────────────
const KEYS = join(DATA, "library/agent-keys.json");
type AgentKey = { email: string; created: string; used?: string; label?: string };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** A new key for one person. A new key with the same label replaces that person's earlier one (a lost key is just made again). */
export async function mintAgentKey(email: string, label?: string): Promise<string> {
  const key = `rk_${randomBytes(24).toString("base64url")}`;
  const tag = label?.slice(0, 60);
  await store.update<Record<string, AgentKey>>(KEYS, {}, (all) => {
    if (tag) for (const [h, r] of Object.entries(all)) if (r.email === email && r.label === tag) delete all[h];
    all[hash(key)] = { email, created: new Date().toISOString(), ...(tag ? { label: tag } : {}) };
  });
  return key;
}

/** Whether a person has a key with this label, and when it was made and last used. Never the key itself. */
export function agentKeyStatus(email: string, label: string) {
  let rows: AgentKey[] = [];
  try { rows = Object.values(store.read<Record<string, AgentKey>>(KEYS, {})).filter((r) => r.email === email && r.label === label); } catch {}
  const r = rows.sort((a, b) => b.created.localeCompare(a.created))[0];
  return r ? { has_key: true, created: r.created, used: r.used } : { has_key: false };
}

/** The login behind an agent key, or null. An unreadable keys file keeps the door shut. */
export async function emailForAgentKey(key: string): Promise<string | null> {
  if (!/^rk_[A-Za-z0-9_-]{20,64}$/.test(key)) return null;
  const h = hash(key);
  let row: AgentKey | undefined;
  try { row = store.read<Record<string, AgentKey>>(KEYS, {})[h]; } catch (e) { console.error(`[mcp] ${KEYS} unreadable: ${(e as Error).message}`); return null; }
  if (!row) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (row.used?.slice(0, 10) !== today) await store.update<Record<string, AgentKey>>(KEYS, {}, (all) => { if (all[h]) all[h].used = new Date().toISOString(); }).catch(() => {});
  return row.email;
}

export const bearer = (req: Request) => req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";

// ── The tools ───────────────────────────────────────────────────────────────
/** Calls this app's inner API as the person (the door sets who they are). */
export type Inner = (path: string, init?: { method?: string; json?: unknown; form?: FormData }) => Promise<{ status: number; body: any }>;

const PART = 30_000; // characters of an item per read: a 3-hour meeting comes back in a few parts
const str = (v: unknown, max = 4000) => String(v ?? "").trim().slice(0, max);

const TOOLS = [
  { name: "search_recall", description: "Search the person's Recall library (notes, photos, links, documents, meetings) by meaning and words. Returns ids, titles and a line each. Read one in full with read_item.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What to look for, in plain words." } }, required: ["query"] }, annotations: { readOnlyHint: true } },
  { name: "read_item", description: "Read one item in full: its title, project, tags, and the whole text (a meeting's notes and transcript). Long items come in parts; pass the next_offset you got back to read on.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The id from search_recall or recent_meetings." }, offset: { type: "number", description: "Where to start reading (characters). Leave out for the start." } }, required: ["id"] }, annotations: { readOnlyHint: true } },
  { name: "recent_meetings", description: "The person's most recent meetings in Recall (from Granola or Otter), newest first, with who was in them.",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "How many (default 10, at most 30)." } } }, annotations: { readOnlyHint: true } },
  { name: "save_to_recall", description: "Save a note into the person's Recall. Recall's librarian files it into the right project. Use it to keep finished work, decisions, or anything the person asks you to keep.",
    inputSchema: { type: "object", properties: { note: { type: "string", description: "The note itself. Start with what it is and what it's for." }, url: { type: "string", description: "A link to save with it, if there is one." } }, required: ["note"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "waiting_on_me", description: "What Recall's own agents are waiting on the person for: each run's question and options, plus runs still working. Answer one with answer_agent.",
    inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "start_agent", description: "Hand a piece of work to one of Recall's own agents (research, feasibility, drafts, finding people). It works on its own and stops at the first judgment call with one question for the person.",
    inputSchema: { type: "object", properties: { directive: { type: "string", description: "What to move forward, in the person's words, with how they want it done." } }, required: ["directive"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "answer_agent", description: "Give the person's answer to a Recall agent that is waiting on them. Only send what the person actually said.",
    inputSchema: { type: "object", properties: { run_id: { type: "string" }, answer: { type: "string", description: "The person's answer, in their words." } }, required: ["run_id", "answer"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "team_board", description: "The Grok team's board in Recall: work the bots (Insight, Doer, Follow-through) handed each other or the person. Read it when you wake to find the cards for you.",
    inputSchema: { type: "object", properties: { for: { type: "string", description: "Only cards for this one: insight, doer, followthrough or person. Leave out for all." }, include_done: { type: "boolean", description: "Also show finished cards (default false)." } } }, annotations: { readOnlyHint: true } },
  { name: "hand_off", description: "Hand a piece of work to a teammate bot (it wakes up and starts), or to the person when it needs their judgment. Put everything the teammate needs in details: they don't see your chat.",
    inputSchema: { type: "object", properties: { from: { type: "string", description: "You: insight, doer or followthrough." }, to: { type: "string", description: "insight, doer, followthrough, or person." }, title: { type: "string", description: "The work, in one line." }, details: { type: "string", description: "What to do, why, what the person said yes to (in their words), and where the context is (Recall ids)." }, meeting_id: { type: "string", description: "The meeting it came from, if any." } }, required: ["from", "to", "title", "details"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "update_card", description: "Move a card on the team board: working when you start, needs_you with one question when you hit a call only the person can make, done with what came of it (and where it's saved).",
    inputSchema: { type: "object", properties: { card_id: { type: "string" }, status: { type: "string", enum: ["working", "needs_you", "done"] }, result: { type: "string", description: "For done: what you did and where it is. For needs_you: the one question." } }, required: ["card_id", "status"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
] as const;

/** What every bot on this connector is told, whoever made it. Max's hard limits first. */
export const INSTRUCTIONS = [
  "Recall is this person's memory: everything they saved, and every meeting they recorded. Search it before asking them something it may already hold.",
  "Never send, post, email, message, invite, book, buy, share or publish anything on the person's behalf unless they asked for that exact thing. Drafts are always fine; when unsure, draft and ask.",
  "Never comment on the person: not their flaws, behavior, tone, feelings, habits, or how they showed up in a meeting. Talk about the work, the ideas and the decisions. The same holds for the other people in their meetings.",
  "Do your own job and hand the rest on with hand_off; teammates find their work on team_board.",
  "Say where each claim comes from (the meeting or the item). Never invent quotes, numbers or names. Never say something was saved, handed off or done unless the tool said so.",
].join(" ");

const text = (v: unknown, isError = false) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }], ...(isError ? { isError: true } : {}) });

export async function callTool(name: string, args: Record<string, unknown>, inner: Inner) {
  switch (name) {
    case "search_recall": {
      const q = str(args.query, 300); if (!q) return text("Say what to look for.", true);
      const r = await inner(`/api/search?q=${encodeURIComponent(q)}`);
      if (r.status !== 200) return text(`Search failed (${r.status}).`, true);
      const rows = (r.body?.results ?? []).filter((x: any) => !x.local).slice(0, 15).map((x: any) => ({ id: x.id, title: x.title, line: x.snippet, saved: x.saved, by: x.by }));
      return text(rows.length ? rows : "Nothing in Recall matches that.");
    }
    case "read_item": {
      const id = str(args.id, 300); if (!id || id.startsWith("vault:")) return text("That item isn't available to agents.", true);
      const r = await inner(`/api/item?id=${encodeURIComponent(id)}`);
      if (r.status !== 200 || !r.body) return text("No item with that id.", true);
      const all = String(r.body.markdown ?? ""); const from = Math.max(0, Math.floor(Number(args.offset) || 0));
      const part = all.slice(from, from + PART); const next = from + PART < all.length ? from + PART : undefined;
      return text({ id, title: r.body.title, project: r.body.project, tags: r.body.tags, url: r.body.url || undefined, of: r.body.from, length: all.length, offset: from, ...(next ? { next_offset: next } : {}), text: part });
    }
    case "recent_meetings": {
      const n = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 10)));
      const r = await inner(`/api/meetings/recent?limit=${n}`);
      if (r.status !== 200) return text(`Couldn't list meetings (${r.status}).`, true);
      return text(r.body?.meetings?.length ? r.body.meetings : "No meetings in Recall yet.");
    }
    case "save_to_recall": {
      const note = str(args.note, 20_000); if (!note) return text("Write the note to save.", true);
      const f = new FormData(); f.set("notes", note); f.set("who", "Grok Bot");
      const url = str(args.url, 2000); if (/^https?:\/\//i.test(url)) f.append("url", url);
      const r = await inner("/api/save", { method: "POST", form: f });
      if (r.status !== 200 || r.body?.error) return text(`Not saved: ${r.body?.error ?? r.status}`, true);
      return text({ saved: true, id: r.body?.id ? `pending:${r.body.id}` : undefined, note: "Recall's librarian is filing it now." });
    }
    case "waiting_on_me": {
      const r = await inner("/api/agents"); if (r.status !== 200) return text(`Couldn't read agents (${r.status}).`, true);
      const runs = (r.body?.runs ?? []) as any[];
      const pick = (x: any) => ({ run_id: x.id, title: x.title, status: x.status, question: x.ask?.question, options: x.ask?.options, summary: x.summary, updated: x.updated });
      return text({ waiting: runs.filter((x) => x.status === "needs-you").map(pick), working: runs.filter((x) => x.status === "queued" || x.status === "working").map(pick) });
    }
    case "start_agent": {
      const d = str(args.directive, 2000); if (!d) return text("Say what to move forward.", true);
      const r = await inner("/api/agents", { method: "POST", json: { directive: d } });
      if (r.status !== 200) return text(`Not started: ${r.body?.error ?? r.status}`, true);
      return text({ started: true, run_id: r.body?.id, status: r.body?.status });
    }
    case "answer_agent": {
      const id = str(args.run_id, 100), a = str(args.answer, 2000); if (!id || !a) return text("Give the run_id and the person's answer.", true);
      const r = await inner("/api/agents/answer", { method: "POST", json: { id, answer: a } });
      if (r.status !== 200) return text(r.body?.error ?? `Not sent (${r.status}).`, true);
      return text({ answered: true, run_id: id, status: r.body?.status });
    }
    case "team_board": {
      const q = new URLSearchParams(); if (args.for) q.set("to", str(args.for, 30)); if (!args.include_done) q.set("open", "1");
      const r = await inner(`/api/team?${q}`); if (r.status !== 200) return text(`Couldn't read the board (${r.status}).`, true);
      const cards = r.body?.cards ?? [];
      return text(cards.length ? cards : "Nothing on the board for that.");
    }
    case "hand_off": {
      const r = await inner("/api/team", { method: "POST", json: { from: args.from, to: args.to, title: args.title, details: args.details, meeting: args.meeting_id } });
      if (r.status !== 200) return text(`Not handed off: ${r.body?.error ?? r.status}`, true);
      return text({ handed_off: true, card_id: r.body.card.id, to: r.body.card.to, woke: r.body.woke });
    }
    case "update_card": {
      const r = await inner("/api/team/move", { method: "POST", json: { id: args.card_id, status: args.status, result: args.result } });
      if (r.status !== 200) return text(`Not updated: ${r.body?.error ?? r.status}`, true);
      return text({ updated: true, card_id: r.body.card.id, status: r.body.card.status });
    }
  }
  return text(`No tool named ${name}.`, true);
}

/** One MCP request (Streamable HTTP, stateless: every request stands alone). */
export async function handle(req: Request, inner: Inner): Promise<Response> {
  const server = new Server({ name: "recall", version: "1.0.0" }, { capabilities: { tools: {} },
    instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS as any }));
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    try { return await callTool(r.params.name, (r.params.arguments ?? {}) as Record<string, unknown>, inner) as any; }
    catch (e) { console.error(`[mcp] ${r.params.name}: ${String(e).slice(0, 200)}`); return text("Recall had a problem with that. Try again in a minute.", true) as any; }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try { return await transport.handleRequest(req); }
  finally { setTimeout(() => { transport.close().catch(() => {}); server.close().catch(() => {}); }, 1000); }
}

// ── Waking a Grok Bot: its routine's webhook ────────────────────────────────
// Each person pastes each bot's routine webhook URL and key once. Kept outside every library (never in git or GBrain), 600.
// Insight's is the file the single "Grok routine" used before the team, so a routine pasted then keeps working.
const ROUTINES = Bun.env.RECALL_ROUTINES ?? (TWIN ? join(DATA, "routines") : join(Bun.env.HOME ?? "", ".gbrain/serve/routines"));
type Routine = { url: string; key: string; set: string; last?: string; last_error?: string };
const rfile = (pid: string, bot: Bot) => join(ROUTINES, `${pid.replace(/[^a-z0-9_-]/gi, "_")}${bot === "insight" ? "" : `.${bot}`}.json`);
function readRoutine(pid: string, bot: Bot): Routine | null { try { return JSON.parse(readFileSync(rfile(pid, bot), "utf8")); } catch { return null; } }
function writeRoutine(pid: string, bot: Bot, r: Routine) { mkdirSync(ROUTINES, { recursive: true, mode: 0o700 }); writeFileSync(rfile(pid, bot), JSON.stringify(r, null, 2), { mode: 0o600 }); }

export function setRoutine(pid: string, url: string, key: string, bot: Bot = "insight"): string | null {
  let u: URL; try { u = new URL(url.trim()); } catch { return "That isn't a web address."; }
  if (u.protocol !== "https:") return "The routine's address starts with https://.";
  if (!key.trim() || key.length > 500) return "Paste the routine's key too.";
  writeRoutine(pid, bot, { url: u.toString(), key: key.trim(), set: new Date().toISOString() }); return null;
}
export const clearRoutine = (pid: string, bot: Bot = "insight") => rmSync(rfile(pid, bot), { force: true });
export function routineStatus(pid: string, bot: Bot = "insight") { const r = readRoutine(pid, bot); return r ? { connected: true, host: new URL(r.url).host, set: r.set, last: r.last, last_error: r.last_error } : { connected: false }; }

/** Wake one of the person's bots with what just happened. Never throws; a failure is kept for the status. */
export async function startRoutine(pid: string, event: Record<string, unknown>, post: typeof fetch = fetch, bot: Bot = "insight"): Promise<boolean> {
  const r = readRoutine(pid, bot); if (!r) return false;
  try {
    const res = await post(r.url, { method: "POST", headers: { authorization: `Bearer ${r.key}`, "content-type": "application/json" }, body: JSON.stringify(event), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
    writeRoutine(pid, bot, { ...r, last: new Date().toISOString(), last_error: undefined });
    console.log(`[mcp] ${pid}: woke ${BOTS[bot].name} (${event.event})`); return true;
  } catch (e) {
    const msg = String((e as Error).message ?? e).slice(0, 200);
    writeRoutine(pid, bot, { ...r, last_error: msg }); console.error(`[mcp] ${pid}: ${BOTS[bot].name}: ${msg}`); return false;
  }
}

/** Wake several bots with the same event (each told it's for them). Resolves to the bots that took it. */
export async function wake(pid: string, bots: Bot[], event: Record<string, unknown>, post: typeof fetch = fetch): Promise<Bot[]> {
  const ok = await Promise.all(bots.map((b) => startRoutine(pid, { ...event, for: b, team_board: "team_board" }, post, b)));
  return bots.filter((_, i) => ok[i]);
}
