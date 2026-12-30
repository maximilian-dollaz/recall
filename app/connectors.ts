// Connectors: one list of everything Recall can take from or send to, with what is true about each one right now
// and the one thing left to do to turn it on. The /connectors page shows this list and nothing else.
//
//   Comes in   Granola, Otter      meetings.ts (already built); shown here with their real status
//              Fathom              meetings.ts: the person pastes their own Fathom API key once
//              Any other notetaker meetings.ts: a private "send here" link for Zapier or the app's own webhook
//              Apple Notes         no web API exists: in Notes, Share, then Save to Recall (the person picks each note).
//                                  tools/sync-apple-notes.ts still reads every note on one Mac, for the owner only.
//              Google Drive        this file: the person picks the Docs, PDFs and pictures they want with Google's own
//                                  file picker, on their own time (Max, 3 Dec 2026: no bulk sync of a whole Drive).
//                                  The picker asks Google for drive.file, which reaches only the picked files, so it
//                                  needs no Google review and no lasting sign-in is kept: the server reads each picked
//                                  file once with the short-lived access the person's browser hands it.
//              Photos, voice notes the Save to Recall shortcut
//   Goes out   Metricool           social.ts: a draft in the planner, never published, caption written by the person
//              Canva               canva.ts: a file sent to the person's Canva uploads
//
// States: "on" works now · "ready" needs the person's own sign-in (one tap) · "needs-you" needs something only the
// owner can do first (a key, an integration, a script on the Mac) · "shortcut" is covered by the shortcut today.
// Nothing here claims to work when it doesn't: a missing key or secret is reported, never worked around.
//
// Drive sign-in: Google's client id is the one Sign in with Google already uses (library/google.json, or
// GOOGLE_CLIENT_ID). The client secret is new: GOOGLE_CLIENT_SECRET in .env, or ~/.gbrain/serve/google.key.
// In Google Cloud the same client needs <this Recall's address>/connect/drive/callback as a redirect URI and the
// Drive API turned on. A person's Drive sign-in: ~/.gbrain/serve/connectors/<person>/drive.json, owner-only.

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DATA } from "./paths.ts";
import { PUBLIC_URL } from "./config.ts";
import * as files from "./connector-store.ts";
import * as meetings from "./meetings.ts";
import * as social from "./social.ts";
import * as canva from "./canva.ts";
import type { Person } from "./identity.ts";

export type State = "on" | "ready" | "needs-you" | "shortcut";
export type Connector = { id: string; name: string; what: string; direction: "in" | "out"; state: State; needs?: string; action?: { label: string; href: string; post?: boolean }; last?: string;
  // A box to paste a key into (Fathom), with the steps to find it; `post` takes { key }.
  key?: { post: string; label: string; steps: string[] };
  // A private link to copy (any other notetaker); `get` answers { url }, POSTing it makes a new one.
  link?: { get: string; steps: string[] };
  // Opens Google's file picker (Drive): the page asks /api/drive/picker for its settings and posts picks to /api/drive/add.
  pick?: boolean;
  // How to use it, in a few numbered steps (shown above the button).
  steps?: string[];
  // Apple Notes from a Mac: steps and a one-line command to copy (`get` answers { line }).
  mac?: { get: string; steps: string[] };
  // A box to paste a meeting's transcript into (Granola's free plan gives Recall only summaries).
  paste?: boolean };
type With = (fn: (req: Request, p: Person) => Promise<Response>) => (req: Request) => Promise<Response>;
export type Saver = (person: Person, input: { notes: string; files: string[]; source: string; sections?: { title: string; text: string }[] }) => Promise<unknown>;
const json = (d: unknown, status = 200) => Response.json(d, { status });

// ── Google Drive ─────────────────────────────────────────────────────────────
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const DRIVE_CAP = 20;            // files saved per sync
const DRIVE_FIRST_DAYS = Number(Bun.env.DRIVE_FIRST_DAYS ?? 30); // the first sync looks this far back, not at the whole Drive
const DRIVE_MAX_BYTES = 50 * 1024 ** 2; // a bigger file is skipped
const DOC = "application/vnd.google-apps.document";
export const DRIVE_NEEDS = "A Google setup step, done by the owner";
const BOOT = Date.now();
type Drive = { state?: string; redirect?: string; refresh?: string; connected_at?: string; last_sync?: string; cursor?: string; seen?: Record<string, string>; saved?: number; syncing?: string; last_error?: string;
  /** Living files: the picker's lasting sign-in (drive.file: it reaches only the picked files) and what was picked. */
  pick?: string; watch?: Record<string, Watched>; checked?: string };
type Watched = { name: string; mimeType: string; modifiedTime: string; slug?: string; project?: string; picked: string };

function googleClient(): { id: string; secret: string } | null {
  let id = Bun.env.GOOGLE_CLIENT_ID ?? "";
  if (!id) try { id = JSON.parse(readFileSync(join(DATA, "library/google.json"), "utf8")).clientId ?? ""; } catch {}
  const secret = Bun.env.GOOGLE_CLIENT_SECRET || files.key("google");
  return id && secret ? { id, secret } : null;
}
export const driveReady = () => !!googleClient();

// ── Google Drive picker ──────────────────────────────────────────────────────
// Needs, once, from the owner: the Google client id Sign in with Google already uses, plus a browser API key and the
// Google Cloud project number (Keys page box "googlepicker": "<API key>:<project number>", or GOOGLE_PICKER_KEY and
// GOOGLE_PROJECT_NUMBER). In Google Cloud: turn on the Google Picker API and the Google Drive API, add the drive.file
// scope to the consent screen. No client secret is needed for picking.
export const PICK_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const PICK_NEEDS = "A Google setup step, done by the owner";
export const PICK_CAP = 20; // files added at once
function googleClientId(): string {
  let id = Bun.env.GOOGLE_CLIENT_ID ?? "";
  if (!id) try { id = JSON.parse(readFileSync(join(DATA, "library/google.json"), "utf8")).clientId ?? ""; } catch {}
  return id;
}
/** The picker client's secret ("googlepicker-secret" key box, or GOOGLE_PICKER_SECRET). With it, picked files stay
 *  current: the page asks Google for a one-time code instead of a short token, and the server keeps a lasting sign-in. */
const pickSecret = () => Bun.env.GOOGLE_PICKER_SECRET || files.key("googlepicker-secret");
export function pickerConfig(): { clientId: string; apiKey: string; appId: string; scope: string; living: boolean } | null {
  // "<API key>:<project number>[:<client id>]": the picker can have its own Google client (in its own Cloud project),
  // apart from the one Sign in with Google uses. The key, the number and the client must be from the same project.
  const [k, n, c] = files.key("googlepicker").split(":");
  const apiKey = Bun.env.GOOGLE_PICKER_KEY || k || "", appId = Bun.env.GOOGLE_PROJECT_NUMBER || n || "", clientId = Bun.env.GOOGLE_PICKER_CLIENT_ID || c || googleClientId();
  return clientId && apiKey && appId ? { clientId, apiKey, appId, scope: PICK_SCOPE, living: !!pickSecret() } : null;
}
type Picked = { id: string; name: string; mimeType: string };

/** One Drive file as a local file: a Doc as text (each tab under its own heading when the Docs API is on), anything
 *  else as it is. Null when it's too big, empty or not fetched. */
async function driveFile(fetcher: typeof fetch, auth: Record<string, string>, f: Picked, dir: string): Promise<{ path: string; sections: { title: string; text: string }[] | null } | { status: number } | null> {
  const isDoc = f.mimeType === DOC, gx = GOOGLE_EXPORT[f.mimeType];
  const r = await fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}${gx ? `/export?mimeType=${encodeURIComponent(gx.as)}` : "?alt=media"}`, { headers: auth, signal: AbortSignal.timeout(120_000) });
  if (!r.ok) return { status: r.status };
  const sections = isDoc ? await docTabs(fetcher, auth, f.id) : null;
  const bytes = sections?.length ? new TextEncoder().encode(sections.map((t) => `## ${t.title}\n\n${t.text}`).join("\n\n")) : new Uint8Array(await r.arrayBuffer());
  if (!bytes.length || bytes.length > DRIVE_MAX_BYTES) return null;
  const base = safeName(f.name), ext = gx ? gx.ext : EXT[f.mimeType] ?? "";
  const path = join(dir, ext && !base.toLowerCase().endsWith(ext) ? base + ext : base); writeFileSync(path, bytes);
  return { path, sections };
}

/** The files a person picked in Google's picker, read once with the access their browser got, and saved. */
export async function addPicked(person: Person, token: string, picked: Picked[], save: Saver, fetcher: typeof fetch = fetch): Promise<{ saved: string[]; skipped: string[] }> {
  if (!token || token.length > 4096) throw new Error("Google didn't give Recall access. Try Add from Google Drive again.");
  const auth = { authorization: `Bearer ${token}` };
  const out = { saved: [] as string[], skipped: [] as string[] };
  for (const f of picked.filter((x) => x && typeof x.id === "string" && /^[\w-]{10,200}$/.test(x.id)).slice(0, PICK_CAP)) {
    const name = String(f.name ?? "Untitled").slice(0, 200), mimeType = String(f.mimeType ?? "");
    if (!pickable(mimeType)) { out.skipped.push(name); continue; }
    const tmp = join(tmpdir(), `drive-${person.id}-${f.id}-${randomBytes(4).toString("hex")}`); mkdirSync(tmp, { recursive: true });
    try {
      const got = await driveFile(fetcher, auth, { id: f.id, name, mimeType }, tmp);
      if (got && "status" in got && got.status === 401) throw new Error("Google's access ran out. Try Add from Google Drive again.");
      if (!got || "status" in got) { out.skipped.push(name); continue; }
      await save(person, { notes: `From Google Drive: ${name}`, files: [got.path], source: `drive:${f.id}`, ...(got.sections && got.sections.length > 1 ? { sections: got.sections } : {}) });
      out.saved.push(name);
      if (files.read<Drive>(person.id, "drive").pick) {
        const meta: any = await fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}?fields=modifiedTime`, { headers: auth, signal: AbortSignal.timeout(20_000) }).then((r) => r.ok ? r.json() : {}).catch(() => ({}));
        files.patch<Drive>(person.id, "drive", (x) => { (x.watch ??= {})[f.id] = { ...(x.watch[f.id] ?? {}), name, mimeType, modifiedTime: String(meta.modifiedTime ?? ""), picked: new Date().toISOString() }; });
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  if (out.saved.length) files.patch<Drive>(person.id, "drive", (x) => { x.saved = (x.saved ?? 0) + out.saved.length; x.last_sync = new Date().toISOString(); });
  return out;
}
// ── Living files ─────────────────────────────────────────────────────────────
// Like a root that keeps drawing from the same spring: a file the person picked once is read again whenever it changes
// in Drive, and the new version takes the old page's place (same page, same project). A file deleted in Drive, or no
// longer shared with Recall, is let go: its last version stays in Recall, and Recall stops asking about it.

/** The picker page's one-time code (GIS code client, popup): kept as a lasting sign-in; answers a short token for the picker. */
export async function pickCode(person: { id: string }, code: string): Promise<string> {
  const c = pickerConfig(), secret = pickSecret(); if (!c || !secret) throw new Error(PICK_NEEDS);
  if (!code || code.length > 2048) throw new Error("Google didn't give Recall access. Try Add from Google Drive again.");
  const t = await googleToken({ grant_type: "authorization_code", code, client_id: c.clientId, client_secret: secret, redirect_uri: "postmessage" });
  if (t.refresh_token) files.patch<Drive>(person.id, "drive", (x) => { x.pick = t.refresh_token; delete x.last_error; });
  return t.access_token;
}
/** A fresh short token from the lasting sign-in, so the picker opens without asking Google again. Null when there's none. */
export async function pickToken(person: { id: string }): Promise<string | null> {
  const c = pickerConfig(), secret = pickSecret(), s = files.read<Drive>(person.id, "drive");
  if (!c || !secret || !s.pick) return null;
  try { return (await googleToken({ grant_type: "refresh_token", refresh_token: s.pick, client_id: c.clientId, client_secret: secret })).access_token; }
  catch (e) { if (/invalid_grant/.test(String(e))) files.patch<Drive>(person.id, "drive", (x) => { delete x.pick; x.last_error = "Google stopped Recall's access to your picked files. Add from Google Drive again to keep them current."; }); return null; }
}
/** Where a picked file was filed (server.ts calls this once the librarian is done). */
export function driveFiled(pid: string, fileId: string, slug: string, project?: string) {
  if (!files.read<Drive>(pid, "drive").watch?.[fileId]) return;
  files.patch<Drive>(pid, "drive", (x) => { const w = x.watch?.[fileId]; if (w) { w.slug = slug; if (project) w.project = project; } });
}
export type Refresher = (person: Person, input: { notes: string; files: string[]; source: string; replaces?: string; project?: string }) => Promise<unknown>;
/** Check this person's picked files; an edited one is read again and replaces its page. Returns how many were updated. */
export async function driveRefresh(person: Person, save: Refresher, fetcher: typeof fetch = fetch): Promise<number> {
  const s = files.read<Drive>(person.id, "drive");
  if (!s.pick || !s.watch || !Object.keys(s.watch).length) return 0;
  const tok = await pickToken(person); if (!tok) return 0;
  const auth = { authorization: `Bearer ${tok}` }; let n = 0;
  for (const [id, w] of Object.entries(s.watch)) {
    if (!w.slug) continue; // not filed yet: next time
    const r = await fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=name,mimeType,modifiedTime,trashed`, { headers: auth, signal: AbortSignal.timeout(20_000) });
    if (r.status === 404 || r.status === 403) { files.patch<Drive>(person.id, "drive", (x) => { delete x.watch?.[id]; }); console.log(`[drive] ${person.id}: let go of a file no longer in Drive`); continue; }
    if (!r.ok) { if (r.status === 401 || r.status === 429 || r.status >= 500) break; continue; }
    const m: any = await r.json();
    if (m.trashed) { files.patch<Drive>(person.id, "drive", (x) => { delete x.watch?.[id]; }); continue; }
    if (!m.modifiedTime || m.modifiedTime === w.modifiedTime) continue;
    const tmp = join(tmpdir(), `drive-${person.id}-${id.replace(/[^\w-]/g, "_")}-${randomBytes(4).toString("hex")}`); mkdirSync(tmp, { recursive: true });
    try {
      const got = await driveFile(fetcher, auth, { id, name: String(m.name ?? w.name), mimeType: String(m.mimeType ?? w.mimeType) }, tmp);
      if (!got || "status" in got) continue;
      await save(person, { notes: `Updated from Google Drive: ${m.name ?? w.name}`, files: [got.path], source: `drive:${id}`, replaces: w.slug, project: w.project });
      files.patch<Drive>(person.id, "drive", (x) => { const v = x.watch?.[id]; if (v) { v.modifiedTime = m.modifiedTime; v.name = String(m.name ?? v.name); } });
      n++;
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  files.patch<Drive>(person.id, "drive", (x) => { x.checked = new Date().toISOString(); });
  if (n) console.log(`[drive] ${person.id}: ${n} picked file${n === 1 ? "" : "s"} updated`);
  return n;
}
export const living = (pid: string) => { const s = files.read<Drive>(pid, "drive"); return { on: !!s.pick, files: Object.keys(s.watch ?? {}).length, checked: s.checked }; };

export function driveStatus(pid: string) { const s = files.read<Drive>(pid, "drive"); return { connected: !!s.refresh, connected_at: s.connected_at, last_sync: s.last_sync, saved: s.saved ?? 0, syncing: !!s.syncing && Date.parse(s.syncing) >= BOOT, error: s.last_error }; }
export function driveDisconnect(pid: string) { files.remove(pid, "drive"); }

/** Google's sign-in page for this person, asking to read their Drive; `redirect` is Recall's callback as their browser sees it. */
export function driveStartUrl(person: { id: string }, redirect: string): string {
  const c = googleClient(); if (!c) throw new Error(DRIVE_NEEDS);
  const state = `${person.id}.${randomBytes(16).toString("hex")}`;
  files.patch<Drive>(person.id, "drive", (s) => { s.state = state; s.redirect = redirect; delete s.last_error; });
  // access_type offline + prompt consent: Google only hands out the long-lived sign-in when asked this way.
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: c.id, redirect_uri: redirect, response_type: "code", scope: DRIVE_SCOPE, access_type: "offline", prompt: "consent", state })}`;
}

async function googleToken(form: Record<string, string>): Promise<any> {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Google answered ${r.status}${d.error ? ` (${d.error})` : ""}`); // never the tokens
  return d;
}

/** Back from Google with ?code&state. Only the sign-in that was started for this person can finish. */
export async function driveCallback(code: string, state: string, person: { id: string }): Promise<void> {
  const c = googleClient(); if (!c) throw new Error(DRIVE_NEEDS);
  const s = files.read<Drive>(person.id, "drive");
  if (!code || !s.state || s.state !== state || !state.startsWith(`${person.id}.`)) throw new Error("This sign-in link is old. Tap Connect Google Drive again.");
  const t = await googleToken({ grant_type: "authorization_code", code, client_id: c.id, client_secret: c.secret, redirect_uri: s.redirect ?? "" });
  if (!t.refresh_token && !s.refresh) throw new Error("Google didn't give a lasting sign-in. Tap Connect Google Drive again.");
  files.patch<Drive>(person.id, "drive", (x) => { if (t.refresh_token) x.refresh = t.refresh_token; x.connected_at = new Date().toISOString(); x.seen ??= {}; delete x.state; delete x.last_error; });
}

type DriveFile = { id: string; name: string; mimeType: string; modifiedTime: string; size?: string };
const safeName = (s: string) => s.replace(/[/\\:*?"<>|\n\r]+/g, "-").trim().slice(0, 100) || "Untitled";
const EXT: Record<string, string> = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/heic": ".heic", "image/webp": ".webp", "image/gif": ".gif",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx", "text/plain": ".txt", "text/markdown": ".md", "text/csv": ".csv", "application/json": ".json",
  "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/ogg": ".ogg" };
/** Google's own files are exported: a Doc and Slides as text, a Sheet as CSV (its first sheet). */
const GOOGLE_EXPORT: Record<string, { as: string; ext: string }> = { [DOC]: { as: "text/plain", ext: ".txt" },
  "application/vnd.google-apps.presentation": { as: "text/plain", ext: ".txt" }, "application/vnd.google-apps.spreadsheet": { as: "text/csv", ext: ".csv" } };
/** What a person can add from Drive: Google Docs, Slides and Sheets, PDFs, Word files, text, pictures, video and audio. */
export const pickable = (m: string) => !!GOOGLE_EXPORT[m] || !!EXT[m] || /^(image|video|audio)\//.test(m);

/** Save this person's new and changed Drive files (their own Docs as text, PDFs and pictures as they are).
 *  At most DRIVE_CAP per call, oldest change first, so the next call carries on where this one stopped. */
export async function driveSync(person: Person, save: Saver, fetcher: typeof fetch = fetch): Promise<{ saved: number; error?: string }> {
  const c = googleClient(); if (!c) return { saved: 0, error: DRIVE_NEEDS };
  const s = files.read<Drive>(person.id, "drive");
  if (!s.refresh) return { saved: 0, error: "Google Drive isn't connected." };
  if (s.syncing && Date.parse(s.syncing) >= BOOT && Date.now() - Date.parse(s.syncing) < 30 * 60_000) return { saved: 0 }; // one sync at a time
  files.patch<Drive>(person.id, "drive", (x) => { x.syncing = new Date().toISOString(); });
  const seen = { ...(s.seen ?? {}) }; let saved = 0;
  try {
    let tok: string;
    try { tok = (await googleToken({ grant_type: "refresh_token", refresh_token: s.refresh, client_id: c.id, client_secret: c.secret })).access_token; }
    catch (e) { throw new Error(/invalid_grant/.test(String(e)) ? "Google Drive sign-in expired. Tap Connect Google Drive again." : String((e as Error).message)); }
    const auth = { authorization: `Bearer ${tok}` };
    const since = s.cursor ?? new Date(Date.parse(s.connected_at ?? new Date().toISOString()) - DRIVE_FIRST_DAYS * 864e5).toISOString();
    const q = `modifiedTime >= '${since}' and trashed = false and 'me' in owners and (mimeType = '${DOC}' or mimeType = 'application/pdf' or mimeType contains 'image/')`;
    const list = await fetcher(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, orderBy: "modifiedTime", pageSize: "100", fields: "files(id,name,mimeType,modifiedTime,size)" })}`, { headers: auth, signal: AbortSignal.timeout(30_000) });
    if (!list.ok) throw new Error(`Google Drive answered ${list.status}${list.status === 403 ? ". Check the Drive API is turned on for this Google project." : ""}`);
    const listed = (((await list.json()) as any).files ?? []) as DriveFile[];
    const fresh = listed.filter((f) => seen[f.id] !== f.modifiedTime).slice(0, DRIVE_CAP);
    console.log(`[drive] ${person.id}: ${fresh.length} to save of ${listed.length} listed`);
    for (const f of fresh) {
      const done = () => { seen[f.id] = f.modifiedTime; files.patch<Drive>(person.id, "drive", (x) => { x.seen = seen; x.cursor = f.modifiedTime; }); };
      if (Number(f.size ?? 0) > DRIVE_MAX_BYTES) { done(); continue; }
      const isDoc = f.mimeType === DOC;
      const r = await fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}${isDoc ? "/export?mimeType=text%2Fplain" : "?alt=media"}`, { headers: auth, signal: AbortSignal.timeout(120_000) });
      if (!r.ok) { console.error(`[drive] ${person.id}: one file not fetched (${r.status})`); if (r.status === 401 || r.status === 429 || r.status >= 500) break; done(); continue; } // a passing failure is tried again next sync
      // A Doc's tabs (Max, 27 Nov: "giant Google Docs with 100 subtabs"): read through the Docs API so each tab can be
      // kept, private or public on its own. If that API isn't on for this Google project, the Doc comes in whole.
      const sections = isDoc ? await docTabs(fetcher, auth, f.id) : null;
      const bytes = sections?.length ? new TextEncoder().encode(sections.map((t) => `## ${t.title}\n\n${t.text}`).join("\n\n")) : new Uint8Array(await r.arrayBuffer());
      if (!bytes.length) { done(); continue; }
      const tmp = join(tmpdir(), `drive-${person.id}-${f.id.replace(/[^\w-]/g, "_")}`); mkdirSync(tmp, { recursive: true });
      const base = safeName(f.name), ext = isDoc ? ".txt" : EXT[f.mimeType] ?? "";
      const path = join(tmp, ext && !base.toLowerCase().endsWith(ext) ? base + ext : base); writeFileSync(path, bytes);
      try { await save(person, { notes: `From Google Drive: ${f.name}`, files: [path], source: `drive:${f.id}`, ...(sections && sections.length > 1 ? { sections } : {}) }); }
      finally { rmSync(tmp, { recursive: true, force: true }); }
      saved++; done(); files.patch<Drive>(person.id, "drive", (x) => { x.saved = (x.saved ?? 0) + 1; }); // a crash mid-run never saves a file twice
    }
    files.patch<Drive>(person.id, "drive", (x) => { x.last_sync = new Date().toISOString(); delete x.last_error; });
    return { saved };
  } catch (e) {
    // Ten are waiting for the person's yes: stop here, carry on once they're through (intake.ts).
    if ((e as any)?.code === "intake-full") { files.patch<Drive>(person.id, "drive", (x) => { x.last_sync = new Date().toISOString(); delete x.last_error; }); return { saved }; }
    const error = String((e as Error).message ?? e).slice(0, 200);
    files.patch<Drive>(person.id, "drive", (x) => { x.last_error = error; });
    console.error(`[drive] ${person.id}: ${error}`);
    return { saved, error };
  } finally { files.patch<Drive>(person.id, "drive", (x) => { delete x.syncing; }); }
}

/** A Google Doc's tabs, each with its text (child tabs as "Parent / Child"). Null when the Docs API can't be used. */
let docsApiOff = false;
export async function docTabs(fetcher: typeof fetch, auth: Record<string, string>, id: string): Promise<{ title: string; text: string }[] | null> {
  if (docsApiOff) return null;
  const r = await fetcher(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(id)}?includeTabsContent=true`, { headers: auth, signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!r?.ok) { if (r?.status === 403) { docsApiOff = true; console.error("[drive] the Google Docs API is off for this Google project: Docs come in whole, not by tab"); } return null; }
  const d: any = await r.json().catch(() => null); if (!d?.tabs) return null;
  const text = (content: any[] = []): string => content.map((el: any) =>
    el.paragraph ? (el.paragraph.elements ?? []).map((e: any) => e.textRun?.content ?? "").join("")
    : el.table ? (el.table.tableRows ?? []).map((row: any) => (row.tableCells ?? []).map((c: any) => text(c.content).trim()).join(" | ")).join("\n") + "\n"
    : el.tableOfContents ? "" : "").join("");
  const out: { title: string; text: string }[] = [];
  const walk = (tabs: any[], prefix: string) => { for (const t of tabs ?? []) {
    const title = `${prefix}${t.tabProperties?.title || "Untitled tab"}`.slice(0, 120);
    out.push({ title, text: text(t.documentTab?.body?.content).trim() });
    walk(t.childTabs, `${title} / `);
  } };
  walk(d.tabs, "");
  return out.filter((t) => t.text || out.length === 1);
}

// ── The list ─────────────────────────────────────────────────────────────────
/** When this person's Mac last sent a note (server.ts records it on every Apple Notes save). */
type Notes = { last?: string; saved?: number };
export function notesSeen(pid: string) { files.patch<Notes>(pid, "apple-notes", (x) => { x.last = new Date().toISOString(); x.saved = (x.saved ?? 0) + 1; }); }
const appleNotesLast = (pid: string) => files.read<Notes>(pid, "apple-notes").last;
/** The one line a person pastes into their Mac's Terminal to connect Apple Notes (its address carries a save key). */
export const notesLine = (saveUrl: string) => `curl -fsSL '${saveUrl.replace(/\/api\/save$/, "/notes-sync.sh")}' | bash`;

/** Every connector, as it stands for this person. Reads files only: nothing is sent to any service, and nothing throws. */
export function all(person: { id: string }, opts: { keyBoxes?: string[] } = {}): Connector[] {
  const safe = <T>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
  const box = (name: string, label: string) => opts.keyBoxes?.includes(name) ? { action: { label, href: `/settings?key=${name}` } } : {};
  const out: Connector[] = [];
  for (const v of Object.keys(meetings.VENDORS) as meetings.Vendor[]) {
    const name = meetings.VENDORS[v].name, st = safe(() => meetings.status(v, person.id), { connected: false } as ReturnType<typeof meetings.status>);
    const connect = { label: `Connect ${name}`, href: `/connect/${v}` };
    // Roots: connecting brings the last 30 days; this reaches back a year, only when the person asks.
    const reach = meetings.VENDORS[v].firstDays ?? 0; // a first sync that already reached back a year has nothing older to offer
    const older = reach >= 365 ? undefined : { label: "Bring in older meetings (past year)", href: `/api/connectors/${v}/older`, post: true };
    if (meetings.VENDORS[v].key) {
      const key = { post: `/api/connectors/${v}/key`, label: st.connected ? `Paste a new ${name} key` : `Connect ${name}`,
        steps: [`Open ${name} on the web (fathom.video, the free plan is enough) and go to Settings, then API Access.`, "Make a new API key and copy it.", "Paste it here. Recall checks it, brings in your last 30 days with full transcripts, then each new meeting as soon as Fathom finishes it."] };
      out.push({ id: v, name, what: `Your ${name} meetings are saved with their summary, action items and full transcript.`, direction: "in", key,
        ...(st.error ? { state: "ready", needs: st.error } : st.connected ? { state: "on", last: st.last_sync, ...(older ? { action: older } : {}) } : { state: "ready" }) });
      continue;
    }
    // Signed in, waiting for a Roam admin: another sign-in wouldn't help, so there is no button to tap.
    const waits = v === "roam" && st.connected && /admin's OK/.test(st.error ?? "");
    out.push({ id: v, name, what: v === "roam" ? "Every Magic Minutes meeting you were in, past and new, is saved with its summary, action items and who said what." : `Your ${name} meetings are saved with their notes and transcript.`, direction: "in", ...(v === "granola" ? { paste: true } : {}),
      ...(waits ? { state: "needs-you", needs: st.error } : st.error ? { state: "ready", needs: st.error, action: connect } : st.connected ? { state: "on", last: st.last_sync, ...(older ? { action: older } : {}) } : { state: "ready", action: connect }) });
  }
  const ln = safe(() => meetings.inboundStatus(person.id), { made: false, saved: 0 } as ReturnType<typeof meetings.inboundStatus>);
  out.push({ id: "link", name: "Any other notetaker", what: "Fireflies, tl;dv, Zoom, Teams or anything else: send each meeting to your own private Recall link.", direction: "in",
    state: ln.last ? "on" : "ready", last: ln.last,
    link: { get: "/api/connectors/link", steps: [
      "Copy your link below. Keep it to yourself: anyone with it can add to your Recall (they can't read it).",
      "In Zapier, make a Zap: when your notetaker has a new meeting, use Webhooks by Zapier to POST to this link.",
      "Send the fields title, notes (or summary), transcript and app. Recall saves it like any other meeting.",
    ] } });
  const notesLast = safe(() => appleNotesLast(person.id), undefined);
  // Apple Notes has no web API. A person adds the notes they choose (Max, 3 Dec 2026: no bulk sync): in Notes, Share,
  // then Save to Recall. The shortcut sends a note's words as text, so its links stay inside it.
  // Apple Notes can only be read on a Mac (iCloud brings the iPhone's and iPad's notes there): one line in Terminal
  // connects it, and from then on the past 90 days and every new or edited note arrive on their own. Without a Mac,
  // the share sheet is the way: Share, Send Copy, Save to Recall.
  out.push({ id: "apple-notes", name: "Apple Notes", direction: "in",
    what: notesLast ? "Your Mac sends your notes on its own: new and edited ones every 15 minutes, except a folder named Private." : "Connect from a Mac and your notes from the past 90 days come in, then every new or edited note, on their own. A folder named Private is never read.",
    state: notesLast ? "on" : "ready", ...(notesLast ? { last: notesLast } : {}),
    mac: { get: "/api/notes-sync/line", steps: ["On a Mac signed in to the same iCloud as your iPhone (so it has all your notes), open Terminal.",
      "Copy the line below, paste it into Terminal and press Return. If the Mac asks to let it use Notes, choose Allow.",
      "That's all: your notes from the past 90 days start arriving, then new and edited ones every 15 minutes."] },
    steps: ["No Mac? In Notes, open a note, tap Share (choose Send Copy if it says Collaborate), then Save to Recall. Add Save to Recall once from the button below."],
    action: { label: "Add Save to Recall (iPhone, iPad)", href: "/my-shortcut" } });
  const d = safe(() => driveStatus(person.id), { connected: false, saved: 0, syncing: false } as ReturnType<typeof driveStatus>);
  out.push({ id: "drive", name: "Google Drive", what: "Pick the Docs, PDFs and pictures you want Recall to have, whenever you like. Recall reads only what you pick.", direction: "in",
    ...(!safe(pickerConfig, null) ? { state: "needs-you", needs: PICK_NEEDS, ...box("googlepicker", "Add the Google Picker key") }
      : { state: d.saved ? "on" : "ready", pick: true, ...(d.last_sync ? { last: d.last_sync } : {}) }) });
  out.push({ id: "share", name: "PDFs, notes and Notion pages", what: "From any app, tap Share, then Save to Recall. Recall sorts it into the right project.", direction: "in", state: "shortcut", action: { label: "Open the guide", href: "/guide" } });
  out.push({ id: "photos", name: "Photos album \"Recall\"", what: "Uses the Save to Recall shortcut today.", direction: "in", state: "shortcut", action: { label: "Open the guide", href: "/guide" } });
  out.push({ id: "voice", name: "Voice notes", what: "Uses the Save to Recall shortcut today.", direction: "in", state: "shortcut", action: { label: "Open the guide", href: "/guide" } });
  out.push({ id: "metricool", name: "Metricool", what: "Sends a picture or video to Metricool as a draft for Instagram, LinkedIn, Facebook or TikTok. It is never published from here, and you write the caption.", direction: "out",
    ...(safe(social.ready, false) ? { state: "on", last: files.keySavedAt("metricool") } : { state: "needs-you", needs: social.NEEDS, ...box("metricool", "Add the Metricool key") }) });
  const cv = safe(() => canva.status(person.id), { connected: false } as ReturnType<typeof canva.status>);
  const connectCanva = { label: "Connect Canva", href: "/connect/canva" };
  out.push({ id: "canva", name: "Canva", what: "Sends a saved picture to your Canva uploads.", direction: "out",
    ...(!safe(canva.ready, false) ? { state: "needs-you", needs: canva.NEEDS, ...box("canva", "Add the Canva client id and secret") }
      : cv.error ? { state: "ready", needs: cv.error, action: connectCanva }
      : cv.connected ? { state: "on", last: cv.last ?? cv.connected_at }
      : { state: "ready", action: connectCanva }) });
  return out as Connector[];
}

// ── Routes ───────────────────────────────────────────────────────────────────
// deps.save puts a file into the person's library the way every other save does (server.ts: queueSave).
// deps.keyBoxes names the keys the Keys page has a box for; a "needs you" card only links there when its box exists.
export function connectorRoutes(withPerson: With, deps: { save: Saver; keyBoxes?: string[]; notesUrl?: (p: Person) => Promise<string> }) {
  const back = (q: string) => Response.redirect(`${PUBLIC_URL}/connectors?${q}`, 302);
  return {
    "/api/connectors/all": { GET: withPerson(async (_req, p) => json(all(p, { keyBoxes: deps.keyBoxes }))) },

    "/connect/drive": withPerson(async (_req, p) => {
      try { return Response.redirect(driveStartUrl(p, `${PUBLIC_URL}/connect/drive/callback`), 302); }
      catch (e) { return back(`problem=${encodeURIComponent(`Google Drive needs: ${(e as Error).message}`)}`); }
    }),
    "/connect/drive/callback": withPerson(async (req, p) => {
      const q = new URL(req.url).searchParams;
      if (q.get("error")) return back("cancelled=drive");
      try { await driveCallback(q.get("code") ?? "", q.get("state") ?? "", p); }
      catch (e) { console.error(`[drive] ${p.id} return: ${String((e as Error).message).slice(0, 200)}`); return back(`problem=${encodeURIComponent(String((e as Error).message).slice(0, 160))}`); }
      return back("connected=drive"); // nothing is pulled in on its own: the person picks files (Add from Google Drive)
    }),
    // Google Drive: the picker's settings (no secrets: a browser API key is public by design), and the files picked.
    "/api/drive/picker": { GET: withPerson(async () => { const c = pickerConfig(); return c ? json(c) : json({ error: PICK_NEEDS }, 400); }) },
    "/api/drive/add": { POST: withPerson(async (req, p) => {
      const b: any = await req.json().catch(() => ({}));
      try { return json(await addPicked(p, String(b.token ?? ""), Array.isArray(b.files) ? b.files : [], deps.save)); }
      catch (e) { return json({ error: String((e as Error).message ?? e).slice(0, 200) }, 400); }
    }) },
    // Living files: a one-time code from the picker page becomes a lasting sign-in; later the page just asks for a token.
    "/api/drive/code": { POST: withPerson(async (req, p) => { const b: any = await req.json().catch(() => ({})); try { return json({ token: await pickCode(p, String(b.code ?? "")) }); } catch (e) { return json({ error: String((e as Error).message ?? e).slice(0, 200) }, 400); } }) },
    "/api/drive/token": { GET: withPerson(async (_req, p) => json({ token: await pickToken(p) })) },
    "/api/notes-sync/line": { GET: withPerson(async (_req, p) => { if (!deps.notesUrl) return json({ error: "Not available here." }, 404); return json({ line: notesLine(await deps.notesUrl(p)) }); }) },
    "/api/connectors/drive/disconnect": { POST: withPerson(async (_req, p) => { driveDisconnect(p.id); return json({ ok: true }); }) },

    "/connect/canva": withPerson(async (_req, p) => {
      try { return Response.redirect(canva.startUrl(p, `${PUBLIC_URL}/connect/canva/callback`), 302); }
      catch (e) { return back(`problem=${encodeURIComponent(`Canva needs: ${(e as Error).message}`)}`); }
    }),
    "/connect/canva/callback": withPerson(async (req, p) => {
      const q = new URL(req.url).searchParams;
      if (q.get("error")) return back("cancelled=canva");
      try { await canva.callback(p, q.get("state") ?? "", q.get("code") ?? ""); }
      catch (e) { console.error(`[canva] ${p.id} return: ${String((e as Error).message).slice(0, 200)}`); return back(`problem=${encodeURIComponent(String((e as Error).message).slice(0, 160))}`); }
      return back("connected=canva");
    }),
    "/api/connectors/canva/disconnect": { POST: withPerson(async (_req, p) => { canva.disconnect(p.id); return json({ ok: true }); }) },
  };
}
