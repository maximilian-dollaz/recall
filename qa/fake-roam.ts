// A stand-in for Roam (its sign-in and its MCP server), for UI tests: "Connect Roam" goes through the same steps as
// the real one (Recall registers itself, the person allows it, a code comes back) and then lists made-up Magic Minutes
// meetings. Answers are shaped like Roam's own (checked against the real service, 29 Dec 2026). Never real names.
//   bun qa/fake-roam.ts 4521
import { createServer } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const port = Number(process.argv[2] ?? 4521), base = `http://127.0.0.1:${port}`;
const day = (n: number, h = 16) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() - n, h));
const iso = (n: number, plusMin = 0) => new Date(day(n).getTime() + plusMin * 60_000).toISOString();
/** Shared with boot.ts, which files a thin Granola page for the same call, so the fuller Roam one takes its place. */
export const PLANNING = { title: "Northwind Studio weekly planning", day: iso(9).slice(0, 10) };
const cue = (i: number, who: string, text: string) => `00:${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}.120 --> 00:59:00.000\n<v ${who}>${text}`;
/** The day of the call roam.spec.ts keeps private first. */
export const PRIVATE = { title: "Evening call about the barn", day: iso(12).slice(0, 10) };
/** The call roam.spec.ts expects to wait in Clarify. */
export const HELD = { title: "People who guide walks" };
const vtt = (rows: [string, string][]) => "WEBVTT\n\n" + rows.map(([w, t], i) => cue(i, w, t)).join("\n\n") + "\n";
type M = { id: string; title: string; start: string; end?: string; summary?: string; people: string[]; actions: any[]; vtt?: string };
const MEETINGS: M[] = [
  { id: "live", title: "Still talking", start: iso(0), people: ["QA"], actions: [] },
  { id: "pending", title: "Riverside School call that just ended", start: new Date(Date.now() - 36e5).toISOString(), end: new Date().toISOString(), summary: "### Quick sync\n- Waiting on its transcript.", people: ["QA"], actions: [] },
  { id: "plan", title: PLANNING.title, start: iso(9), end: iso(9, 60), summary: "### Launch\n- Northwind Studio launches in February.", people: ["Sam  Rivera", "Jo Park", "QA"],
    actions: [{ title: "Send the partner one-pager", description: "By Friday", complete: false, suggestedAssigneeName: "Jo Park" }],
    vtt: vtt([["Sam  Rivera", "Good morning, let us start with the February launch."], ["Jo Park", "The partner list is ready to go out this week."], ["Jo Park", "I will send the partner one-pager."],
      ["QA", "The venue has room for eighty people."], ["Sam  Rivera", "Then we open the doors at six and close at ten."], ["QA", "I will confirm the caterer by Friday."]]) },
  // A call whose other recording is private (roam.spec.ts saves it first): this one, with nothing hard in it, stays private too.
  { id: "private", title: "Evening call about the barn", start: iso(12), end: iso(12, 30), summary: "### Barn\n- The roof and the beams.", people: ["Jo Park", "QA"], actions: [],
    vtt: vtt([["Jo Park", "Northwind Studio could rent the barn for the winter if the roof holds."], ["QA", "I will look at the beams on Sunday."]]) },
  // Filed under People, a bucket that never shares by itself: naming the company twice makes it a question, never a share.
  { id: "held", title: HELD.title, start: iso(20), end: iso(20, 30), summary: "### Guides\n- True Nature looks for two guides, and True Nature hosts their first day.", people: ["Jo Park", "QA"], actions: [],
    vtt: vtt([["Jo Park", "True Nature needs two more guides before the spring walks begin, and I know a few good ones."], ["QA", "Let us ask them to True Nature for a day and see how they are with the group."], ["Jo Park", "The first one could come by on Thursday after lunch."]]) },
  { id: "old", title: "Riverside School first walk-through", start: iso(56), end: iso(56, 30), summary: "### Riverside School\n- Walked the land together.", people: ["Jo Park", "QA"], actions: [],
    vtt: vtt([["Jo Park", "This is the field where Riverside School would hold its land days, by the old oak."], ["QA", "I will map the paths between the barn and the river."]]) },
];
const text = (o: unknown) => ({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o) }] });
function mcp() {
  const s = new Server({ name: "fake-roam", version: "1" }, { capabilities: { tools: {} } });
  s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ["meeting_list", "meeting_info", "meeting_transcript"].map((name) => ({ name, description: name, inputSchema: { type: "object" as const } })) }));
  s.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: a = {} } = req.params as { name: string; arguments?: any }; const m = MEETINGS.find((x) => x.id === a.id);
    if (name === "meeting_list") return text({ ok: true, meetings: MEETINGS.filter((x) => !a.after || x.start > a.after).map(({ id, title, start, end, summary, people }) => ({ id, title, start, end, summary, participantCount: people.length })) });
    if (name === "meeting_info") return text({ ok: true, ...m, vtt: undefined, participants: m!.people.map((n) => ({ type: "member", name: n })), actionItems: m!.actions });
    return m?.vtt ? text(m.vtt) : { isError: true, ...text("API error 404: transcript_pending") };
  });
  return s;
}
if (import.meta.main) createServer(async (req, res) => {
  const u = new URL(req.url ?? "/", base); let raw = ""; for await (const c of req) raw += c;
  const json = (o: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (u.pathname.startsWith("/.well-known/oauth-protected-resource")) return json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["meetings:read", "user:read"] });
  if (u.pathname.startsWith("/.well-known/oauth-authorization-server")) return json({ issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
  if (u.pathname === "/oauth/register") return json({ ...JSON.parse(raw), client_id: "recall-qa" }, 201);
  if (u.pathname === "/oauth/authorize") { const b = new URL(u.searchParams.get("redirect_uri")!); b.searchParams.set("code", "qa-code"); b.searchParams.set("state", u.searchParams.get("state") ?? "");
    const no = new URL(b); no.searchParams.delete("code"); no.searchParams.set("error", "access_denied");
    res.writeHead(200, { "content-type": "text/html" }); res.end(`<!doctype html><title>Roam</title><h1>Recall wants to read your meetings</h1><a href="${b.toString().replace(/&/g, "&amp;")}">Allow</a> <a href="${no.toString().replace(/&/g, "&amp;")}">Cancel</a>`); return; }
  if (u.pathname === "/oauth/token") return json({ access_token: "qa-token", token_type: "Bearer", expires_in: 604800, refresh_token: "qa-refresh" });
  if (u.pathname !== "/mcp") return json({ error: "not found" }, 404);
  if (req.headers.authorization !== "Bearer qa-token") { res.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }); res.end(); return; }
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => t.close()); await mcp().connect(t); await t.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
}).listen(port, "127.0.0.1", () => console.log(`fake roam on ${base}`));
