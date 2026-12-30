// Roam's Magic Minutes come into Recall like any other meeting recorder (meetings.ts): a finished meeting is saved once,
// with its summary, action items, who was there and the transcript by speaker; one still running waits; one whose
// transcript isn't ready yet waits for the next sync. A tiny local MCP server stands in for Roam: no real service,
// sign-in or key is touched. Temp folders only.

import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const ROOT = mkdtempSync(join(tmpdir(), "recall-roam-test-"));
process.env.RECALL_DATA = ROOT;
process.env.RECALL_CONNECTORS = join(ROOT, "connectors");
process.env.ROAM_PAUSE_MS = "0";
mkdirSync(join(ROOT, "library"), { recursive: true });
const meetings = await import("../app/meetings.ts");

const VTT = `WEBVTT

00:00:01.860 --> 00:00:06.020
<v Sam Rivera>Hello there.

00:00:02.337 --> 00:00:10.440
<v Dana  Chen>Hi, Sam.

00:00:10.440 --> 00:00:12.000
<v Dana  Chen>Let's start with the trip.

00:00:12.100 --> 00:00:14.000
<v Alex Moreno>I will own the one-year roadmap.
`;
const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString(); // today's calls, whatever day the tests run
const LIST = [
  { id: "m-done", title: "Team  Integration Session", start: "2026-12-14T09:02:05-07:00", end: "2026-12-14T11:27:11-07:00", summary: "### Priorities\n- Reset milestones." },
  { id: "m-live", title: "Still going", start: ago(1), summary: "not yet" },
  { id: "m-wait", title: "Just ended", start: ago(2), end: ago(1.5), summary: "### Quick sync\n- Pending transcript." },
];
const INFO: Record<string, any> = {
  "m-done": { summary: "### Priorities\n- Reset milestones.", participants: [{ name: "Alex Moreno" }, { name: "Dana  Chen" }, { name: "Sam Rivera" }, { name: "Jo" }],
    actionItems: [{ title: "Set up the Monday meeting", description: "9 to 10:30 Mountain", complete: false, suggestedAssigneeName: "Jo" }, { title: "Done thing", complete: true }] },
  "m-wait": { summary: "### Quick sync\n- Pending transcript.", participants: [{ name: "Alex Moreno" }], actionItems: [] },
};
const asked: any[] = []; let waitReady = false, broken = false;
const text = (t: string) => ({ content: [{ type: "text", text: t }] });
function fake() {
  const make = () => {
    const s = new Server({ name: "fake-roam", version: "1" }, { capabilities: { tools: {} } });
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ["meeting_list", "meeting_info", "meeting_transcript"].map((name) => ({ name, description: name, inputSchema: { type: "object" as const } })) }));
    s.setRequestHandler(CallToolRequestSchema, async (req) => {
      const { name, arguments: a = {} } = req.params as { name: string; arguments?: any };
      asked.push({ name, a });
      if (name === "meeting_list") return text(JSON.stringify({ ok: true, meetings: LIST }));
      if (a.id === "m-broken" && broken) return { isError: true, ...text("API error 500: something broke") };
      if (name === "meeting_info") return text(JSON.stringify({ ok: true, id: a.id, ...INFO[a.id] }));
      if (a.id === "m-wait" && !waitReady) return { isError: true, ...text("API error 404: transcript_pending") };
      return text(VTT);
    });
    return s;
  };
  const http = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => t.close()); await make().connect(t);
    await t.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
  });
  return new Promise<{ url: string; stop: () => void }>((ok) => http.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(http.address() as any).port}/mcp`, stop: () => http.close() })));
}
const server = await fake();
afterAll(() => { server.stop(); rmSync(ROOT, { recursive: true, force: true }); });

const me = { id: "max", name: "Max", email: "max@example.com" };
const quiet = async <T>(fn: () => Promise<T>) => { const l = console.log, e = console.error; console.log = console.error = () => {}; try { return await fn(); } finally { console.log = l; console.error = e; } };
const saver = (into: { text: string; source: string; notes: string }[]) => async (_p: unknown, input: { files: string[]; source: string; notes: string }) => { into.push({ text: readFileSync(input.files[0], "utf8"), source: input.source, notes: input.notes }); };
const signedIn = () => {
  const f = join(ROOT, "connectors", "max", "roam.json"); mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(f, JSON.stringify({ tokens: { access_token: "t", token_type: "Bearer" }, client: { client_id: "c" }, redirect: "https://recall.example/connect/roam/callback", connected_at: new Date().toISOString(), seen: [] }));
};

test("Roam is a meeting vendor that signs in with OAuth and asks only to read meetings", () => {
  expect(meetings.isVendor("roam")).toBe(true);
  expect(meetings.VENDORS.roam.key).toBe(false);
  expect(meetings.VENDORS.roam.url).toBe("https://api.ro.am/mcp");
  expect(meetings.VENDORS.roam.scope).toBe("meetings:read user:read");
});

test("the transcript is by speaker with times, a speaker's back-to-back cues are one line, names are tidied", () => {
  expect(meetings.roamVtt(VTT)).toBe([
    "[00:00:01] Sam Rivera: Hello there.",
    "[00:00:02] Dana Chen: Hi, Sam. Let's start with the trip.",
    "[00:00:12] Alex Moreno: I will own the one-year roadmap."].join("\n"));
  expect(meetings.roamVtt("")).toBe("");
});

test("a finished meeting is saved once with its summary, actions, who was there and transcript; a running one waits", async () => {
  meetings.VENDORS.roam.url = server.url; signedIn();
  const got: { text: string; source: string; notes: string }[] = [];
  const n = await quiet(() => meetings.syncPerson("roam", me, saver(got)));
  // Only the meeting that has ended AND has its transcript is saved; "Still going" is skipped; "Just ended" waits.
  expect(n).toBe(1);
  expect(got.length).toBe(1);
  const md = got[0].text;
  expect(got[0].source).toBe("meeting:roam");
  expect(md).toContain("# Team Integration Session");
  expect(md).toContain("Date: 2026-12-14");
  expect(md).toContain("With: Alex Moreno, Dana Chen, Sam Rivera, Jo");
  expect(md).toContain("From Roam");
  expect(md).toContain("### Priorities");
  expect(md).toContain("- [ ] Set up the Monday meeting: 9 to 10:30 Mountain (Jo)");
  expect(md).toContain("- [x] Done thing");
  expect(md).toContain("[00:00:02] Dana Chen: Hi, Sam. Let's start with the trip.");
  expect(md).not.toContain("Still going");
  // The first look reaches back a year (every Magic Minutes meeting), and asks for the summary so Roam says when each meeting ended.
  const list = asked.find((x) => x.name === "meeting_list")!.a;
  expect(Math.round((Date.now() - Date.parse(list.after)) / 864e5)).toBe(365);
  expect(list.expand).toBe("summary");
  // A second pass saves nothing new while the transcript is still being made, and never twice what it has.
  const again: typeof got = [];
  expect(await quiet(() => meetings.syncPerson("roam", me, saver(again)))).toBe(0);
  expect(again.length).toBe(0);
});

test("once Roam's transcript is ready, the waiting meeting is saved (and only then)", async () => {
  waitReady = true;
  const got: { text: string; source: string; notes: string }[] = [];
  expect(await quiet(() => meetings.syncPerson("roam", me, saver(got)))).toBe(1);
  expect(got[0].text).toContain("# Just ended");
  expect(got[0].text).toContain("[00:00:01] Sam Rivera: Hello there.");
  expect(await quiet(() => meetings.syncPerson("roam", me, saver([])))).toBe(0);
  expect(meetings.status("roam", "max").connected).toBe(true);
  meetings.disconnect("roam", "max");
  expect(meetings.status("roam", "max").connected).toBe(false);
});

test("one meeting that never opens doesn't hold back the older ones, and is asked for again", async () => {
  signedIn(); LIST.unshift({ id: "m-broken", title: "Won't open", start: "2026-12-20T09:00:00-07:00", end: "2026-12-20T10:00:00-07:00", summary: "x" });
  const got: { text: string; source: string; notes: string }[] = []; broken = true;
  expect(await quiet(() => meetings.syncPerson("roam", me, saver(got)))).toBe(2);
  expect(got.some((g) => g.text.includes("Won't open"))).toBe(false);
  broken = false; expect(await quiet(() => meetings.syncPerson("roam", me, saver(got)))).toBe(1);
  expect(got.at(-1)!.text).toContain("Won't open");
});
