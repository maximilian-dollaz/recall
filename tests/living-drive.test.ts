// Living Drive files: a file picked once is read again when it's edited in Drive and replaces its own page; a file
// deleted in Drive is let go. Temp folders and a stubbed fetch: no Google account or real key is touched.

import { test, expect, afterAll, afterEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "recall-living-test-"));
process.env.RECALL_DATA = ROOT;
process.env.RECALL_KEYS_DIR = join(ROOT, "keys");
process.env.RECALL_CONNECTORS = join(ROOT, "connectors");
for (const k of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_PICKER_SECRET"]) delete process.env[k];
mkdirSync(join(ROOT, "library"), { recursive: true }); mkdirSync(join(ROOT, "keys"), { recursive: true });
writeFileSync(join(ROOT, "keys", "googlepicker.key"), "fake-picker-key-0123:123456789012:picker.apps.googleusercontent.com");
const connectors = await import("../app/connectors.ts");

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
const me = { id: "sam", name: "Sam", email: "sam@example.com", source: "default", dir: join(ROOT, "library") } as any;
const quiet = async <T>(fn: () => Promise<T>) => { const l = console.log, e = console.error; console.log = console.error = () => {}; try { return await fn(); } finally { console.log = l; console.error = e; } };

// A tiny Drive: one Doc whose text and modifiedTime the test changes, one that gets deleted.
const drive: Record<string, { name: string; text: string; modifiedTime: string; gone?: boolean }> = {
  docOne12345: { name: "Venue plan", text: "Version one of the plan.", modifiedTime: "2026-12-15T10:00:00Z" },
  docTwo12345: { name: "Old notes", text: "Some notes.", modifiedTime: "2026-12-15T10:00:00Z" },
};
const tokens: any[] = [];
function google() {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const u = new URL(String(input));
    if (u.host === "oauth2.googleapis.com") { const f = new URLSearchParams(init.body); tokens.push(Object.fromEntries(f)); return Response.json({ access_token: "at-1", ...(f.get("grant_type") === "authorization_code" ? { refresh_token: "rt-1" } : {}) }); }
    const m = /\/files\/([^/?]+)(\/export)?/.exec(u.pathname); const f = m && drive[m[1]];
    if (u.host === "docs.googleapis.com") return new Response("off", { status: 403 });
    if (!f || f.gone) return new Response("not found", { status: 404 });
    if (m![2]) return new Response(f.text);
    if (u.searchParams.get("alt") === "media") return new Response(f.text);
    return Response.json({ name: f.name, mimeType: "application/vnd.google-apps.document", modifiedTime: f.modifiedTime, trashed: false });
  }) as any;
}

test("without the picker's secret, picking works as before and nothing is followed", async () => {
  expect(connectors.pickerConfig()?.living).toBe(false);
  await expect(connectors.pickCode(me, "code")).rejects.toThrow();
  expect(await connectors.pickToken(me)).toBeNull();
});

test("with it: one Google window the first time, then the picker opens with no window; edits replace the page; deleted files are let go", async () => {
  writeFileSync(join(ROOT, "keys", "googlepicker-secret.key"), "picker-client-secret-xyz");
  expect(connectors.pickerConfig()?.living).toBe(true);
  google();
  expect(await connectors.pickCode(me, "one-time-code")).toBe("at-1");
  expect(tokens[0]).toMatchObject({ grant_type: "authorization_code", redirect_uri: "postmessage", client_id: "picker.apps.googleusercontent.com", client_secret: "picker-client-secret-xyz" });
  expect(await connectors.pickToken(me)).toBe("at-1");
  expect(tokens[1]).toMatchObject({ grant_type: "refresh_token", refresh_token: "rt-1" });

  const first: any[] = [];
  await quiet(() => connectors.addPicked(me, "at-1", [{ id: "docOne12345", name: "Venue plan", mimeType: "application/vnd.google-apps.document" }, { id: "docTwo12345", name: "Old notes", mimeType: "application/vnd.google-apps.document" }],
    async (_p, input) => { first.push(input); }));
  expect(first.map((x) => x.source)).toEqual(["drive:docOne12345", "drive:docTwo12345"]);
  expect(connectors.living("sam")).toMatchObject({ on: true, files: 2 });
  connectors.driveFiled("sam", "docOne12345", "notes/2026-12-15-venue-plan-abc123", "zero-proof");
  connectors.driveFiled("sam", "docTwo12345", "notes/2026-12-15-old-notes-def456");

  const updates: any[] = [];
  const refresh = async (_p: any, input: any) => { updates.push({ ...input, text: readFileSync(input.files[0], "utf8") }); };
  expect(await quiet(() => connectors.driveRefresh(me, refresh))).toBe(0); // nothing changed yet
  drive.docOne12345.text = "Version two: the barn, not the hall."; drive.docOne12345.modifiedTime = "2026-12-15T12:00:00Z";
  drive.docTwo12345.gone = true;
  expect(await quiet(() => connectors.driveRefresh(me, refresh))).toBe(1);
  expect(updates[0]).toMatchObject({ source: "drive:docOne12345", replaces: "notes/2026-12-15-venue-plan-abc123", project: "zero-proof" });
  expect(updates[0].text).toContain("Version two");
  expect(connectors.living("sam").files).toBe(1); // the deleted one is let go
  expect(await quiet(() => connectors.driveRefresh(me, refresh))).toBe(0); // and the update isn't repeated
});
