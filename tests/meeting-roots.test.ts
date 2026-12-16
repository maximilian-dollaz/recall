// Meetings grow in like roots: the first sync reaches back 30 days (never a whole history at once), older ones come
// only when asked, and Fathom pushes each meeting the moment it's ready, to a private address, signed and checked.
// Temp folders and a stubbed fetch: no real service or key is touched.

import { test, expect, afterAll, afterEach } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";

const ROOT = mkdtempSync(join(tmpdir(), "recall-roots-test-"));
process.env.RECALL_DATA = ROOT;
process.env.RECALL_CONNECTORS = join(ROOT, "connectors");
process.env.FATHOM_PAUSE_MS = "0";
mkdirSync(join(ROOT, "library"), { recursive: true });
const meetings = await import("../app/meetings.ts");

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
type Call = { url: URL; method: string; body: any };
function mockFetch(answer: (c: Call) => unknown) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const c = { url: new URL(String(input)), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : init.body };
    calls.push(c); const a = answer(c); return a instanceof Response ? a : Response.json(a);
  }) as any;
  return calls;
}
const quiet = async <T>(fn: () => Promise<T>) => { const l = console.log, e = console.error; console.log = console.error = () => {}; try { return await fn(); } finally { console.log = l; console.error = e; } };
const me = { id: "sam", name: "Sam", email: "sam@example.com" };
const meeting = (id: number, title: string) => ({ recording_id: id, title, meeting_title: title, recording_start_time: "2026-12-15T17:00:00Z", calendar_invitees: [{ name: "Dana" }],
  default_summary: { markdown_formatted: "We picked the venue." }, transcript: [{ speaker: { display_name: "Sam" }, text: "The venue is the barn, everyone agreed.", timestamp: "00:00:03" }] });
const saver = (into: string[]) => async (_p: unknown, input: { files: string[] }) => { into.push(readFileSync(input.files[0], "utf8")); };
const SECRET = "whsec_" + Buffer.from("a-test-signing-secret-32-bytes!!").toString("base64");
const sign = (raw: string, secret = SECRET, ts = Math.floor(Date.now() / 1000)) => new Headers({ "webhook-id": "msg_1", "webhook-timestamp": String(ts),
  "webhook-signature": "v1," + createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`msg_1.${ts}.${raw}`).digest("base64") });

test("first sync reaches back 30 days, not the whole history; 'bring in older' reaches further on purpose", async () => {
  let calls = mockFetch(() => ({ items: [], next_cursor: null }));
  await quiet(() => meetings.setKey("fathom", "sam", "fk-1"));
  calls = mockFetch(() => ({ items: [], next_cursor: null }));
  await quiet(() => meetings.syncPerson("fathom", me, saver([])));
  const after = Date.parse(calls[0].url.searchParams.get("created_after")!);
  expect(Math.round((Date.now() - after) / 864e5)).toBe(30);
  meetings.bringOlder("fathom", "sam", 365);
  calls = mockFetch(() => ({ items: [], next_cursor: null }));
  await quiet(() => meetings.syncPerson("fathom", me, saver([])));
  expect(Math.round((Date.now() - Date.parse(calls[0].url.searchParams.get("created_after")!)) / 864e5)).toBe(365);
});

test("Fathom push: set up with the person's own key on a public address; a signed meeting is saved once", async () => {
  meetings.usePublicUrl("https://recall.example.com/");
  const calls = mockFetch((c) => c.url.pathname.endsWith("/webhooks") ? { id: "wh_9", secret: SECRET } : { items: [], next_cursor: null });
  await quiet(() => meetings.setKey("fathom", "sam", "fk-2"));
  const made = calls.find((c) => c.url.pathname.endsWith("/webhooks"))!;
  expect(made.method).toBe("POST");
  expect(made.body.include_transcript).toBe(true);
  expect(made.body.destination_url).toMatch(/^https:\/\/recall\.example\.com\/hook\/fathom\/sam\.[\w-]{20,}$/);
  expect(meetings.status("fathom", "sam").push).toBe(true);
  const token = made.body.destination_url.split("/hook/fathom/")[1];
  const raw = JSON.stringify(meeting(41, "Venue walk-through"));
  const who = async (pid: string) => pid === "sam" ? me : null;
  const saved: string[] = [];
  // Wrong token, a forged signature, or an old timestamp: nothing is saved.
  expect(await meetings.fathomPushed("sam.not-the-right-token-at-all", sign(raw), raw, who, saver(saved))).toBeNull();
  expect(await meetings.fathomPushed(token, sign(raw, "whsec_" + Buffer.from("another-secret-entirely-32bytes!").toString("base64")), raw, who, saver(saved))).toBeNull();
  expect(await meetings.fathomPushed(token, sign(raw, SECRET, Math.floor(Date.now() / 1000) - 3600), raw, who, saver(saved))).toBeNull();
  expect(saved.length).toBe(0);
  // The real one: saved with its transcript, and a repeat (Fathom retries) isn't saved twice.
  expect(await meetings.fathomPushed(token, sign(raw), raw, who, saver(saved))).toBe("Venue walk-through");
  expect(await meetings.fathomPushed(token, sign(raw), raw, who, saver(saved))).toBe("Venue walk-through");
  expect(saved.length).toBe(1);
  expect(saved[0]).toContain("[00:00:03] Sam: The venue is the barn");
  // The half-hourly pass then skips it too.
  mockFetch(() => ({ items: [meeting(41, "Venue walk-through")], next_cursor: null }));
  expect(await quiet(() => meetings.syncPerson("fathom", me, saver(saved)))).toBe(0);
  // Disconnecting removes the push at Fathom.
  const gone = mockFetch(() => new Response(null, { status: 204 }));
  meetings.disconnect("fathom", "sam"); await Bun.sleep(10);
  expect(gone.some((c) => c.method === "DELETE" && c.url.pathname.endsWith("/webhooks/wh_9"))).toBe(true);
});

test("a localhost Recall never asks Fathom to push (Fathom can't reach it)", async () => {
  meetings.usePublicUrl("http://localhost:4444");
  const calls = mockFetch(() => ({ items: [], next_cursor: null }));
  await quiet(() => meetings.setKey("fathom", "sam", "fk-3"));
  expect(calls.some((c) => c.url.pathname.endsWith("/webhooks"))).toBe(false);
});

test("Granola: a transcript blocked by the rate limit waits for the next sync; the free plan's 'paid only' is just no transcript", async () => {
  const src = readFileSync(join(import.meta.dir, "../app/meetings.ts"), "utf8");
  const rule = /\.catch\(\(e\) => \{ if \((.*?)\) return null; throw e; \}\)/.exec(src)![1];
  const keep = new Function("e", `return ${rule};`) as (e: unknown) => boolean;
  expect(keep(new Error("get_meeting_transcript: Transcripts are only available to paid Granola tiers."))).toBe(true);
  expect(keep(new Error("get_meeting_transcript: Rate limit reached for this account. Paid Granola plans have higher rate limits"))).toBe(false);
  expect(keep(new Error("network down"))).toBe(false);
});

test("a transcript pasted from Granola's app is saved as a meeting; an empty paste is refused", async () => {
  const saved: string[] = [];
  const r = await meetings.pasted(me, saver(saved), { title: "Venue call", date: "2026-12-10", text: "Me: The barn works for the opening.\nThem: Agreed, the barn it is, and we book it today." });
  expect(r.title).toBe("Venue call");
  expect(saved[0]).toContain("# Venue call"); expect(saved[0]).toContain("Date: 2026-12-10"); expect(saved[0]).toContain("From Granola (pasted)");
  expect(saved[0]).toContain("## Transcript"); expect(saved[0]).toContain("Them: Agreed, the barn it is");
  await expect(meetings.pasted(me, saver(saved), { text: "   " })).rejects.toThrow(/Paste/);
});
