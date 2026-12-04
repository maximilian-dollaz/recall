// The Grok team (team.ts + mcp.ts): the board the bots hand work through, each bot's own wake-up, and the links.
// Runs on a throwaway data folder.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "recall-team-"));
Bun.env.RECALL_DATA = dir; Bun.env.RECALL_ROUTINES = join(dir, "routines"); mkdirSync(join(dir, "library"), { recursive: true });
const team = await import("../app/team.ts");
const mcp = await import("../app/mcp.ts");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("bot names are read the way people and bots write them", () => {
  expect(team.botId("Follow-through")).toBe("followthrough");
  expect(team.botId("follow through")).toBe("followthrough");
  expect(team.botId("Doer")).toBe("doer");
  expect(team.botId("someone")).toBe(null);
});

test("a card goes from one teammate to another, moves on, and each person's board is their own", async () => {
  const c = await team.post("max", { from: "insight", to: "Doer", title: "Compare three venues for the retreat", details: "Max said yes", meeting: "meetings/retreat" });
  if (typeof c === "string") throw new Error(c);
  expect(c).toMatchObject({ from: "insight", to: "doer", status: "open", meeting: "meetings/retreat" });
  expect(await team.post("max", { from: "doer", to: "doer", title: "x" })).toBeTypeOf("string");
  expect(await team.post("max", { from: "insight", to: "nobody", title: "x" })).toBeTypeOf("string");
  expect(await team.post("max", { from: "insight", to: "doer", title: "" })).toBeTypeOf("string");
  expect(team.list("max", { to: "doer" }).map((x) => x.id)).toEqual([c.id]);
  expect(team.list("amanda")).toEqual([]);
  expect(await team.move("max", c.id, "needs_you")).toBeTypeOf("string"); // needs a question
  expect(await team.move("max", c.id, "done", "Saved as 'Retreat venues'")).toMatchObject({ status: "done", result: "Saved as 'Retreat venues'" });
  expect(team.list("max", { open: true })).toEqual([]);
  expect(await team.move("max", "c_nope", "done")).toBe("No card with that id.");
});

test("each bot has its own wake-up; Insight keeps the routine pasted before the team", async () => {
  expect(mcp.setRoutine("max", "https://grok.example/hooks/insight", "k1")).toBe(null); // no bot named → Insight
  expect(mcp.routineStatus("max", "insight").connected).toBe(true);
  expect(mcp.setRoutine("max", "https://grok.example/hooks/doer", "k2", "doer")).toBe(null);
  expect(mcp.routineStatus("max", "doer").host).toBe("grok.example");
  const sent: { url: string; auth: string | null; body: any }[] = [];
  const post = (async (url: string, init: any) => { sent.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(init.body) }); return new Response("ok"); }) as any;
  // A meeting wakes Insight and Follow-through; Follow-through has no routine yet, so only Insight takes it.
  expect(await mcp.wake("max", ["insight", "followthrough"], { event: "new_meeting", id: "meetings/a" }, post)).toEqual(["insight"]);
  expect(sent[0]).toMatchObject({ url: "https://grok.example/hooks/insight", auth: "Bearer k1" });
  expect(sent[0].body).toMatchObject({ event: "new_meeting", for: "insight" });
  expect(await mcp.wake("max", ["doer"], { event: "handoff", card_id: "c_1" }, post)).toEqual(["doer"]);
  expect(sent[1]).toMatchObject({ url: "https://grok.example/hooks/doer", auth: "Bearer k2" });
  expect(mcp.routineStatus("max", "doer").connected).toBe(true);
  expect(mcp.routineStatus("max", "followthrough").connected).toBe(false);
  mcp.clearRoutine("max", "doer"); expect(mcp.routineStatus("max", "doer").connected).toBe(false);
  expect(mcp.routineStatus("max").connected).toBe(true); // clearing Doer leaves Insight
});

test("the board tools go through the inner API as the person", async () => {
  const calls: { path: string; method: string; json?: any }[] = [];
  const inner: import("../app/mcp.ts").Inner = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? "GET", json: init.json });
    if (path.startsWith("/api/team?")) return { status: 200, body: { cards: [{ id: "c_1", to: "doer", title: "Venues" }] } };
    if (path === "/api/team") return { status: 200, body: { card: { id: "c_2", to: "doer" }, woke: true } };
    if (path === "/api/team/move") return { status: 200, body: { card: { id: "c_1", status: "done" } } };
    return { status: 404, body: null };
  };
  const out = (r: any) => JSON.parse(r.content[0].text);
  expect(out(await mcp.callTool("team_board", { for: "doer" }, inner))[0].id).toBe("c_1");
  expect(calls[0].path).toBe("/api/team?to=doer&open=1");
  expect(out(await mcp.callTool("hand_off", { from: "insight", to: "doer", title: "Venues", details: "yes", meeting_id: "meetings/a" }, inner))).toEqual({ handed_off: true, card_id: "c_2", to: "doer", woke: true });
  expect(calls[1].json).toMatchObject({ from: "insight", to: "doer", meeting: "meetings/a" });
  expect(out(await mcp.callTool("update_card", { card_id: "c_1", status: "done", result: "Saved" }, inner))).toEqual({ updated: true, card_id: "c_1", status: "done" });
});

test("template links: https only, unknown bots ignored, blank clears", async () => {
  expect(await team.setLinks({ insight: "http://x.ai/bot/1" })).not.toBe(null);
  expect(await team.setLinks({ Insight: "https://x.ai/bot/1", doer: "https://x.ai/bot/2", ghost: "https://x" })).toBe(null);
  expect(team.links()).toEqual({ insight: "https://x.ai/bot/1", doer: "https://x.ai/bot/2" });
  expect(await team.setLinks({ insight: "https://x.ai/bot/1", doer: "" })).toBe(null);
  expect(team.links()).toEqual({ insight: "https://x.ai/bot/1" });
});
