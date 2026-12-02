// The Home Screen handoff: Safari's sign-in carried once into the Home Screen app. Runs on a throwaway data folder.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "recall-handoff-"));
Bun.env.RECALL_DATA = dir; mkdirSync(join(dir, "library"), { recursive: true });
const door = await import("../app/door.ts");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const open = (code: string, cookie = "") => door.helloDoor(code, new Request(`http://door/hello/${code}`, { headers: cookie ? { cookie } : {} }));
const sid = (r: Response) => r.headers.get("set-cookie")?.match(/recall_sid=([A-Za-z0-9_-]+)/)?.[1] ?? "";

test("a handoff code signs in one browser, once, as that person", async () => {
  const code = await door.mintHandoff("friend@x.test");
  const first = await open(code);
  expect(first.status).toBe(302); expect(first.headers.get("location")).toBe("/");
  const s = sid(first); expect(s).not.toBe("");
  expect(await door.sessionEmail(new Request("http://door/", { headers: { cookie: `recall_sid=${s}` } }))).toBe("friend@x.test");
  const again = await open(code); // spent: a second browser has to sign in
  expect(again.headers.get("location")).toBe("/signin"); expect(sid(again)).toBe("");
});

test("Safari reloading the page while signed in as that person spends nothing", async () => {
  const code = await door.mintHandoff("pat@x.test");
  const signed = sid(await open(await door.mintHandoff("pat@x.test")));
  const reload = await open(code, `recall_sid=${signed}`);
  expect(reload.headers.get("location")).toBe("/"); expect(sid(reload)).toBe("");
  expect(sid(await open(code))).not.toBe(""); // still good for the Home Screen app
});

test("an unknown code goes to sign-in; the manifest opens the code", async () => {
  expect((await open("x".repeat(32))).headers.get("location")).toBe("/signin");
  const m = await door.helloManifest("abc").json();
  expect(m.start_url).toBe("/hello/abc"); expect(m.display).toBe("standalone");
});

// Signing in the Home Screen app through Safari: the app starts a pairing, signed-in Safari says yes, the app's next check is signed in.
const safari = async (email: string) => `recall_sid=${sid(await open(await door.mintHandoff(email)))}`;
const signIn = async () => new Response("google sign-in", { status: 401 });

test("a pairing signs in the Home Screen app once, after Safari says yes", async () => {
  const { id, digits } = await door.startPair();
  expect(digits).toMatch(/^\d{4}$/);
  expect((await (await door.pollPair(id)).json()).state).toBe("waiting");
  const cookie = await safari("max@x.test");
  const ask = await (await door.pairPage(id, new Request(`http://door/pair/${id}`, { headers: { cookie } }), signIn)).text();
  expect(ask).toContain(digits); expect(ask).toContain("max@x.test");
  expect((await (await door.pollPair(id)).json()).state).toBe("waiting"); // looking at the page approves nothing
  expect((await door.approvePair(id, new Request(`http://door/pair/${id}`, { method: "POST", headers: { cookie } }))).status).toBe(200);
  const done = await door.pollPair(id);
  expect((await done.json()).state).toBe("signed-in");
  const appSid = sid(done); expect(appSid).not.toBe("");
  expect(done.headers.get("set-cookie")).toContain("Max-Age=31536000");
  expect(await door.sessionEmail(new Request("http://door/", { headers: { cookie: `recall_sid=${appSid}` } }))).toBe("max@x.test");
  const again = await door.pollPair(id); // spent
  expect(again.status).toBe(410); expect(sid(again)).toBe("");
});

test("signed-out Safari signs in first; nobody can approve without a sign-in", async () => {
  const { id } = await door.startPair();
  expect((await door.pairPage(id, new Request(`http://door/pair/${id}`), signIn)).status).toBe(401);
  expect((await door.approvePair(id, new Request(`http://door/pair/${id}`, { method: "POST" }))).status).toBe(401);
  expect((await (await door.pollPair(id)).json()).state).toBe("waiting");
});

test("an unknown pairing has run out", async () => {
  const fake = "y".repeat(32);
  expect((await door.pollPair(fake)).status).toBe(410);
  expect((await door.pairPage(fake, new Request("http://door/"), signIn)).status).toBe(410);
});

// The sign-in page's scripts must parse: a stray `//` comment once swallowed the rest of a line and left the page with no Google button.
test("every inline script on the sign-in page is valid JavaScript", async () => {
  Bun.env.RECALL_DATA = dir; await Bun.write(join(dir, "library/google.json"), JSON.stringify({ clientId: "test.apps.googleusercontent.com" }));
  const g = await import("../app/google.ts");
  const html = await (await g.signInPage(new Request("http://door/signin"))).text();
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  expect(scripts.length).toBeGreaterThanOrEqual(3); // Home Screen step, Google button, open-in-Safari step
  for (const s of scripts) expect(() => new Function(s)).not.toThrow();
});
