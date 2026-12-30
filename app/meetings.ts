// Meeting recorders (Granola, Otter, Fathom, Roam, and any other through a "send here" link): each person's meetings
// flow into their own library, on their own.
// Fathom has no sign-in for outside apps that gives the transcript, so each person pastes their own Fathom API key
// once (Fathom: Settings, API Access). It's checked before it's kept.
// Any other notetaker: each person has a private "send here" link (/in/<link>) that Zapier, or the app's own
// webhook, posts a meeting to (notes, summary, transcript). The link only saves; it can't read anything.
// Connect: GET /connect/<vendor> sends the browser to the vendor's sign-in (OAuth through its MCP server, where
// Recall registers itself as a client); the vendor sends it back to /connect/<vendor>/callback, which the public
// door finishes without needing a Recall session (an iPhone home-screen app keeps its own sign-in).
// Sync: every half hour, each connected person's new meetings are fetched (notes or summary, plus the full
// transcript when the plan includes it) and saved like any other save, one item per meeting.
// Roots, not a flood (Max, 15 Dec 2026): the first sync reaches back MEETINGS_FIRST_DAYS (30) only. Older meetings
// come in when the person asks ("Bring in older meetings", bringOlder), because every meeting also feeds the
// Company Brain and a whole history of private calls should never arrive there in one go.
// Fathom also pushes each meeting the moment it is ready (a webhook made with the person's own key, one private
// address per person, signed by Fathom and checked here), so it doesn't wait for the half-hourly pass.
// Sign-ins live outside every library (never in git or GBrain): ~/.gbrain/serve/connectors/<person>/<vendor>.json, 600.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { DATA, TWIN } from "./paths.ts";

export const VENDORS: Record<"granola" | "otter" | "fathom" | "roam", { name: string; url: string; scope?: string; key: boolean; firstDays?: number }> = {
  granola: { name: "Granola", url: "https://mcp.granola.ai/mcp", scope: undefined, key: false },
  otter: { name: "Otter", url: "https://mcp.otter.ai/mcp", scope: "profile:read conversations:read", key: false },
  fathom: { name: "Fathom", url: "https://api.fathom.ai/external/v1", scope: undefined, key: true },
  // Roam's own MCP server signs apps in with OAuth (dynamic client registration, PKCE), like Granola. Read-only scopes.
  roam: { name: "Roam", url: Bun.env.ROAM_MCP_URL ?? "https://api.ro.am/mcp", scope: "meetings:read user:read", key: false,
    // Every Magic Minutes meeting, past ones included (Max, 29 Dec 2026): a Roam is one team's office, with weeks of
    // history rather than years, so its first sync reaches back a year.
    firstDays: 365 },
};
export type Vendor = keyof typeof VENDORS;
export const isVendor = (v: unknown): v is Vendor => typeof v === "string" && v in VENDORS;

const DIR = Bun.env.RECALL_CONNECTORS ?? (TWIN ? join(DATA, "connectors") : join(Bun.env.HOME ?? "", ".gbrain/serve/connectors"));
/** How far back the first sync reaches (days). Older meetings come in only when asked (bringOlder). */
const FIRST_DAYS = Number(Bun.env.MEETINGS_FIRST_DAYS ?? 30);
const firstDays = (v: Vendor) => Math.max(VENDORS[v].firstDays ?? 0, FIRST_DAYS);
const HISTORY_FROM = "2015-01-01";
const BOOT = Date.now();

type Who = { id: string; name: string; email: string };
type Stored = { /** A sign-in link already handed out on a phone (apple-signin.ts), so a page that reloads doesn't make it old. */ link?: { url: string; at: number };
  /** The last sign-in that finished: when, and the answer that finished it (a reloaded page brings the same one again). */ signed_in_at?: string; finished?: string; redirect?: string; client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string; state?: string;
  connected_at?: string; last_sync?: string; last_error?: string; seen?: string[]; saved?: number; syncing?: string; api_key?: string;
  /** The first sync (and a "bring in older" pass) reaches back to here. */ from?: string;
  /** Something wasn't ready or couldn't be read: the next sync starts from here again, so it isn't lost. */ resume?: string;
  /** Fathom's push: its webhook id and signing secret, and the private token in the address it posts to. */ hook?: { id: string; secret: string; token: string; url: string } };

const file = (pid: string, v: Vendor) => join(DIR, pid.replace(/[^a-z0-9_-]/gi, "_"), `${v}.json`);
function read(pid: string, v: Vendor): Stored { try { return JSON.parse(readFileSync(file(pid, v), "utf8")); } catch { return {}; } }
function write(pid: string, v: Vendor, s: Stored) { const f = file(pid, v); mkdirSync(join(f, ".."), { recursive: true, mode: 0o700 }); writeFileSync(f, JSON.stringify(s, null, 2), { mode: 0o600 }); }
const patch = (pid: string, v: Vendor, fn: (s: Stored) => void) => { const s = read(pid, v); fn(s); write(pid, v, s); };

/** This one meeting isn't finished at the vendor yet; the others can still be read. */
class NotReady extends Error { constructor() { super("not ready yet"); } }
class NeedsSignIn extends Error { constructor(public url: URL) { super("sign-in needed"); } }

/** OAuth client kept in that file. `interactive` hands back the sign-in page instead of failing. */
class Provider implements OAuthClientProvider {
  authUrl?: URL;
  constructor(private pid: string, private v: Vendor, private s: Stored, private redirect: string | undefined, private interactive: boolean) {}
  get redirectUrl() { return this.redirect ?? this.s.redirect ?? ""; }
  get clientMetadata(): OAuthClientMetadata {
    const scope = VENDORS[this.v].scope;
    return { client_name: "Recall", redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", ...(scope ? { scope } : {}) };
  }
  state() { return this.s.state ?? ""; }
  clientInformation() { return this.redirect && this.s.redirect !== this.redirect ? undefined : this.s.client; }
  saveClientInformation(c: OAuthClientInformationMixed) { this.s.client = c; this.s.redirect = this.redirectUrl; patch(this.pid, this.v, (x) => { x.client = c; x.redirect = this.s.redirect; }); }
  tokens() { return this.interactive ? undefined : this.s.tokens; } // a new sign-in never leans on the old one
  saveTokens(t: OAuthTokens) { this.s.tokens = t; this.s.connected_at ??= new Date().toISOString(); write(this.pid, this.v, this.s); }
  redirectToAuthorization(u: URL) { this.authUrl = u; if (!this.interactive) throw new NeedsSignIn(u); }
  saveCodeVerifier(cv: string) { if (!this.interactive) return; /* a sync that needs a sign-in never spoils one in progress */ this.s.verifier = cv; patch(this.pid, this.v, (x) => { x.verifier = cv; }); /* only its own part: a sync may be writing down meetings meanwhile */ }
  codeVerifier() { if (!this.s.verifier) throw new Error("no sign-in in progress"); return this.s.verifier; }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "client") delete this.s.client;
    if (scope === "all" || scope === "tokens") delete this.s.tokens;
    if (scope === "all" || scope === "verifier") delete this.s.verifier;
    write(this.pid, this.v, this.s);
  }
}

/** The vendor's sign-in page for this person; `redirect` is Recall's callback as their browser sees it. */
const starting = new Map<string, Promise<URL>>();
export function startConnect(v: Vendor, person: Who, redirect: string, keep = false): Promise<URL> {
  if (!keep) return start(v, person, redirect, false);
  const k = `${v}:${person.id}`, busy = starting.get(k); if (busy) return busy; // two taps at once get one link, not two where only the last works
  const p = start(v, person, redirect, true).finally(() => starting.delete(k)); starting.set(k, p); return p;
}
async function start(v: Vendor, person: Who, redirect: string, keep: boolean): Promise<URL> {
  if (VENDORS[v].key) throw new Error(`${VENDORS[v].name} connects with a key on the Connectors page`);
  const s = read(person.id, v);
  // Each hand-out starts the 30 minutes again, so a link just copied is never about to be replaced.
  if (keep && s.state && s.verifier && s.link?.url.includes(s.state) && Date.now() - s.link.at < 30 * 60_000) { s.link.at = Date.now(); write(person.id, v, s); return new URL(s.link.url); }
  s.state = `${person.id}.${randomBytes(16).toString("hex")}`;
  patch(person.id, v, (x) => { delete x.link; x.state = s.state; }); // the old sign-in (and what is wrong with it) stays until the new one is finished: cancelling changes nothing
  const p = new Provider(person.id, v, s, redirect, true);
  await auth(p, { serverUrl: VENDORS[v].url, scope: VENDORS[v].scope });
  if (!p.authUrl) throw new Error(`${VENDORS[v].name} didn't send a sign-in page`);
  if (keep) patch(person.id, v, (x) => { x.link = { url: p.authUrl!.toString(), at: Date.now() }; });
  return p.authUrl;
}

/** The person a returning sign-in belongs to: the state names them, and it must match what was stored. */
export const personOfState = (state: string) => state.split(".")[0] ?? "";

/** Back from the vendor with ?state&code. Only the sign-in that was started for this person can finish. */
export async function finishConnect(v: Vendor, person: Who, state: string, code: string): Promise<void> {
  const s = read(person.id, v), answer = createHash("sha256").update(`${state} ${code}`).digest("hex");
  if (s.tokens && s.finished === answer && Date.now() - Date.parse(s.signed_in_at ?? "") < 36e5) return; // the page it finished on, reloaded
  if (!s.state || s.state !== state || !state.startsWith(`${person.id}.`)) throw new Error(`This sign-in link is old. Tap Connect ${VENDORS[v].name} again.`);
  await auth(new Provider(person.id, v, s, undefined, false), { serverUrl: VENDORS[v].url, authorizationCode: code, scope: VENDORS[v].scope });
  delete s.state; delete s.verifier; delete s.link; delete s.last_error; s.signed_in_at = new Date().toISOString(); s.finished = answer;
  s.seen ??= [];
  write(person.id, v, s);
}

/** Use a sign-in this person already gave another app on this server (the Soul Map's Otter, say). */
export function adopt(v: Vendor, pid: string, from: { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; redirect?: string }) {
  if (read(pid, v).tokens || !from.tokens) return false;
  write(pid, v, { client: from.client, tokens: from.tokens, redirect: from.redirect, connected_at: new Date().toISOString(), seen: [] });
  return true;
}

export function status(v: Vendor, pid: string) {
  const s = read(pid, v);
  return { connected: !!(s.tokens || s.api_key), connected_at: s.connected_at, signed_in_at: s.signed_in_at, last_sync: s.last_sync, saved: s.saved ?? 0, syncing: !!s.syncing, error: s.last_error,
    from: s.from ?? (s.connected_at ? new Date(Date.parse(s.connected_at) - firstDays(v) * 864e5).toISOString() : undefined), push: !!s.hook };
}
export function disconnect(v: Vendor, pid: string) { const s = read(pid, v); if (s.hook && s.api_key) fathomUnhook(s.api_key, s.hook.id); rmSync(file(pid, v), { force: true }); }
export const connected = (v: Vendor, pid: string) => existsSync(file(pid, v)) && !!(read(pid, v).tokens || read(pid, v).api_key);

/** Keep this person's key for a vendor that connects with one (Fathom), after checking that it works. */
export async function setKey(v: Vendor, pid: string, key: string): Promise<void> {
  if (!VENDORS[v].key) throw new Error(`${VENDORS[v].name} connects by signing in`);
  key = key.trim().replace(/^bearer\s+/i, "");
  if (!key || key.length > 500 || /\s/.test(key)) throw new Error(`Paste the whole ${VENDORS[v].name} API key.`);
  const r = await fathomGet(key, "/meetings", {}).catch((e) => ({ error: String((e as Error).message ?? e) }));
  if ("error" in r) throw new Error(/401|403/.test(r.error) ? `${VENDORS[v].name} didn't accept that key. Copy it again from Fathom: Settings, API Access.` : `Couldn't reach ${VENDORS[v].name} just now. Try again in a minute.`);
  const s = read(pid, v);
  if (s.hook && s.api_key) await fathomUnhook(s.api_key, s.hook.id);
  write(pid, v, { ...s, api_key: key, connected_at: new Date().toISOString(), seen: s.seen ?? [], last_error: undefined, hook: undefined });
  await fathomHook(pid, key).catch((e) => console.error(`[meetings] ${pid} fathom push not set up: ${String((e as Error).message ?? e).slice(0, 160)}`));
}

// ── Fathom's push ────────────────────────────────────────────────────────────
// Made with the person's own key, so it fires for their own recordings. Only on a public https address (a localhost
// test can't be reached from Fathom; it still gets meetings from the half-hourly pass).
let PUBLIC = "";
export function usePublicUrl(u: string) { PUBLIC = u.replace(/\/$/, ""); }
async function fathomHook(pid: string, key: string) {
  if (!/^https:\/\//.test(PUBLIC) || /localhost|127\.0\.0\.1/.test(PUBLIC)) return;
  const token = randomBytes(24).toString("base64url"), url = `${PUBLIC}/hook/fathom/${pid}.${token}`;
  const r = await fetch(VENDORS.fathom.url + "/webhooks", { method: "POST", headers: { "X-Api-Key": key, "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ destination_url: url, triggered_for: ["my_recordings", "shared_external_recordings"], include_transcript: true, include_summary: true, include_action_items: true }) });
  if (!r.ok) throw new Error(`Fathom ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const d: any = await r.json();
  if (!d?.id || !d?.secret) throw new Error("Fathom made the push without an id or secret");
  patch(pid, "fathom", (x) => { x.hook = { id: String(d.id), secret: String(d.secret), token, url }; });
  console.log(`[meetings] ${pid} fathom: push on`);
}
async function fathomUnhook(key: string, id: string) {
  await fetch(`${VENDORS.fathom.url}/webhooks/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "X-Api-Key": key }, signal: AbortSignal.timeout(20_000) }).catch(() => {});
}
/** Fathom's signature: HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<raw body>" with the base64 part of the secret. */
export function fathomSigned(secret: string, headers: Headers, raw: string, now = Date.now()): boolean {
  const id = headers.get("webhook-id") ?? "", ts = headers.get("webhook-timestamp") ?? "", sigs = headers.get("webhook-signature") ?? "";
  if (!id || !/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const want = new Bun.CryptoHasher("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${ts}.${raw}`).digest("base64");
  return sigs.split(" ").some((s) => { const got = s.split(",")[1] ?? ""; return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want)); });
}
/** A meeting Fathom pushed to /hook/fathom/<person>.<token>. Returns the title saved, or null when it isn't theirs. */
export async function fathomPushed(token: string, headers: Headers, raw: string, people: (pid: string) => Promise<Who | null>, save: Saver): Promise<string | null> {
  const i = token.indexOf("."); if (i <= 0) return null;
  const pid = token.slice(0, i), s = read(pid, "fathom");
  if (!s.hook || !s.api_key) return null;
  const a = Buffer.from(token.slice(i + 1)), b = Buffer.from(s.hook.token);
  if (a.length !== b.length || !timingSafeEqual(a, b) || !fathomSigned(s.hook.secret, headers, raw)) return null;
  const person = await people(pid); if (!person) return null;
  const m = JSON.parse(raw); const one = fathomMeeting(m); if (!one) return null;
  if ((s.seen ?? []).includes(one.meeting.id)) return one.meeting.title;
  await saveMeeting(person, save, one.meeting, one.body, "fathom", "Fathom");
  patch(pid, "fathom", (x) => { x.seen = [...new Set([...(x.seen ?? []), one.meeting.id])]; x.saved = (x.saved ?? 0) + 1; });
  return one.meeting.title;
}

/** Reach further back on the next sync: `days` before today (meetings already in Recall are skipped). */
export function bringOlder(v: Vendor, pid: string, days: number) {
  patch(pid, v, (x) => { x.from = new Date(Date.now() - Math.max(1, Math.min(days, 3650)) * 864e5).toISOString(); delete x.last_sync; delete x.resume; });
}

async function withClient<T>(v: Vendor, pid: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const s = read(pid, v);
  if (!s.tokens) throw new Error(`${VENDORS[v].name} isn't connected`);
  const client = new Client({ name: "recall", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(VENDORS[v].url), { authProvider: new Provider(pid, v, s, undefined, false) }));
    return await fn(client);
  } catch (e) {
    if (e instanceof NeedsSignIn || /unauthori[sz]ed|invalid_token|invalid_grant|401/i.test(String(e))) throw new Error(`${VENDORS[v].name} sign-in expired. Tap Connect ${VENDORS[v].name} again.`);
    // A Roam admin says yes to each new app once (Roam's default); the sign-in itself is fine and is kept.
    if (v === "roam" && /approv/i.test(String(e))) throw new Error("Roam needs an admin's OK for Recall. In Roam: Administration, then Developer, then approve Recall. Your meetings come in after that, nothing else to do here.");
    throw e;
  } finally { await client.close().catch(() => {}); }
}
export { withClient as withVendor };

/** A tool's text, as JSON when it is JSON; Otter wraps its JSON in another text envelope, peeled here. */
async function call(c: Client, name: string, args: Record<string, unknown>): Promise<any> {
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
  let v: any = ((r.content as { type: string; text?: string }[] | undefined) ?? []).filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n");
  if (r.isError) throw new Error(`${name}: ${String(v).slice(0, 200)}`);
  for (let i = 0; i < 4 && typeof v === "string"; i++) {
    try { v = JSON.parse(v); } catch { return v; }
    const parts = v?.content ?? v?.result?.content;
    if (Array.isArray(parts) && parts.every((p: any) => p?.type === "text")) v = parts.map((p: any) => p.text ?? "").join("\n");
  }
  return v;
}

type Meeting = { id: string; title: string; date: string; attendees: string[]; summary?: string };
const unescape = (s: string) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const ymd = (d: Date) => d.toISOString().slice(0, 10);

// ── Granola ──────────────────────────────────────────────────────────────────
// list_meetings answers in tagged text: <meeting id="…" title="…" meeting_at="…"> with <known_participants>.
// get_meetings: the notes and AI summary, wrapped in guidance written for AI assistants (stripped).
// get_meeting_transcript: JSON {meetings:[{transcript, truncated, next_offset}]}, "Microphone" is the recorder.
async function granolaList(c: Client, since: Date | null): Promise<Meeting[]> {
  const out: Meeting[] = []; let cursor: string | undefined;
  for (let page = 0; page < 30; page++) {
    const args: Record<string, unknown> = { limit: 200, time_range: "custom", from_date: HISTORY_FROM, to_date: ymd(new Date(Date.now() + 864e5)), ...(since ? { updated_after: since.toISOString() } : {}), ...(cursor ? { cursor } : {}) };
    const t = String(await call(c, "list_meetings", args));
    for (const m of t.matchAll(/<meeting\b([^>]*)>([\s\S]*?)<\/meeting>/gi)) {
      const a = (k: string) => new RegExp(`\\b${k}="([^"]*)"`, "i").exec(m[1])?.[1];
      const id = a("id"); if (!id) continue;
      const people = /<known_participants>([\s\S]*?)<\/known_participants>/i.exec(m[2])?.[1] ?? "";
      out.push({ id, title: unescape(a("title") ?? "Meeting"), date: a("meeting_at") ?? a("date") ?? "", attendees: people.split(",").map((x) => unescape(x.replace(/\([^)]*\)/g, "").trim())).filter((x) => x && x !== "Unknown") });
    }
    cursor = /next_cursor="([^"]+)"/.exec(t)?.[1];
    if (!cursor || /has_more="false"/.test(t)) break;
  }
  return out;
}
/** Granola's answer for one meeting. `pending`: it's still on, or still being written up, so it isn't filed yet. Granola
 *  says so in a sentence inside <summary> ("No summary yet. This meeting is still being recorded..."), or by listing the
 *  meeting under <upcoming_meetings>. Those once passed for notes: the page was filed empty and never read again. */
export function granolaRead(raw: string): { notes: string; pending: boolean } {
  const live = /<upcoming_meetings?\b/i.test(raw);
  const i = raw.indexOf("<meetings_data"); let t = i >= 0 ? raw.slice(i) : raw;
  const tag = (k: string) => { const m = new RegExp(`<${k}\\b([^>]*)>([\\s\\S]*?)</${k}>`, "i").exec(t); return { attrs: m?.[1] ?? "", text: (m?.[2] ?? "").replace(/<[^>]+>/g, "").trim() }; };
  const sum = tag("summary"), note = /^No (summary|notes)\b/i;
  const yet = /^No summary yet\b/i.test(sum.text) || /status="(processing|pending|in_progress)"/i.test(sum.attrs);
  const none = yet || !sum.text || (/status="empty"/i.test(sum.attrs) || /^No summary\b/i.test(sum.text)) && sum.text.length < 400;
  const typed = [tag("private_notes").text, tag("notes").text].some((x) => x && !note.test(x));
  if (live && i < 0) return { notes: "", pending: true };
  if (/<summary\b/i.test(t) && none) { if (!typed) return { notes: "", pending: live || yet }; t = t.replace(/<summary\b[^>]*>[\s\S]*?<\/summary>/gi, ""); }
  t = t.replace(/<transcript\b[^>]*>[\s\S]*?<\/transcript>/gi, "").replace(/<upcoming_meetings\b[\s\S]*?<\/upcoming_meetings>/gi, ""); // guidance for AI assistants, not the meeting
  return { notes: unescape(t.replace(/<\/?(meetings_data|meeting|known_participants|folders|private_notes|summary|notes?)\b[^>]*>/gi, "\n")).replace(/\n\s*\n(\s*\n)+/g, "\n\n").trim(), pending: live || yet };
}
async function granolaNotes(c: Client, m: Meeting): Promise<string> {
  // A failed read (Granola's rate limit, say) throws: the meeting is tried again next sync, never saved as an error page.
  const r = granolaRead(String(await call(c, "get_meetings", { meeting_ids: [m.id] })));
  if (r.pending && Date.now() - (Date.parse(m.date) || 0) < 2 * 864e5) throw new NotReady(); // after two days, whatever is there
  return r.notes;
}
async function granolaTranscript(c: Client, id: string, me: string): Promise<string> {
  let out = "", offset = 0;
  for (let page = 0; page < 15; page++) {
    // Granola's free plan has no transcripts: that's an empty transcript for good. Anything else (its rate limit, say)
    // throws, so the meeting waits for the next sync instead of being saved without the transcript it should have.
    const r = await call(c, "get_meeting_transcript", { meeting_ids: [id], ...(offset ? { offset } : {}) }).catch((e) => { if (!/rate.?limit|too many|429/i.test(String(e)) && /only available to paid|paid granola tier/i.test(String(e))) return null; throw e; });
    const m = r?.meetings?.[0]; const text = typeof m?.transcript === "string" ? m.transcript : "";
    if (!text) break;
    out += text;
    if (!m.truncated || !m.next_offset || m.next_offset <= offset) break;
    offset = m.next_offset;
  }
  return out.replace(/^Microphone:/gm, `${me}:`).replace(/^System audio \(([^)]+)\):/gm, "$1:").replace(/^System audio:/gm, "Others:").replace(/\n{2,}/g, "\n");
}

// ── Otter ────────────────────────────────────────────────────────────────────
// otter_search pages through conversations ({results, next_cursor}); otter_fetch gives the transcript text.
async function otterList(c: Client, since: Date | null): Promise<Meeting[]> {
  const out: Meeting[] = []; let cursor: string | undefined;
  const after = since ? `${since.getFullYear()}/${String(since.getMonth() + 1).padStart(2, "0")}/${String(since.getDate()).padStart(2, "0")}` : undefined;
  for (let page = 0; page < 200; page++) {
    const r = await call(c, "otter_search", { ...(after ? { created_after: after } : {}), page_size: 25, include_shared_meetings: true, ...(cursor ? { cursor } : {}) });
    for (const h of (r?.results ?? []) as any[]) {
      if (!h?.id || /^0s$/.test(String(h.duration ?? ""))) continue;
      out.push({ id: String(h.id), title: String(h.title ?? "Meeting"), date: String(h.start_time ?? ""), attendees: [], summary: h.short_summary });
    }
    cursor = r?.next_cursor; if (!cursor) break;
  }
  return out;
}
async function otterTranscript(c: Client, id: string): Promise<{ text: string; summary?: string }> {
  const m = await call(c, "otter_fetch", { id }).catch(() => null);
  return { text: typeof m?.text === "string" ? m.text : typeof m === "string" ? m : "", summary: m?.summary ?? m?.short_summary };
}

// ── Roam ─────────────────────────────────────────────────────────────────────
// Roam's "Magic Minutes". meeting_list pages through {meetings, nextCursor}; with expand=summary each meeting also says
// when it ended (a meeting still running has no end and waits). meeting_info gives the summary, action items and who was
// there; meeting_transcript gives WebVTT ("<v Name>" speaker tags), or a 404 transcript_pending (the transcript is still
// being made: the meeting waits for the next sync, two days at most) or transcript_unavailable (never transcribed: notes only).
// A personal sign-in sees the meetings its owner was in or was shared, so each person's own Roam brings their own.
// Roam allows 1 request a second, so each meeting's two reads are spaced out.
const ROAM_PAUSE = Number(Bun.env.ROAM_PAUSE_MS ?? 1100);
const spaces = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
async function roamList(c: Client, since: Date | null): Promise<Meeting[]> {
  const out: Meeting[] = []; let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const r = await call(c, "meeting_list", { limit: 10, expand: "summary", ...(since ? { after: since.toISOString() } : {}), ...(cursor ? { cursor } : {}) });
    for (const m of (r?.meetings ?? []) as any[]) {
      if (!m?.id || !m.end) continue; // still running: its notes and transcript aren't final
      out.push({ id: String(m.id), title: spaces(m.title) || "Meeting", date: String(m.start ?? ""), attendees: [], summary: typeof m.summary === "string" ? m.summary : undefined });
    }
    cursor = r?.nextCursor || r?.next_cursor || undefined; if (!cursor) break;
    await Bun.sleep(ROAM_PAUSE);
  }
  return out;
}
/** Roam's WebVTT as lines of "[hh:mm:ss] Name: words", a speaker's back-to-back cues joined into one line. */
export function roamVtt(vtt: string): string {
  const out: { at: string; who: string; text: string }[] = []; let at = "";
  for (const line of String(vtt ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const t = /^(\d\d:\d\d:\d\d)\.\d+\s+-->/.exec(line); if (t) { at = t[1]; continue; }
    const v = /^<v ([^>]*)>(.*)$/.exec(line); if (!v) continue;
    const who = spaces(v[1]) || "Speaker", text = spaces(v[2]); if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.who === who) last.text += " " + text; else out.push({ at, who, text });
  }
  return out.map((x) => `[${x.at}] ${x.who}: ${x.text}`).join("\n");
}
export function roamNotes(info: any): string {
  const actions = ((info?.actionItems ?? []) as any[]).filter((a) => a?.title)
    .map((a) => `- [${a.complete ? "x" : " "}] ${spaces(a.title)}${a.description ? `: ${spaces(a.description)}` : ""}${a.suggestedAssigneeName ? ` (${spaces(a.suggestedAssigneeName)})` : ""}`);
  return [typeof info?.summary === "string" ? info.summary.trim() : "", actions.length ? `### Action items\n\n${actions.join("\n")}` : ""].filter(Boolean).join("\n\n");
}
async function roamBody(c: Client, m: Meeting): Promise<Body> {
  const info = await call(c, "meeting_info", { id: m.id, maxParticipants: 50 });
  await Bun.sleep(ROAM_PAUSE);
  const raw = await call(c, "meeting_transcript", { id: m.id }).catch((e) => { if (/transcript_unavailable/.test(String(e))) return "";
    if (!/transcript_pending/.test(String(e))) throw e;
    if (Date.now() - (Date.parse(m.date) || 0) > 2 * 864e5) return ""; // it never came: the summary is saved on its own
    throw new NotReady(); });
  const attendees = [...new Set(((info?.participants ?? []) as any[]).map((p) => spaces(p?.name || p?.email)).filter(Boolean))];
  await Bun.sleep(ROAM_PAUSE);
  return { notes: roamNotes(info) || m.summary || "", transcript: roamVtt(typeof raw === "string" ? raw : ""), attendees };
}

// ── Fathom ───────────────────────────────────────────────────────────────────
// GET /meetings pages through { items, next_cursor }; with include_summary, include_transcript and include_action_items
// each meeting comes whole, so one listing is the whole sync. Those listings count as "heavy" (30 a minute), so pages
// go slowly and a 429 waits for Retry-After.
async function fathomGet(key: string, path: string, q: Record<string, string>): Promise<any> {
  const u = new URL(VENDORS.fathom.url + path); for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(u, { headers: { "X-Api-Key": key, accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
    if (r.status === 429 && attempt < 4) { await Bun.sleep(1000 * Math.min(120, Number(r.headers.get("retry-after")) || 30)); continue; }
    if (!r.ok) throw new Error(`Fathom ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return r.json();
  }
}
/** `attendees` is for a vendor whose listing doesn't say who was there (Roam): it's filled in when the meeting is read. */
type Body = { notes: string; transcript: string; attendees?: string[] };
const FATHOM_PAUSE = Number(Bun.env.FATHOM_PAUSE_MS ?? 2500);
/** One Fathom meeting (an item of GET /meetings, or a pushed one: the same shape), with its notes and transcript. */
function fathomMeeting(m: any): { meeting: Meeting; body: Body } | null {
  if (m?.recording_id == null) return null;
  const id = String(m.recording_id);
  const people = ((m.calendar_invitees ?? []) as any[]).map((i) => i?.name || i?.email).filter(Boolean);
  const meeting = { id, title: String(m.meeting_title || m.title || "Meeting"), date: String(m.recording_start_time || m.scheduled_start_time || m.created_at || ""), attendees: people };
  const actions = ((m.action_items ?? []) as any[]).filter((a) => a?.description)
    .map((a) => `- [${a.completed ? "x" : " "}] ${a.description}${a.assignee?.name || a.assignee?.email ? ` (${a.assignee.name || a.assignee.email})` : ""}`);
  const notes = [m.default_summary?.markdown_formatted ?? "", actions.length ? `### Action items\n\n${actions.join("\n")}` : "", m.share_url ? `Recording: ${m.share_url}` : ""].filter(Boolean).join("\n\n");
  const transcript = ((m.transcript ?? []) as any[]).map((t) => `${t?.timestamp ? `[${t.timestamp}] ` : ""}${t?.speaker?.display_name ?? "Speaker"}: ${t?.text ?? ""}`).join("\n");
  return { meeting, body: { notes, transcript } };
}
async function fathomList(key: string, since: Date | null): Promise<{ list: Meeting[]; bodies: Map<string, Body> }> {
  const list: Meeting[] = [], bodies = new Map<string, Body>(); let cursor: string | undefined;
  for (let page = 0; page < 500; page++) {
    const d = await fathomGet(key, "/meetings", { include_summary: "true", include_transcript: "true", include_action_items: "true",
      ...(since ? { created_after: since.toISOString() } : {}), ...(cursor ? { cursor } : {}) });
    for (const m of (d?.items ?? []) as any[]) { const one = fathomMeeting(m); if (one) { list.push(one.meeting); bodies.set(one.meeting.id, one.body); } }
    cursor = d?.next_cursor || undefined; if (!cursor) break;
    await Bun.sleep(FATHOM_PAUSE);
  }
  return { list, bodies };
}

/** One vendor's meetings, the same shape whichever way the vendor is reached. */
type Source = { list: (since: Date | null) => Promise<Meeting[]>; body: (m: Meeting) => Promise<Body> };
async function withSource<T>(v: Vendor, person: Who, fn: (src: Source) => Promise<T>): Promise<T> {
  if (v === "fathom") {
    const key = read(person.id, v).api_key; if (!key) throw new Error("Fathom isn't connected");
    let bodies = new Map<string, Body>();
    try {
      return await fn({ list: async (since) => { const r = await fathomList(key, since); bodies = r.bodies; return r.list; }, body: async (m) => bodies.get(m.id) ?? { notes: "", transcript: "" } });
    } catch (e) { if (/Fathom 40[13]/.test(String(e))) throw new Error("Fathom stopped accepting the key. Paste a new one on the Connectors page."); throw e; }
  }
  return withClient(v, person.id, (c) => fn({
    list: (since) => v === "granola" ? granolaList(c, since) : v === "roam" ? roamList(c, since) : otterList(c, since),
    body: async (m) => {
      if (v === "granola") return { notes: await granolaNotes(c, m), transcript: await granolaTranscript(c, m.id, person.name) };
      if (v === "roam") return roamBody(c, m);
      const t = await otterTranscript(c, m.id); return { notes: t.summary ?? m.summary ?? "", transcript: t.text };
    },
  }));
}

export type Saver = (person: Who, input: { notes: string; files: string[]; source: string }) => Promise<unknown>;

/** Fetch this person's new meetings from one vendor and save each one. Returns how many were saved. */
export async function syncPerson(v: Vendor, person: Who, save: Saver): Promise<number> {
  const s = read(person.id, v);
  if (!s.tokens && !s.api_key) return 0;
  // One sync at a time per person and vendor (a first sync of hundreds of meetings takes a while).
  // A sync this process started is still running; one from before a restart is over and picks up where it stopped.
  if (s.syncing && Date.parse(s.syncing) >= BOOT) return 0;
  patch(person.id, v, (x) => { x.syncing = new Date().toISOString(); });
  const since = s.resume ? new Date(s.resume) : s.last_sync ? new Date(Date.parse(s.last_sync) - 2 * 864e5) : new Date(Date.parse(s.from ?? "") || Date.now() - firstDays(v) * 864e5);
  const seen = new Set(s.seen ?? []);
  let saved = 0, left = false, failed = 0;
  try {
    saved = await withSource(v, person, async (src) => {
      const listed = await src.list(since);
      // The twin takes a handful per sync, so a test never pulls (and pays to sort) someone's whole history.
      const all = listed.filter((m) => !seen.has(m.id)), fresh = all.slice(0, TWIN ? 8 : Infinity); left = fresh.length < all.length;
      console.log(`[meetings] ${person.id} ${v}: ${fresh.length} new of ${listed.length} listed`);
      let n = 0;
      for (const m of fresh) {
        // Digestion: what can't be read now is left for the next pass, never filed as an error page.
        let b: Body; try { b = await src.body(m); } catch (e) { left = true; console.error(`[meetings] ${person.id} ${v}: one meeting not read yet (${String(e).slice(0, 120)}), next sync tries again`); if (e instanceof NotReady) continue;
          // One meeting that never opens must not hold back every older one; three in a row means the vendor is down or busy.
          if (++failed >= 3) break; continue; }
        failed = 0;
        const { notes, transcript } = b;
        // Nothing written yet: a meeting from the last day is probably still being summarised, so it waits;
        // an older one that's still empty (a few words, no summary) is not worth a page.
        if (!notes.trim() && transcript.replace(/\[[^\]]*\]|Speaker[^:\n]{0,20}:|\s/g, "").length < 200) {
          if (Date.now() - (Date.parse(m.date) || 0) < 864e5) continue;
          seen.add(m.id); patch(person.id, v, (x) => { x.seen = [...seen]; }); continue;
        }
        await saveMeeting(person, save, m, b, v, VENDORS[v].name);
        seen.add(m.id); n++;
        patch(person.id, v, (x) => { x.seen = [...seen]; x.saved = (x.saved ?? 0) + 1; }); // a crash mid-run never saves a meeting twice
      }
      return n;
    });
    patch(person.id, v, (x) => { x.last_sync = new Date().toISOString(); delete x.last_error; if (left) x.resume = since.toISOString(); else delete x.resume; });
  } catch (e) {
    if ((e as any)?.code === "intake-full") { patch(person.id, v, (x) => { delete x.last_error; }); return saved; } // ten waiting: the rest come after
    const msg = String((e as Error).message ?? e).slice(0, 200);
    patch(person.id, v, (x) => { x.last_error = msg; });
    console.error(`[meetings] ${person.id} ${v}: ${msg}`);
  } finally { patch(person.id, v, (x) => { delete x.syncing; }); }
  return saved;
}

/** One meeting as a markdown page in this person's library, filed like any other save. */
async function saveMeeting(person: Who, save: Saver, m: Meeting, b: Body, source: string, from: string) {
  const day = m.date ? (isNaN(Date.parse(m.date)) ? m.date : new Date(m.date).toISOString().slice(0, 10)) : "";
  const who = m.attendees.length ? m.attendees : b.attendees ?? [];
  const md = [`# ${m.title}`, [day && `Date: ${day}`, who.length && `With: ${who.join(", ")}`, `From ${from}`].filter(Boolean).join("  \n"),
    "", "## Notes", "", b.notes || "(no notes)", ...(b.transcript ? ["", "## Transcript", "", b.transcript] : [])].join("\n");
  const tmp = join(tmpdir(), `meeting-${person.id}-${source}-${m.id.replace(/[^\w-]/g, "_")}-${randomBytes(4).toString("hex")}`); mkdirSync(tmp, { recursive: true });
  const path = join(tmp, `${`${day} ${m.title}`.trim().replace(/[/\\:*?"<>|]+/g, "-").slice(0, 90) || "Meeting"}.md`); writeFileSync(path, md);
  try { await save(person, { notes: `Meeting from ${from}: ${m.title}${day ? ` (${day})` : ""}.`, files: [path], source: `meeting:${source}` }); }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}

// ── A pasted transcript ──────────────────────────────────────────────────────
// Granola's free plan gives outside apps only the summary, though its own app shows the whole transcript. So the
// person copies the transcript there and pastes it into Recall: it's saved as a meeting, like one that synced.
export async function pasted(person: Who, save: Saver, input: { title?: string; date?: string; text: string; app?: string }): Promise<{ title: string }> {
  const text = String(input.text ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 2_000_000);
  if (text.replace(/\s/g, "").length < 40) throw new Error("Paste the meeting's transcript (or notes) first.");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? "")) ? String(input.date) : new Date().toISOString().slice(0, 10);
  const title = String(input.title ?? "").trim().slice(0, 200) || `Meeting on ${day}`;
  const app = String(input.app ?? "Granola").trim().slice(0, 40) || "Granola";
  await saveMeeting(person, save, { id: randomBytes(6).toString("hex"), title, date: day, attendees: [] }, { notes: "", transcript: text }, "paste", `${app} (pasted)`);
  return { title };
}

// ── Any other notetaker: a private "send here" link ─────────────────────────
// The link is /in/<person id>.<secret>. Making a new one stops the old one. Kept with the person's sign-ins (600).
type Inbound = { secret?: string; made?: string; last?: string; saved?: number };
const inboundFile = (pid: string) => join(DIR, pid.replace(/[^a-z0-9_-]/gi, "_"), "inbound.json");
function readInbound(pid: string): Inbound { try { return JSON.parse(readFileSync(inboundFile(pid), "utf8")); } catch { return {}; } }
function writeInbound(pid: string, x: Inbound) { const f = inboundFile(pid); mkdirSync(join(f, ".."), { recursive: true, mode: 0o700 }); writeFileSync(f, JSON.stringify(x, null, 2), { mode: 0o600 }); }
const linkOf = (pid: string, secret: string) => `${pid}.${secret}`;
/** This person's link token, made the first time it's asked for. `fresh` makes a new one (the old one stops). */
export function inboundToken(pid: string, fresh = false): string {
  const x = readInbound(pid);
  if (!x.secret || fresh) { x.secret = randomBytes(24).toString("base64url"); x.made = new Date().toISOString(); writeInbound(pid, x); }
  return linkOf(pid, x.secret);
}
export function inboundStatus(pid: string) { const x = readInbound(pid); return { made: !!x.secret, last: x.last, saved: x.saved ?? 0 }; }
/** The person a link belongs to, or null. Compared in constant time. */
export function inboundPerson(token: string): string | null {
  const i = token.lastIndexOf("."); if (i <= 0) return null;
  const pid = token.slice(0, i), secret = readInbound(pid).secret; if (!secret) return null;
  const a = Buffer.from(token), b = Buffer.from(linkOf(pid, secret));
  return a.length === b.length && timingSafeEqual(a, b) ? pid : null;
}
const pick = (o: any, ...keys: string[]) => { for (const k of keys) { const v = k.split(".").reduce((x, p) => x?.[p], o); if (v != null && v !== "") return v; } return undefined; };
const asText = (v: unknown): string => v == null ? "" : typeof v === "string" ? v
  : Array.isArray(v) ? v.map((t: any) => typeof t === "string" ? t : t && (t.text || t.sentence) ? `${t.speaker_name ?? t.speaker?.display_name ?? t.speaker ?? "Speaker"}: ${t.text ?? t.sentence}` : JSON.stringify(t)).join("\n")
  : typeof v === "object" ? (pick(v, "markdown_formatted", "markdown", "text", "overview") as string) ?? JSON.stringify(v) : String(v);

/** A meeting posted to someone's link: JSON (title, notes or summary, transcript, date, attendees, app), a form, or plain text. */
export async function receive(req: Request, person: Who, save: Saver): Promise<{ title: string }> {
  const type = req.headers.get("content-type") ?? "";
  let b: any;
  if (type.includes("json")) b = await req.json().catch(() => { throw new Error("That wasn't readable JSON."); });
  else if (type.includes("form")) b = Object.fromEntries((await req.formData()).entries());
  else b = { notes: await req.text() };
  if (Array.isArray(b)) b = b[0];
  b = b?.data && typeof b.data === "object" && !Array.isArray(b.data) ? { ...b, ...b.data } : b ?? {};
  const notes = asText(pick(b, "notes", "summary", "default_summary", "overview", "body", "text", "content"));
  const transcript = asText(pick(b, "transcript", "sentences", "transcript_text"));
  if ((notes + transcript).trim().length < 20) throw new Error("Nothing to save: send the meeting's notes, summary or transcript.");
  const app = String(pick(b, "app", "source", "from") ?? "").trim().slice(0, 40) || "another notetaker";
  const title = String(pick(b, "title", "meeting_title", "name", "subject", "topic") ?? "").trim().slice(0, 200) || `Meeting from ${app}`;
  const att = pick(b, "attendees", "participants", "calendar_invitees");
  const attendees = (Array.isArray(att) ? att : typeof att === "string" ? att.split(",") : []).map((a: any) => String(typeof a === "string" ? a : a?.name || a?.email || a?.displayName || "").trim()).filter(Boolean).slice(0, 50);
  const date = String(pick(b, "date", "start_time", "started_at", "recording_start_time", "created_at") ?? new Date().toISOString());
  await saveMeeting(person, save, { id: randomBytes(6).toString("hex"), title, date, attendees }, { notes, transcript }, "link", app);
  const x = readInbound(person.id); x.last = new Date().toISOString(); x.saved = (x.saved ?? 0) + 1; writeInbound(person.id, x);
  return { title };
}
