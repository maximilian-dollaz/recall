// Sign in to Recall's connector with OAuth (Max, 14 Dec 2026): how Claude (claude.ai, the desktop and phone apps,
// Claude Code) and any other app that speaks MCP's sign-in connects to a person's Recall with no key to copy.
//
//   The person pastes <public address>/mcp into their app and taps Connect. The app finds this sign-in on its own
//   (the 401 from /mcp points at /.well-known/oauth-protected-resource), registers itself (/oauth/register),
//   and sends the person here (/oauth/authorize). They are already signed in to Recall in that browser (or sign in
//   with Google), tap Allow once, and the app gets a token.
//   The token IS an agent key (mcp.ts): it opens that person's library and nothing else, is stored hashed, and is
//   labelled with the app's name, so a save says it came from "Claude". Each app connection has its own key.
//
//   Rules kept: PKCE (S256) on every sign-in, codes used once within 10 minutes, redirects only to an address the app
//   registered (https, or this computer for Claude Code), and nothing happens without the person's own tap on Allow.
//   Grok's pasted keys keep working beside this.

import { join } from "node:path";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DATA } from "./paths.ts";
import * as store from "./store.ts";
import { mintAgentKey } from "./mcp.ts";
import { page, esc } from "./door.ts";

const FILE = join(DATA, "library/oauth.json");
type Client = { name: string; redirect_uris: string[]; created: string };
type Code = { email: string; client_id: string; redirect_uri: string; challenge: string; exp: number };
type Refresh = { email: string; client_id: string; created: string };
type Store = { clients: Record<string, Client>; codes: Record<string, Code>; refresh: Record<string, Refresh> };
const EMPTY: Store = { clients: {}, codes: {}, refresh: {} };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const b64url = (b: Buffer) => b.toString("base64url");
const load = (): Store => { try { return { ...structuredClone(EMPTY), ...store.read<Store>(FILE, structuredClone(EMPTY)) }; } catch { return structuredClone(EMPTY); } };
const change = (fn: (s: Store) => void) => store.update<Store>(FILE, structuredClone(EMPTY), (s) => { s.clients ??= {}; s.codes ??= {}; s.refresh ??= {}; fn(s); });
const CODE_TTL = 10 * 60_000;
const MAX_CLIENTS = 500;

const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);

// ── What an app reads first ─────────────────────────────────────────────────
export const resourceMetadata = (base: string) => json({
  resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"],
  scopes_supported: ["recall"], resource_name: "Recall",
});
export const serverMetadata = (base: string) => json({
  issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`,
  registration_endpoint: `${base}/oauth/register`, response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["recall", "offline_access"],
});
/** The 401 /mcp sends without a working key: it tells the app where to sign in. */
export const challenge = (base: string) => Response.json(
  { error: "Sign in to Recall: add this address as a connector in your app and tap Connect. (Or send your agent key: Authorization: Bearer <key>.)" },
  { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` } });

// ── Where an app may send the person back to ────────────────────────────────
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
function okRedirect(raw: string): boolean {
  let u: URL; try { u = new URL(raw); } catch { return false; }
  if (u.hash) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && LOOPBACK.has(u.hostname); // Claude Code (and other apps on this computer) listen on a local port
}
/** A loopback address matches whatever port the app picked this time; anything else must match exactly. */
function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  try {
    const a = new URL(registered), b = new URL(given);
    return a.protocol === "http:" && LOOPBACK.has(a.hostname) && a.hostname === b.hostname && b.protocol === "http:" && a.pathname === b.pathname && a.search === b.search;
  } catch { return false; }
}

// ── 1. The app registers itself ─────────────────────────────────────────────
export async function register(req: Request): Promise<Response> {
  const b: any = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return oauthError("invalid_client_metadata", "Send the app's details as JSON.");
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String).slice(0, 10) : [];
  if (!uris.length || !uris.every(okRedirect)) return oauthError("invalid_redirect_uri", "Each redirect_uri must be https, or http on localhost.");
  const name = String(b.client_name ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || "An app";
  const id = `rc_${b64url(randomBytes(18))}`, created = new Date().toISOString();
  await change((s) => {
    s.clients[id] = { name, redirect_uris: uris, created };
    const ids = Object.keys(s.clients); // a flood of registrations can't grow the file without end
    if (ids.length > MAX_CLIENTS) for (const old of ids.sort((x, y) => s.clients[x].created.localeCompare(s.clients[y].created)).slice(0, ids.length - MAX_CLIENTS)) delete s.clients[old];
  });
  return json({ client_id: id, client_id_issued_at: Math.floor(Date.parse(created) / 1000), client_name: name, redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, 201);
}

// ── 2. The person says yes ──────────────────────────────────────────────────
type Ask = { client_id: string; redirect_uri: string; state: string; challenge: string };
function readAsk(p: URLSearchParams | FormData): { ask?: Ask; client?: Client; problem?: string } {
  const g = (k: string) => String(p.get(k) ?? "");
  const client = load().clients[g("client_id")];
  if (!client) return { problem: "This app isn't registered with Recall any more. Go back to the app and connect again." };
  const redirect_uri = g("redirect_uri") || (client.redirect_uris.length === 1 ? client.redirect_uris[0] : "");
  if (!client.redirect_uris.some((r) => sameRedirect(r, redirect_uri))) return { problem: "This app asked to return somewhere it didn't register. Go back to the app and connect again." };
  return { client, ask: { client_id: g("client_id"), redirect_uri, state: g("state"), challenge: g("code_challenge") } };
}
const back = (ask: Ask, params: Record<string, string>) => {
  const u = new URL(ask.redirect_uri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (ask.state) u.searchParams.set("state", ask.state);
  return new Response(null, { status: 302, headers: { location: u.toString(), "cache-control": "no-store" } });
};

/** GET /oauth/authorize: the one screen the person sees. Signed out → the usual Google sign-in first, which returns here. */
export async function authorizePage(req: Request, email: string | null, signIn: (req: Request) => Promise<Response>): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const { ask, client, problem } = readAsk(q);
  if (!ask || !client) return page("Can't connect", esc(problem!), 400);
  // From here on, problems go back to the app (it shows them), never to an unregistered address.
  if (q.get("response_type") !== "code") return back(ask, { error: "unsupported_response_type" });
  if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(ask.challenge)) return back(ask, { error: "invalid_request", error_description: "PKCE with S256 is required." });
  if (!email) return signIn(req);
  const host = new URL(ask.redirect_uri).host;
  const hidden = Object.entries({ client_id: ask.client_id, redirect_uri: ask.redirect_uri, state: ask.state, code_challenge: ask.challenge })
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("");
  const btn = "font:inherit;font-weight:600;padding:14px 22px;border-radius:12px;width:100%;cursor:pointer;margin-top:10px";
  return page(`Connect ${esc(client.name)} to your Recall?`, `${esc(client.name)} will be able to search your Recall, read what's in it, and save new things into it, which Recall files for you. It sees your library only, and it can't delete, move or share anything.
<form method="post" action="/oauth/authorize" style="margin-top:18px">${hidden}
<button name="decision" value="allow" style="${btn};border:0;background:#2d5a46;color:#fff">Allow</button>
<button name="decision" value="deny" style="${btn};border:1px solid #9aa69f;background:none;color:inherit">Not now</button></form>
<span style="display:block;margin-top:14px;color:#6b766f;font-size:.85rem">Signed in as ${esc(email)}. You'll return to ${esc(host)}.</span>`);
}

/** POST /oauth/authorize: the person's tap. The sign-in cookie is SameSite=Lax, so another site can't tap for them. */
export async function authorizeDecision(req: Request, email: string | null, publicOrigin: string): Promise<Response> {
  const origin = req.headers.get("origin");
  if (origin && origin !== publicOrigin) return page("Can't connect", "That request didn't come from Recall's own page.", 403);
  if (!email) return page("Can't connect", "This browser isn't signed in to Recall any more. Go back to the app and connect again.", 401);
  const form = await req.formData().catch(() => null);
  if (!form) return page("Can't connect", "Go back to the app and connect again.", 400);
  const { ask, problem } = readAsk(form);
  if (!ask) return page("Can't connect", esc(problem!), 400);
  if (form.get("decision") !== "allow") return back(ask, { error: "access_denied", error_description: "The person chose not to connect." });
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(ask.challenge)) return back(ask, { error: "invalid_request" });
  const code = b64url(randomBytes(32)), now = Date.now();
  await change((s) => {
    for (const [k, c] of Object.entries(s.codes)) if (c.exp < now) delete s.codes[k];
    s.codes[hash(code)] = { email, client_id: ask.client_id, redirect_uri: ask.redirect_uri, challenge: ask.challenge, exp: now + CODE_TTL };
  });
  console.log(`[oauth] ${email} connected ${load().clients[ask.client_id]?.name ?? "an app"}`);
  return back(ask, { code });
}

// ── 3. The app swaps the code for its key ───────────────────────────────────
const label = (client: Client | undefined, id: string) => `${client?.name ?? "An app"} · ${id.slice(3, 9)}`;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function issue(email: string, client_id: string): Promise<Response> {
  const client = load().clients[client_id];
  const access = await mintAgentKey(email, label(client, client_id)); // replaces this connection's earlier key
  const refresh = `rr_${b64url(randomBytes(32))}`;
  await change((s) => {
    for (const [k, r] of Object.entries(s.refresh)) if (r.email === email && r.client_id === client_id) delete s.refresh[k]; // rotated
    s.refresh[hash(refresh)] = { email, client_id, created: new Date().toISOString() };
  });
  return json({ access_token: access, token_type: "Bearer", refresh_token: refresh, scope: "recall" });
}

export async function token(req: Request): Promise<Response> {
  const ct = req.headers.get("content-type") ?? "";
  const p = ct.includes("application/json") ? new URLSearchParams(Object.entries(((await req.json().catch(() => ({}))) ?? {}) as Record<string, string>).map(([k, v]) => [k, String(v)]))
    : new URLSearchParams(await req.text().catch(() => ""));
  const g = (k: string) => p.get(k) ?? "";
  if (g("grant_type") === "authorization_code") {
    const h = hash(g("code")); let row: Code | undefined;
    await change((s) => { row = s.codes[h]; delete s.codes[h]; }); // used once, whatever happens next
    if (!row || row.exp < Date.now()) return oauthError("invalid_grant", "This sign-in code is old or already used. Connect again.");
    if (g("client_id") && g("client_id") !== row.client_id) return oauthError("invalid_grant", "This code belongs to another app.");
    if (g("redirect_uri") && !sameRedirect(row.redirect_uri, g("redirect_uri"))) return oauthError("invalid_grant", "redirect_uri doesn't match.");
    const verifier = g("code_verifier");
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !same(b64url(createHash("sha256").update(verifier).digest()), row.challenge)) return oauthError("invalid_grant", "PKCE check failed.");
    return issue(row.email, row.client_id);
  }
  if (g("grant_type") === "refresh_token") {
    const h = hash(g("refresh_token")); const row = load().refresh[h];
    if (!row || (g("client_id") && g("client_id") !== row.client_id)) return oauthError("invalid_grant", "This connection was signed out. Connect again.");
    return issue(row.email, row.client_id);
  }
  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** Every OAuth route at the public door, or null when the path isn't one of them. */
export async function door(req: Request, base: string, email: () => Promise<string | null>, signIn: (req: Request) => Promise<Response>): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (req.method === "OPTIONS" && (path.startsWith("/.well-known/oauth-") || path.startsWith("/oauth/")))
    return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization, mcp-protocol-version" } });
  if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp")) return resourceMetadata(base);
  if (req.method === "GET" && (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/oauth-authorization-server/mcp" || path === "/.well-known/openid-configuration")) return serverMetadata(base);
  if (path === "/oauth/register" && req.method === "POST") return register(req);
  if (path === "/oauth/token" && req.method === "POST") return token(req);
  if (path === "/oauth/authorize" && req.method === "GET") return authorizePage(req, await email(), signIn);
  if (path === "/oauth/authorize" && req.method === "POST") return authorizeDecision(req, await email(), new URL(base).origin);
  return null;
}
