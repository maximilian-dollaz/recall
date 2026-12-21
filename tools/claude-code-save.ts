// Claude Code sessions into Recall, on their own (Max, 21 Dec 2026): a SessionEnd hook hands this script the
// session's transcript, and it saves the conversation as a private AI chat (the same kind save_to_recall makes with
// chat set), so later agents can catch up on it and Max can look back at how the work went.
//
// Install once, in ~/.claude/settings.json:
//   { "hooks": { "SessionEnd": [ { "hooks": [ { "type": "command", "command": "bun ~/recall/tools/claude-code-save.ts" } ] } ] } }
//
// Where it saves: RECALL_URL (default https://recall.nextmissionsi.com), with a personal save key (the kind the Save to
// Recall shortcut carries; it can only save): RECALL_KEY, or the file ~/.gbrain/serve/claude-code.key. Never printed.
// A Recall on this Mac (RECALL_URL=http://localhost:...) needs no key.
// Short sessions (fewer than MIN_TURNS of Max's own messages) are skipped. Each session is sent once
// (~/.gbrain/serve/claude-code-sent.json). It never blocks or fails the session: every problem is one line on stderr.
//   --dry   print what it would send instead of sending.

import { readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import * as store from "../app/store.ts";

export const MIN_TURNS = 3;
type Turn = { who: "Me" | "Claude"; text: string };

/** The words of a session: Max's messages and Claude's replies, in order. Tool calls, tool output and system notes left out. */
export function turnsOf(jsonl: string): { turns: Turn[]; summary?: string } {
  const turns: Turn[] = []; let summary: string | undefined;
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let e: any; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === "summary" && typeof e.summary === "string") { summary = e.summary; continue; }
    if ((e.type !== "user" && e.type !== "assistant") || e.isMeta || e.isSidechain) continue;
    const c = e.message?.content;
    const text = (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === "text").map((b: any) => String(b.text)).join("\n\n") : "").trim();
    // Slash-command plumbing and system reminders aren't conversation.
    if (!text || /^<(command-|local-command|system-reminder)/.test(text)) continue;
    const who = e.type === "user" ? "Me" : "Claude";
    const last = turns[turns.length - 1];
    if (last && last.who === who) last.text += "\n\n" + text; else turns.push({ who, text });
  }
  return { turns, summary };
}

/** The page: Summary (Claude Code's own one-line summary, when it wrote one), then the whole conversation. */
export function chatMarkdown(t: { turns: Turn[]; summary?: string }, project: string): string {
  const head = `## Summary\n\nA Claude Code session${project ? ` in ${project}` : ""}${t.summary ? `: ${t.summary}` : ""}.\n\n`;
  return head + t.turns.map((x) => `**${x.who === "Me" ? "Me" : "Claude Code"}:** ${x.text}`).join("\n\n") + "\n";
}

export function titleOf(t: { turns: Turn[]; summary?: string }): string {
  const first = t.turns.find((x) => x.who === "Me")?.text.split("\n").find((l) => l.trim())?.trim() ?? "Claude Code session";
  return (t.summary || first).replace(/\s+/g, " ").slice(0, 90);
}

async function main() {
  const dry = process.argv.includes("--dry");
  let hook: any = {}; try { hook = JSON.parse(await Bun.stdin.text() || "{}"); } catch {}
  const path = String(hook.transcript_path ?? ""); const id = String(hook.session_id ?? basename(path, ".jsonl"));
  if (!path || !existsSync(path)) return console.error("[recall] no transcript to save");
  const home = join(process.env.HOME ?? "", ".gbrain/serve"), FILE = join(home, "claude-code-sent.json");
  const state = store.read<{ sent: Record<string, string> }>(FILE, { sent: {} }); state.sent ??= {};
  if (state.sent[id] && !dry) return;
  const t = turnsOf(readFileSync(path, "utf8"));
  if (t.turns.filter((x) => x.who === "Me").length < MIN_TURNS) return; // a quick question, not a chat worth keeping
  const project = hook.cwd ? basename(String(hook.cwd)) : "";
  const title = titleOf(t), body = chatMarkdown(t, project), day = new Date().toISOString().slice(0, 10);
  if (dry) return console.log(`${title}\n\n${body.slice(0, 2000)}`);
  const base = (process.env.RECALL_URL ?? "https://recall.nextmissionsi.com").replace(/\/$/, "");
  const key = process.env.RECALL_KEY || (() => { try { return readFileSync(join(home, "claude-code.key"), "utf8").trim(); } catch { return ""; } })();
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base); // a Recall on this Mac needs no key
  if (!key && !local) return console.error("[recall] no save key: set RECALL_KEY or ~/.gbrain/serve/claude-code.key");
  const form = new FormData();
  form.set("notes", `Claude Code session${project ? ` in ${project}` : ""}`); form.set("chat", "1"); form.set("chat_app", "Claude Code");
  form.set("title", title); form.set("who", "Claude Code");
  form.append("files", new File([body], `${title.replace(/[/\\:*?"<>|#]+/g, "-").slice(0, 80) || "Claude Code session"}.md`, { type: "text/markdown" }));
  const r = await fetch(key ? `${base}/k/${key}/api/save` : `${base}/api/save`, { method: "POST", body: form, signal: AbortSignal.timeout(30_000) }).catch((e) => ({ ok: false, status: String(e) } as any));
  if (!r.ok) return console.error(`[recall] not saved: Recall answered ${r.status}`); // never the key
  state.sent[id] = day; store.writeNow(FILE, state);
}

if (import.meta.main) await main().catch((e) => console.error(`[recall] ${String(e).slice(0, 200)}`));
