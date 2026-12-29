// Roam's Magic Minutes: Connect Roam goes through a sign-in like the real one (fake-roam.ts), then every past meeting
// arrives once, with names on the lines; a call Granola had only the start of is filled in where it already was.
import { test, expect, checkScreen } from "./qa";
import { HELD, PRIVATE } from "../fake-roam";

const browse = async (page: any) => (await (await page.request.get("/api/browse")).json());
test("Connect Roam, allow it, and every past meeting arrives once, by name", async ({ page, problems }, info) => {
  // One of the calls is already here and private (something hard was said in it): its Roam copy must not come out.
  await page.request.post("/api/save", { multipart: { notes: "Jo Park: Some days I want to kill myself.", meeting: "1", meeting_title: PRIVATE.title, meeting_date: PRIVATE.day, meeting_app: "Granola" } });
  await expect.poll(async () => (await browse(page)).pending, { timeout: 20_000 }).toBe(0);
  await page.goto("/connectors"); await page.waitForLoadState("networkidle");
  const card = page.locator(".card", { has: page.locator(".name", { hasText: /^Roam$/ }) }); await expect(card).toBeVisible();
  await checkScreen(page, info, "Connectors with Roam");
  await card.getByRole("link", { name: "Connect Roam" }).click();
  await page.getByRole("link", { name: "Allow" }).click();
  await page.waitForLoadState("networkidle");
  await checkScreen(page, info, "After Roam's sign-in");
  await expect.poll(async () => { const s = await (await page.request.get("/api/connectors")).json(); return !!s.roam.last_sync && !s.roam.syncing && s.roam.saved; }, { timeout: 20_000 }).toBe(4);
  await expect.poll(async () => (await browse(page)).pending, { timeout: 20_000 }).toBe(0);
  const get = async (id: string) => (await (await page.request.get(`/api/item?id=${encodeURIComponent(id)}`)).json()).markdown as string;
  // The page Granola started: same address, project and switch, now with the whole call and who said what.
  const plan = await get("projects/qa-meeting-granola-thin");
  expect(plan).toContain("Sam Rivera: Good morning, let us start with the February launch.");
  expect(plan).toContain("[ ] Send the partner one-pager: By Friday (Jo Park)");
  const found = await (await page.request.get(`/api/search?q=${encodeURIComponent("barn winter beams")}`)).text();
  expect(found).not.toContain("meeting-from-roam-evening-call");
  // Filed under People, which never shares by itself: it asks in Clarify and stays off the company side meanwhile.
  const ask = ((await (await page.request.get("/api/cues")).json()).cues || []).find((c: any) => c.kind === "share" && c.title.includes(HELD.title));
  expect(ask?.question).toContain("Filed under People, which doesn't share by itself");
  expect(await get(ask.item)).not.toMatch(/^company: true/m);
  // Asking again brings nothing twice, and the call still being written up waits.
  await page.request.post("/api/connectors/roam/sync");
  await page.waitForTimeout(1500);
  const s = await (await page.request.get("/api/connectors")).json(); expect(s.roam.saved).toBe(4); expect(s.roam.error).toBeFalsy();
  await page.goto("/connectors"); await expect(card.locator(".chip")).toHaveText("On");
  await expect(card.getByText("Bring in older")).toHaveCount(0);
  await checkScreen(page, info, "Roam connected");
  // Signing in again and changing one's mind leaves the working sign-in alone.
  await page.goto("/connect/roam"); await page.getByRole("link", { name: "Cancel" }).click(); await expect(page.getByText("Nothing changed")).toBeVisible();
  expect((await (await page.request.get("/api/connectors")).json()).roam.connected).toBe(true);
  await page.request.post("/api/connectors/roam/disconnect"); // the next setup starts from the button again
});

test("Cancelling Roam's sign-in changes nothing, and an old sign-in link says what to do", async ({ page, problems }, info) => {
  await page.goto("/connectors"); const card = page.locator(".card", { has: page.locator(".name", { hasText: /^Roam$/ }) });
  await card.getByRole("link", { name: "Connect Roam" }).click();
  const allow = await page.getByRole("link", { name: "Allow" }).getAttribute("href");
  await page.getByRole("link", { name: "Cancel" }).click(); await expect(page.getByText("Nothing changed")).toBeVisible();
  expect((await (await page.request.get("/api/connectors")).json()).roam.connected).toBe(false);
  await page.goto("/connectors"); await expect(card.getByRole("link", { name: "Connect Roam" })).toBeVisible(); // a new sign-in makes the first link old
  await card.getByRole("link", { name: "Connect Roam" }).click(); await expect(page.getByRole("link", { name: "Allow" })).toBeVisible();
  await page.goto(allow!); await expect(page.getByText("This sign-in link is old")).toBeVisible();
  await checkScreen(page, info, "Roam: an old sign-in link");
  expect((await (await page.request.get("/api/connectors")).json()).roam.connected).toBe(false);
  await page.request.post("/api/connectors/roam/disconnect");
});

test("A meeting whose title holds a very long word or link opens without pushing the page sideways", async ({ page, problems }, info) => {
  const title = `Riverside School planning ${"withoutanyspace".repeat(6)} ${Date.now().toString(36)}`;
  await page.request.post("/api/save", { multipart: { notes: `Jo Park: The paths https://example.com/${"map-".repeat(30)} are ready.`, meeting: "1", meeting_title: title, meeting_date: "2026-12-20", meeting_app: "Roam" } });
  await expect.poll(async () => (await browse(page)).pending, { timeout: 20_000 }).toBe(0);
  const r = (await (await page.request.get(`/api/search?q=${encodeURIComponent(title)}`)).json()).results[0];
  await page.goto(`/?tab=find&item=${encodeURIComponent(r.id)}`); await expect(page.locator("#browse h2").first()).toContainText("Riverside School planning");
  await checkScreen(page, info, "A meeting with a very long word");
});

test("Waiting for a Roam admin's OK: the card says so, with no sign-in button to tap for nothing", async ({ page, problems }, info) => {
  const needs = "Roam needs an admin's OK for Recall. In Roam: Administration, then Developer, then approve Recall. Your meetings come in after that, nothing else to do here.";
  await page.route("**/api/connectors/all", async (r) => { const all = await (await r.fetch()).json(); await r.fulfill({ json: all.map((c: any) => c.id === "roam" ? { ...c, state: "needs-you", needs, action: undefined } : c) }); });
  await page.goto("/connectors"); const card = page.locator(".card", { has: page.locator(".name", { hasText: /^Roam$/ }) });
  await expect(card.locator(".chip")).toHaveText("Needs you"); await expect(card).toContainText("admin's OK"); await expect(card.getByRole("link")).toHaveCount(0);
  await checkScreen(page, info, "Roam waiting for an admin");
});
