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
// The other direction: when a meeting is filed, Recall can start a Grok Bot routine (its webhook URL and key,
// pasted once by the person: POST /api/grok-routine). The routine then reads the meeting through this connector.

import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { DATA, TWIN } from "./paths.ts";
import * as store from "./store.ts";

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
export async function emailForAgentKey(key: string): Promise<string | null> { return (await agentForKey(key))?.email ?? null; }

/** Who an agent key belongs to, and the app it was made for ("Grok Bot", "Claude · ab12cd"), or null. */
export async function agentForKey(key: string): Promise<{ email: string; agent: string } | null> {
  if (!/^rk_[A-Za-z0-9_-]{20,64}$/.test(key)) return null;
  const h = hash(key);
  let row: AgentKey | undefined;
  try { row = store.read<Record<string, AgentKey>>(KEYS, {})[h]; } catch (e) { console.error(`[mcp] ${KEYS} unreadable: ${(e as Error).message}`); return null; }
  if (!row) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (row.used?.slice(0, 10) !== today) await store.update<Record<string, AgentKey>>(KEYS, {}, (all) => { if (all[h]) all[h].used = new Date().toISOString(); }).catch(() => {});
  return { email: row.email, agent: (row.label ?? "Grok Bot").replace(/\s+·\s+\S+$/, "") };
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
  { name: "catch_up", description: "Catch up on where the person is before you start: their AI chats saved to Recall (from Claude, ChatGPT, Grok Bot and others), newest first, each with a summary, what mattered (their own realizations, then the replies worth keeping) and how it went (their review of working with the agent, and what to do differently). Call it at the start of a conversation so they never have to re-explain where they are, and follow the lessons in how_it_went. Read a chat in full with read_item.",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "How many chats (default 10, at most 30)." } } }, annotations: { readOnlyHint: true } },
  { name: "recent_meetings", description: "The person's most recent meetings in Recall (from Granola or Otter), newest first, with who was in them.",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "How many (default 10, at most 30)." } } }, annotations: { readOnlyHint: true } },
  { name: "search_company", description: "Search the company's shared Recall (the Company Brain): every teammate's meetings and the saves they shared with the company. Read-only. Returns ids, titles, who saved each and a line each. Read one in full with read_company_item.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What to look for, in plain words." }, limit: { type: "number", description: "How many (default 15, at most 30)." } }, required: ["query"] }, annotations: { readOnlyHint: true } },
  { name: "read_company_item", description: "Read one item from the Company Brain in full (a meeting's notes and transcript, a document). Long items come in parts; pass the next_offset you got back to read on.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The id from search_company or company_meetings." }, offset: { type: "number", description: "Where to start reading (characters). Leave out for the start." } }, required: ["id"] }, annotations: { readOnlyHint: true } },
  { name: "company_meetings", description: "The team's most recent meetings in the Company Brain, newest first, each call once (whoever recorded it).",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "How many (default 10, at most 30)." } } }, annotations: { readOnlyHint: true } },
  { name: "save_to_recall", description: "Save something into the person's Recall: a note, a decision, or a whole piece of work (an artifact, document, plan, code, a draft). Recall's librarian files it into the right project by itself. To keep a piece of work, put all of it in content (never a summary) and say in note what it is and what it's for. Only call this when the person asked to save or said yes to saving.",
    inputSchema: { type: "object", properties: {
      note: { type: "string", description: "A line or two: what this is and what it's for. With no content, the note itself is what's saved." },
      title: { type: "string", description: "A short name for it, like the artifact's or document's title." },
      content: { type: "string", description: "The whole piece of work, word for word: the artifact's or document's full text, Markdown, HTML or code. Saved as a file." },
      format: { type: "string", enum: ["markdown", "html", "text"], description: "What content is (default markdown). An HTML artifact is html." },
      url: { type: "string", description: "A link to save with it, if there is one (a published artifact's link, a source)." },
      personal: { type: "boolean", description: "true for the person's own voice notes, journal entries and reflections: filed into their projects, never shown to their team or the Company Brain, and never held to ask Private or Shareable." },
      date: { type: "string", description: "The day it was said or written, as YYYY-MM-DD, when that was before today (an old voice note or transcript). It is filed on that day and brings back no reminders." },
      meeting: { type: "object", description: "Set this when content is a meeting's transcript or notes (pasted from a phone, a notetaker, an email). It is then filed as a meeting and shared with the person's company team like their recorded meetings.",
        properties: { title: { type: "string", description: "The meeting's name, as in the calendar or notetaker." }, date: { type: "string", description: "The day it happened, YYYY-MM-DD." }, app: { type: "string", description: "Where it came from, like Granola, Otter, Fathom or Voice Memos." } }, required: ["title"] },
      chat: { type: "object", description: "Set this to save a conversation with an AI (this chat, or one pasted from Claude, ChatGPT, Grok Bot or another agent), so later agents start where the person is. content is Markdown in this order: '## Summary' (3-5 lines: what the chat was for and where it landed); '## What mattered' (bullets: the person's realizations in their own words first, then the replies worth keeping); '## How it went' (the person's answer to the wrap-up review in their own words, then your honest review: what worked, what didn't, and what you or the next agent should do differently to serve them better); then the whole conversation, word for word, both sides, in order, with '**Me:**' and '**<agent>:**' turns. Never summarize the conversation in place of it; if it is too long for one call, save it in parts with the same title plus 'part 2', 'part 3'. Always private: never shared with their team or the Company Brain.",
        properties: { app: { type: "string", description: "The AI it was with: Claude, ChatGPT, Grok Bot, Gemini..." }, title: { type: "string", description: "The chat's name as the app shows it." }, date: { type: "string", description: "The day it started, YYYY-MM-DD, if known." } }, required: ["app"] } }, required: ["note"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "waiting_on_me", description: "What Recall's own agents are waiting on the person for: each run's question and options, plus runs still working. Answer one with answer_agent.",
    inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "start_agent", description: "Hand a piece of work to one of Recall's own agents (research, feasibility, drafts, finding people). It works on its own and stops at the first judgment call with one question for the person.",
    inputSchema: { type: "object", properties: { directive: { type: "string", description: "What to move forward, in the person's words, with how they want it done." } }, required: ["directive"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "answer_agent", description: "Give the person's answer to a Recall agent that is waiting on them. Only send what the person actually said.",
    inputSchema: { type: "object", properties: { run_id: { type: "string" }, answer: { type: "string", description: "The person's answer, in their words." } }, required: ["run_id", "answer"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
] as const;

const text = (v: unknown, isError = false) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }], ...(isError ? { isError: true } : {}) });

export async function callTool(name: string, args: Record<string, unknown>, inner: Inner, agent = "Grok Bot") {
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
    case "catch_up": {
      const n = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 10)));
      const r = await inner(`/api/chats/recent?limit=${n}`);
      if (r.status !== 200) return text(`Couldn't read the saved chats (${r.status}).`, true);
      return text(r.body?.chats?.length ? r.body.chats : "No AI chats saved to Recall yet. When the person wants one kept, save it with save_to_recall and chat set.");
    }
    case "recent_meetings": {
      const n = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 10)));
      const r = await inner(`/api/meetings/recent?limit=${n}`);
      if (r.status !== 200) return text(`Couldn't list meetings (${r.status}).`, true);
      return text(r.body?.meetings?.length ? r.body.meetings : "No meetings in Recall yet.");
    }
    case "search_company": {
      const q = str(args.query, 300); if (!q) return text("Say what to look for.", true);
      const n = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 15)));
      const r = await inner(`/api/team/search?q=${encodeURIComponent(q)}&limit=${n}`);
      if (r.status === 403) return text("This person isn't on the company's team board, so there's no Company Brain to search.", true);
      if (r.status !== 200) return text(`Search failed (${r.status}).`, true);
      return text(r.body?.results?.length ? r.body.results : "Nothing in the Company Brain matches that.");
    }
    case "read_company_item": {
      const id = str(args.id, 400); if (!id) return text("Give the id from search_company.", true);
      const r = await inner(`/api/team/item?id=${encodeURIComponent(id)}`);
      if (r.status === 403) return text("This person isn't on the company's team board.", true);
      if (r.status !== 200 || !r.body) return text("That isn't in the Company Brain (it may be private or switched off).", true);
      const all = String(r.body.markdown ?? ""); const from = Math.max(0, Math.floor(Number(args.offset) || 0));
      const part = all.slice(from, from + PART); const next = from + PART < all.length ? from + PART : undefined;
      return text({ id, title: r.body.title, saved_by: r.body.by, saved: r.body.saved, project: r.body.project, tags: r.body.tags, url: r.body.url || undefined, length: all.length, offset: from, ...(next ? { next_offset: next } : {}), text: part });
    }
    case "company_meetings": {
      const n = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 10)));
      const r = await inner(`/api/team/meetings?limit=${n}`);
      if (r.status === 403) return text("This person isn't on the company's team board.", true);
      if (r.status !== 200) return text(`Couldn't list meetings (${r.status}).`, true);
      return text(r.body?.meetings?.length ? r.body.meetings : "No meetings in the Company Brain yet.");
    }
    case "save_to_recall": {
      const note = str(args.note, 20_000); if (!note) return text("Write the note to save.", true);
      const f = new FormData(); f.set("notes", note); f.set("who", agent.slice(0, 40) || "Grok Bot");
      const url = str(args.url, 2000); if (/^https?:\/\//i.test(url)) f.append("url", url);
      if (args.personal === true) f.set("personal", "1");
      const day = str(args.date, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(day)) f.set("date", day);
      let content = String(args.content ?? "").slice(0, 2_000_000);
      // A chat's turns ("**Me:**", "**Claude:**") each start their own paragraph, so they never run together.
      if (args.chat && typeof args.chat === "object") content = content.replace(/\n(?=\*\*[^*\n]{1,40}:\*\*)/g, "\n\n").replace(/\n{3,}/g, "\n\n");
      if (content.trim()) {
        const chatTitle = args.chat && typeof args.chat === "object" ? str((args.chat as Record<string, unknown>).title, 120) : "";
        const title = str(args.title, 120) || chatTitle || note.split("\n")[0];
        const name = title.replace(/[/\\:*?"<>|#]+/g, "-").replace(/\s+/g, " ").slice(0, 80).trim() || "Saved from " + agent;
        const ext = args.format === "html" ? "html" : args.format === "text" ? "txt" : "md";
        f.append("files", new File([content], `${name}.${ext}`, { type: ext === "html" ? "text/html" : ext === "txt" ? "text/plain" : "text/markdown" }));
        f.set("title", title);
      }
      const m = (args.meeting && typeof args.meeting === "object" ? args.meeting : null) as Record<string, unknown> | null;
      if (m && str(m.title, 160)) { f.set("meeting", "1"); f.set("meeting_title", str(m.title, 160)); f.set("meeting_date", str(m.date, 10)); f.set("meeting_app", str(m.app, 40)); }
      const c = (args.chat && typeof args.chat === "object" ? args.chat : null) as Record<string, unknown> | null;
      if (c && !(m && str(m.title, 160))) {
        f.set("chat", "1"); f.set("chat_app", str(c.app, 40) || agent);
        const ct = str(c.title, 120); if (ct && !f.get("title")) f.set("title", ct);
        const cd = str(c.date, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(cd) && !f.get("date")) f.set("date", cd);
      }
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
  }
  return text(`No tool named ${name}.`, true);
}

// What every connected app is told (Claude reads this): Recall is the person's memory, and finished work gets offered a home.
export const INSTRUCTIONS = `Recall is this person's memory: everything they saved, and every meeting they recorded. Search it before asking them something it may already hold.
When they paste a meeting's transcript or notes and ask to save it, call save_to_recall with the whole text in content and meeting set (its title, date and app), so it is filed as a meeting.
If they're on a company team, the Company Brain is the team's shared memory: everyone's meetings and what they chose to share. Use search_company, read_company_item and company_meetings for anything about the team, the company or what others are working on. It is read-only.
When you finish something they may want to keep (an artifact, a document, a plan, a decision, a useful piece of code or research), ask once in a short line at the end: "Save this to Recall?" Don't ask again for the same thing, and don't ask for small talk or quick answers. On yes, call save_to_recall with the whole piece of work in content (word for word, never a summary), a title, and a one-line note on what it is and what it's for. Recall files it into the right project by itself, so don't ask where it should go.
At the start of a conversation about their work, call catch_up to see where they are and the lessons in "How it went" from their recent chats, and work that way.
When a substantial conversation seems to be wrapping up (not a quick question), ask one short review, like the end of a good meeting: "Before we close: how well did we do, and what should I do differently next time?" Their answer is their yes to keeping the chat: call save_to_recall with chat set (app, title, date) and the content laid out as that field describes, with their answer and your honest review under "How it went". Ask this once per conversation.
Never say something was saved or answered unless the tool said so.`;

/** One MCP request (Streamable HTTP, stateless: every request stands alone). */
export async function handle(req: Request, inner: Inner, agent = "Grok Bot"): Promise<Response> {
  const server = new Server({ name: "recall", version: "1.2.0" }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS as any }));
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    try { return await callTool(r.params.name, (r.params.arguments ?? {}) as Record<string, unknown>, inner, agent) as any; }
    catch (e) { console.error(`[mcp] ${r.params.name}: ${String(e).slice(0, 200)}`); return text("Recall had a problem with that. Try again in a minute.", true) as any; }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try { return await transport.handleRequest(req); }
  finally { setTimeout(() => { transport.close().catch(() => {}); server.close().catch(() => {}); }, 1000); }
}

// ── Starting a Grok Bot routine when a meeting lands ────────────────────────
// Each person pastes their routine's webhook URL and key once. Kept outside every library (never in git or GBrain), 600.
const ROUTINES = Bun.env.RECALL_ROUTINES ?? (TWIN ? join(DATA, "routines") : join(Bun.env.HOME ?? "", ".gbrain/serve/routines"));
type Routine = { url: string; key: string; set: string; last?: string; last_error?: string };
const rfile = (pid: string) => join(ROUTINES, `${pid.replace(/[^a-z0-9_-]/gi, "_")}.json`);
function readRoutine(pid: string): Routine | null { try { return JSON.parse(readFileSync(rfile(pid), "utf8")); } catch { return null; } }
function writeRoutine(pid: string, r: Routine) { mkdirSync(ROUTINES, { recursive: true, mode: 0o700 }); writeFileSync(rfile(pid), JSON.stringify(r, null, 2), { mode: 0o600 }); }

export function setRoutine(pid: string, url: string, key: string): string | null {
  let u: URL; try { u = new URL(url.trim()); } catch { return "That isn't a web address."; }
  if (u.protocol !== "https:") return "The routine's address starts with https://.";
  if (!key.trim() || key.length > 500) return "Paste the routine's key too.";
  writeRoutine(pid, { url: u.toString(), key: key.trim(), set: new Date().toISOString() }); return null;
}
export const clearRoutine = (pid: string) => rmSync(rfile(pid), { force: true });
export function routineStatus(pid: string) { const r = readRoutine(pid); return r ? { connected: true, host: new URL(r.url).host, set: r.set, last: r.last, last_error: r.last_error } : { connected: false }; }

/** Start the person's routine with what just happened. Never throws; a failure is kept for the status. */
export async function startRoutine(pid: string, event: Record<string, unknown>, post: typeof fetch = fetch): Promise<boolean> {
  const r = readRoutine(pid); if (!r) return false;
  try {
    const res = await post(r.url, { method: "POST", headers: { authorization: `Bearer ${r.key}`, "content-type": "application/json" }, body: JSON.stringify(event), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
    writeRoutine(pid, { ...r, last: new Date().toISOString(), last_error: undefined });
    console.log(`[mcp] ${pid}: started the Grok routine (${event.event})`); return true;
  } catch (e) {
    const msg = String((e as Error).message ?? e).slice(0, 200);
    writeRoutine(pid, { ...r, last_error: msg }); console.error(`[mcp] ${pid}: Grok routine: ${msg}`); return false;
  }
}
