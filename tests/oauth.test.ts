// Connecting Claude (or any MCP app) with OAuth (oauth.ts): discovery, registration, the Allow tap, PKCE, the token
// being an agent key labelled with the app's name, refresh, and the ways it must refuse. Runs on a throwaway data folder.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
const dir = mkdtempSync(join(tmpdir(), "recall-oauth-"));
Bun.env.RECALL_DATA = dir; mkdirSync(join(dir, "library"), { recursive: true });
const oauth = await import("../app/oauth.ts");
const mcp = await import("../app/mcp.ts");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const BASE = "https://recall.example";
const CB = "https://claude.ai/api/mcp/auth_callback";
const signIn = async () => new Response("sign in", { status: 401 });
const run = (req: Request, email: string | null = "max@x.test") => oauth.door(req, BASE, async () => email, signIn).then((r) => r!);
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");

async function registerClaude(uris = [CB]) {
  const r = await run(new Request(`${BASE}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: uris }) }));
  return { status: r.status, body: await r.json() as any };
}
const authorizeUrl = (client_id: string, extra: Record<string, string> = {}) => `${BASE}/oauth/authorize?` + new URLSearchParams({ response_type: "code", client_id, redirect_uri: CB, state: "st8", code_challenge: challenge, code_challenge_method: "S256", ...extra });
async function allow(client_id: string, redirect_uri = CB) {
  const f = new FormData(); for (const [k, v] of Object.entries({ client_id, redirect_uri, state: "st8", code_challenge: challenge, decision: "allow" })) f.set(k, v);
  return run(new Request(`${BASE}/oauth/authorize`, { method: "POST", headers: { origin: BASE }, body: f }));
}
const tokenReq = (params: Record<string, string>) => run(new Request(`${BASE}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) }));

test("discovery: /mcp's 401 points at the metadata, which points at Recall's own sign-in", async () => {
  const c = oauth.challenge(BASE);
  expect(c.status).toBe(401);
  expect(c.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource"`);
  const pr = await (await run(new Request(`${BASE}/.well-known/oauth-protected-resource`))).json() as any;
  expect(pr.resource).toBe(`${BASE}/mcp`); expect(pr.authorization_servers).toEqual([BASE]);
  const as = await (await run(new Request(`${BASE}/.well-known/oauth-authorization-server`))).json() as any;
  expect(as).toMatchObject({ issuer: BASE, registration_endpoint: `${BASE}/oauth/register`, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
  expect(await oauth.door(new Request(`${BASE}/somewhere`), BASE, async () => null, signIn)).toBe(null);
});

test("the whole Claude flow: register, Allow, swap the code; the token opens Max's Recall as 'Claude'", async () => {
  const reg = await registerClaude();
  expect(reg.status).toBe(201); expect(reg.body.client_id.startsWith("rc_")).toBe(true);
  const id = reg.body.client_id;
  // Signed in: one screen with Allow. Signed out: the usual sign-in.
  const pageHtml = await (await run(new Request(authorizeUrl(id)))).text();
  expect(pageHtml).toContain("Connect Claude to your Recall?"); expect(pageHtml).toContain("claude.ai");
  expect((await run(new Request(authorizeUrl(id)), null)).status).toBe(401);
  const r = await allow(id);
  expect(r.status).toBe(302);
  const back = new URL(r.headers.get("location")!);
  expect(back.origin + back.pathname).toBe(CB); expect(back.searchParams.get("state")).toBe("st8");
  const code = back.searchParams.get("code")!;
  const t = await tokenReq({ grant_type: "authorization_code", code, redirect_uri: CB, client_id: id, code_verifier: verifier });
  const tok = await t.json() as any;
  expect(t.status).toBe(200); expect(tok.token_type).toBe("Bearer");
  expect(await mcp.agentForKey(tok.access_token)).toEqual({ email: "max@x.test", agent: "Claude" });
  // A code works once.
  expect((await tokenReq({ grant_type: "authorization_code", code, redirect_uri: CB, client_id: id, code_verifier: verifier })).status).toBe(400);
  // Refresh: a new key, the old key and old refresh token stop working.
  const r2 = await (await tokenReq({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: id })).json() as any;
  expect(await mcp.agentForKey(r2.access_token)).toEqual({ email: "max@x.test", agent: "Claude" });
  expect(await mcp.agentForKey(tok.access_token)).toBe(null);
  expect((await tokenReq({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: id })).status).toBe(400);
  // Grok's key, made the old way, is untouched and still says Grok Bot.
  const grok = await mcp.mintAgentKey("max@x.test", "Grok Bot");
  expect(await mcp.agentForKey(grok)).toEqual({ email: "max@x.test", agent: "Grok Bot" });
  expect(await mcp.agentForKey(r2.access_token)).not.toBe(null);
});

test("Claude Code: a localhost redirect on any port", async () => {
  const reg = await registerClaude(["http://localhost:3118/callback"]);
  expect(reg.status).toBe(201);
  const r = await allow(reg.body.client_id, "http://localhost:51234/callback");
  expect(r.status).toBe(302); expect(r.headers.get("location")!.startsWith("http://localhost:51234/callback?code=")).toBe(true);
});

test("refusals: plain-http redirects, a wrong verifier, an unregistered return address, another site's tap, Not now", async () => {
  expect((await registerClaude(["http://evil.example/cb"])).status).toBe(400);
  const id = (await registerClaude()).body.client_id;
  // Wrong PKCE verifier.
  const code = new URL((await allow(id)).headers.get("location")!).searchParams.get("code")!;
  expect((await tokenReq({ grant_type: "authorization_code", code, redirect_uri: CB, client_id: id, code_verifier: randomBytes(32).toString("base64url") })).status).toBe(400);
  // An address it didn't register: a Recall page, never a redirect.
  const bad = await run(new Request(authorizeUrl(id, { redirect_uri: "https://evil.example/cb" })));
  expect(bad.status).toBe(400); expect(bad.headers.get("location")).toBe(null);
  // No PKCE: sent back to the app with an error.
  const noPkce = await run(new Request(authorizeUrl(id, { code_challenge_method: "plain" })));
  expect(new URL(noPkce.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
  // A form posted from another site.
  const f = new FormData(); f.set("client_id", id); f.set("redirect_uri", CB); f.set("code_challenge", challenge); f.set("decision", "allow");
  expect((await run(new Request(`${BASE}/oauth/authorize`, { method: "POST", headers: { origin: "https://evil.example" }, body: f }))).status).toBe(403);
  // Not now.
  f.set("decision", "deny");
  const no = await run(new Request(`${BASE}/oauth/authorize`, { method: "POST", headers: { origin: BASE }, body: f }));
  expect(new URL(no.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
});

test("save_to_recall keeps a whole artifact as a file, says who saved it, and Claude is told to offer", async () => {
  let form: FormData | undefined;
  const inner: import("../app/mcp.ts").Inner = async (path, init = {}) => { if (path === "/api/save") form = init.form; return { status: 200, body: { ok: true, id: "x" } }; };
  await mcp.callTool("save_to_recall", { note: "Landing page draft for the spring launch", title: "Spring launch: landing page", content: "<!doctype html><h1>Hi</h1>", format: "html" }, inner, "Claude");
  expect(form!.get("who")).toBe("Claude");
  const file = form!.get("files") as File;
  expect(file.name).toBe("Spring launch- landing page.html"); expect(await file.text()).toBe("<!doctype html><h1>Hi</h1>");
  expect(mcp.INSTRUCTIONS).toContain("Save this to Recall?");
});
