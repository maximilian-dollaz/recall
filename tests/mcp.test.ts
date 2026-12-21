// The connector for outside agents (mcp.ts): keys, the tools over a fake inner API, the MCP handshake, and the
// Grok routine call. Runs on a throwaway data folder.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "recall-mcp-"));
Bun.env.RECALL_DATA = dir; Bun.env.RECALL_ROUTINES = join(dir, "routines"); mkdirSync(join(dir, "library"), { recursive: true });
const mcp = await import("../app/mcp.ts");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("an agent key opens one person's library; a wrong or malformed key opens nothing", async () => {
  const key = await mcp.mintAgentKey("max@x.test", "Grok Bot");
  expect(key.startsWith("rk_")).toBe(true);
  expect(await mcp.emailForAgentKey(key)).toBe("max@x.test");
  expect(await mcp.emailForAgentKey(key + "x")).toBe(null);
  expect(await mcp.emailForAgentKey("not a key")).toBe(null);
  expect(mcp.bearer(new Request("http://x/", { headers: { authorization: `Bearer ${key}` } }))).toBe(key);
  const stored = await Bun.file(join(dir, "library/agent-keys.json")).text();
  expect(stored.includes(key)).toBe(false); // stored hashed
});

// A fake inner API: records calls, answers like the real routes.
const calls: { path: string; method: string; json?: any; form?: FormData }[] = [];
const transcript = "x".repeat(70_000);
const inner: import("../app/mcp.ts").Inner = async (path, init = {}) => {
  calls.push({ path, method: init.method ?? "GET", json: init.json, form: init.form });
  if (path.startsWith("/api/search")) return { status: 200, body: { results: [{ id: "meetings/workshop", title: "Workshop", snippet: "three hours", local: false }, { id: "vault:1", title: "private", local: true }] } };
  if (path.startsWith("/api/item")) return { status: 200, body: { title: "Workshop", tags: ["meeting"], markdown: transcript } };
  if (path.startsWith("/api/chats/recent")) return { status: 200, body: { chats: [{ id: "notes/meta-learning", title: "Meta learning framework", with: "Claude", date: "2026-12-01", what_mattered: "- I learn by teaching", how_it_went: "- Ask one question at a time" }] } };
  if (path.startsWith("/api/meetings/recent")) return { status: 200, body: { meetings: [{ id: "meetings/workshop", title: "Workshop", date: "2026-12-02", with: "Host, Pat, Lee" }] } };
  if (path.startsWith("/api/team/search") && path.includes("nobody")) return { status: 403, body: { error: "not on the team board" } };
  if (path.startsWith("/api/team/search")) return { status: 200, body: { results: [{ id: "pat:projects/sync", title: "Weekly sync", by: "Pat", line: "launch order" }] } };
  if (path.startsWith("/api/team/item")) return path.includes("sync") ? { status: 200, body: { title: "Weekly sync", by: "Pat", markdown: transcript } } : { status: 404, body: { error: "not in the Company Brain" } };
  if (path.startsWith("/api/team/meetings")) return { status: 200, body: { meetings: [{ id: "pat:projects/sync", title: "Weekly sync", date: "2026-12-12", recorded_by: "Pat" }] } };
  if (path === "/api/save") return { status: 200, body: { ok: true, id: "2026-12-02-abc" } };
  if (path === "/api/agents" && init.method === "POST") return { status: 200, body: { id: "run1", status: "queued" } };
  if (path === "/api/agents") return { status: 200, body: { runs: [{ id: "run1", title: "Suppliers", status: "needs-you", ask: { question: "Which first?", options: ["A", "B"] } }, { id: "run2", title: "Other", status: "done" }] } };
  if (path === "/api/agents/answer") return { status: 200, body: { id: "run1", status: "queued" } };
  return { status: 404, body: null };
};
const out = (r: any) => JSON.parse(r.content[0].text);

test("search hides private (vault) items; read_item comes in parts", async () => {
  expect(out(await mcp.callTool("search_recall", { query: "workshop" }, inner))).toEqual([{ id: "meetings/workshop", title: "Workshop", line: "three hours" }]);
  const first = out(await mcp.callTool("read_item", { id: "meetings/workshop" }, inner));
  expect(first.text.length).toBe(30_000); expect(first.next_offset).toBe(30_000); expect(first.length).toBe(70_000);
  const last = out(await mcp.callTool("read_item", { id: "meetings/workshop", offset: 60_000 }, inner));
  expect(last.text.length).toBe(10_000); expect(last.next_offset).toBeUndefined();
  expect((await mcp.callTool("read_item", { id: "vault:1" }, inner) as any).isError).toBe(true);
});

test("save, start and answer go through the inner API as the person; waiting_on_me shows only open runs", async () => {
  const saved = out(await mcp.callTool("save_to_recall", { note: "Decision: Pat reviews the landing page", url: "https://example.com" }, inner));
  expect(saved).toMatchObject({ saved: true, id: "pending:2026-12-02-abc" });
  const save = calls.find((c) => c.path === "/api/save")!;
  expect(save.form!.get("notes")).toBe("Decision: Pat reviews the landing page"); expect(save.form!.get("url")).toBe("https://example.com");
  expect(out(await mcp.callTool("start_agent", { directive: "Research venues" }, inner))).toEqual({ started: true, run_id: "run1", status: "queued" });
  const w = out(await mcp.callTool("waiting_on_me", {}, inner));
  expect(w.waiting.map((x: any) => x.run_id)).toEqual(["run1"]); expect(w.working).toEqual([]);
  expect(out(await mcp.callTool("answer_agent", { run_id: "run1", answer: "A" }, inner))).toEqual({ answered: true, run_id: "run1", status: "queued" });
  expect(calls.find((c) => c.path === "/api/agents/answer")!.json).toEqual({ id: "run1", answer: "A" });
  expect(out(await mcp.callTool("recent_meetings", {}, inner))[0].with).toBe("Host, Pat, Lee");
});

test("the MCP handshake: initialize, list tools, call one", async () => {
  const post = (body: unknown) => mcp.handle(new Request("http://door/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }), inner);
  const init = await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })).json();
  expect(init.result.serverInfo.name).toBe("recall");
  const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })).json();
  expect(list.result.tools.map((t: any) => t.name)).toEqual(["search_recall", "read_item", "catch_up", "recent_meetings", "search_company", "read_company_item", "company_meetings", "save_to_recall", "waiting_on_me", "start_agent", "answer_agent"]);
  const call = await (await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "recent_meetings", arguments: { limit: 5 } } })).json();
  expect(JSON.parse(call.result.content[0].text)[0].id).toBe("meetings/workshop");
});

test("a Grok routine: https only, called with its key, failures kept for the status", async () => {
  expect(mcp.setRoutine("max", "http://plain.example/hook", "k")).not.toBe(null);
  expect(mcp.setRoutine("max", "https://grok.example/hooks/abc", "secret-key")).toBe(null);
  expect(statSync(join(dir, "routines/max.json")).mode & 0o777).toBe(0o600);
  let sent: { url: string; auth: string | null; body: any } | null = null;
  const ok = await mcp.startRoutine("max", { event: "new_meeting", id: "meetings/workshop" }, (async (url: string, init: any) => { sent = { url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(init.body) }; return new Response("ok"); }) as any);
  expect(ok).toBe(true); expect(sent!.auth).toBe("Bearer secret-key"); expect(sent!.body.id).toBe("meetings/workshop");
  expect(mcp.routineStatus("max")).toMatchObject({ connected: true, host: "grok.example" });
  expect(await mcp.startRoutine("max", { event: "x" }, (async () => new Response("rate limit", { status: 429 })) as any)).toBe(false);
  expect(mcp.routineStatus("max").last_error).toContain("429");
  expect(await mcp.startRoutine("nobody", { event: "x" })).toBe(false);
  mcp.clearRoutine("max"); expect(mcp.routineStatus("max").connected).toBe(false);
});

test("making a new Grok key replaces the old one; the status never shows the key", async () => {
  const first = await mcp.mintAgentKey("pat@x.test", "Grok Bot");
  expect(mcp.agentKeyStatus("pat@x.test", "Grok Bot").has_key).toBe(true);
  const second = await mcp.mintAgentKey("pat@x.test", "Grok Bot");
  expect(await mcp.emailForAgentKey(first)).toBe(null);
  expect(await mcp.emailForAgentKey(second)).toBe("pat@x.test");
  expect(JSON.stringify(mcp.agentKeyStatus("pat@x.test", "Grok Bot")).includes(second)).toBe(false);
  expect(mcp.agentKeyStatus("nick@x.test", "Grok Bot").has_key).toBe(false);
});

test("the Company Brain: search, read in parts, meetings; off-board or non-members get a clear no", async () => {
  expect(out(await mcp.callTool("search_company", { query: "launch" }, inner))[0].by).toBe("Pat");
  const first = out(await mcp.callTool("read_company_item", { id: "pat:projects/sync" }, inner));
  expect(first.saved_by).toBe("Pat"); expect(first.text.length).toBe(30_000); expect(first.next_offset).toBe(30_000);
  expect((await mcp.callTool("read_company_item", { id: "pat:projects/private" }, inner) as any).isError).toBe(true);
  expect(out(await mcp.callTool("company_meetings", {}, inner))[0].recorded_by).toBe("Pat");
  const no = await mcp.callTool("search_company", { query: "nobody" }, inner) as any;
  expect(no.isError).toBe(true); expect(no.content[0].text).toContain("isn't on the company's team board");
});

test("a pasted meeting is sent as a meeting: title, date and app ride along with the whole transcript", async () => {
  calls.length = 0;
  await mcp.callTool("save_to_recall", { note: "Transcript from my phone", title: "Weekly sync", content: "Pat: hello", meeting: { title: "Weekly sync", date: "2026-12-12", app: "Otter" } }, inner);
  const f = calls.find((c) => c.path === "/api/save")!.form!;
  expect(f.get("meeting")).toBe("1"); expect(f.get("meeting_title")).toBe("Weekly sync"); expect(f.get("meeting_date")).toBe("2026-12-12"); expect(f.get("meeting_app")).toBe("Otter");
  calls.length = 0;
  await mcp.callTool("save_to_recall", { note: "Just a note" }, inner);
  expect(calls.find((c) => c.path === "/api/save")!.form!.get("meeting")).toBe(null);
});

test("an AI chat is saved private with its app, title and day; catch_up returns what mattered", async () => {
  calls.length = 0;
  const body = "## What mattered\n- I learn by teaching\n\n**Me:** hi\n**Claude:** hello";
  out(await mcp.callTool("save_to_recall", { note: "My meta learning chat", content: body, chat: { app: "Claude", title: "Meta learning framework", date: "2026-12-01" } }, inner));
  const f = calls.find((c) => c.path === "/api/save")!.form!;
  expect(f.get("chat")).toBe("1"); expect(f.get("chat_app")).toBe("Claude"); expect(f.get("title")).toBe("Meta learning framework"); expect(f.get("date")).toBe("2026-12-01");
  expect(f.get("meeting")).toBe(null);
  const saved = await (f.get("files") as File).text();
  expect(saved).toContain("**Me:** hi\n\n**Claude:** hello"); // turns stay their own paragraphs
  // A meeting wins over a chat flag (it has its own path); a chat with no app is credited to the calling agent.
  calls.length = 0;
  out(await mcp.callTool("save_to_recall", { note: "x", chat: { app: "" } }, inner, "ChatGPT"));
  expect(calls.find((c) => c.path === "/api/save")!.form!.get("chat_app")).toBe("ChatGPT");
  const caught = out(await mcp.callTool("catch_up", { limit: 3 }, inner));
  expect(caught[0]).toMatchObject({ title: "Meta learning framework", with: "Claude", what_mattered: "- I learn by teaching", how_it_went: "- Ask one question at a time" });
  expect(calls.some((c) => c.path === "/api/chats/recent?limit=3")).toBe(true);
});
