// Roam's Magic Minutes: Connect Roam goes through a sign-in like the real one (fake-roam.ts), then every past meeting
// arrives once, with names on the lines; a call Granola had only the start of is filled in where it already was.
import { test, expect, checkScreen, isPhone } from "./qa";
import { HELD, PRIVATE } from "../fake-roam";

/** Connect Roam on the Connectors card, up to Roam's own page: a phone goes by way of "Sign in here". */
const toRoam = async (page: any, card: any) => {
  await card.getByRole("link", { name: "Connect Roam" }).click();
  const here = page.getByRole("link", { name: "Sign in here" }); const allow = page.getByRole("link", { name: "Allow" });
  await expect(here.or(allow)).toBeVisible(); if (await here.isVisible()) await here.click(); await expect(allow).toBeVisible();
};
const browse = async (page: any) => (await (await page.request.get("/api/browse")).json());
test("Connect Roam, allow it, and every past meeting arrives once, by name", async ({ page, problems }, info) => {
  // One of the calls is already here and private (something hard was said in it): its Roam copy must not come out.
  await page.request.post("/api/save", { multipart: { notes: "Jo Park: Some days I want to kill myself.", meeting: "1", meeting_title: PRIVATE.title, meeting_date: PRIVATE.day, meeting_app: "Granola" } });
  await expect.poll(async () => (await browse(page)).pending, { timeout: 20_000 }).toBe(0);
  await page.goto("/connectors"); await page.waitForLoadState("networkidle");
  const card = page.locator(".card", { has: page.locator(".name", { hasText: /^Roam$/ }) }); await expect(card).toBeVisible();
  await checkScreen(page, info, "Connectors with Roam");
  await toRoam(page, card);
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
  await page.goto("/connect/roam?go=1"); await page.getByRole("link", { name: "Cancel" }).click(); await expect(page.getByText("Nothing changed")).toBeVisible();
  expect((await (await page.request.get("/api/connectors")).json()).roam.connected).toBe(true);
  await page.request.post("/api/connectors/roam/disconnect"); // the next setup starts from the button again
});

test("Cancelling Roam's sign-in changes nothing, and an old sign-in link says what to do", async ({ page, problems }, info) => {
  await page.goto("/connectors"); const card = page.locator(".card", { has: page.locator(".name", { hasText: /^Roam$/ }) });
  await toRoam(page, card);
  const allow = await page.getByRole("link", { name: "Allow" }).getAttribute("href");
  await page.getByRole("link", { name: "Cancel" }).click(); await expect(page.getByText("Nothing changed")).toBeVisible();
  expect((await (await page.request.get("/api/connectors")).json()).roam.connected).toBe(false);
  await page.goto("/connectors"); await expect(card.getByRole("link", { name: "Connect Roam" })).toBeVisible(); // a new sign-in makes the first link old
  if (isPhone(page)) await page.request.post("/api/connectors/roam/disconnect"); // on a phone the link handed out stays good for 30 minutes, so start from nothing
  await toRoam(page, card);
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

// The Roam app takes over Roam's sign-in page on an iPhone or iPad: Recall hands over the link instead (apple-signin.ts).
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const IPAD = MAC.replace(/ Version.*/, ""); // Recall on an iPad's Home Screen: a Mac, without "Safari"
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
for (const [name, userAgent, viewport] of [["iPhone", PHONE, { width: 393, height: 660 }], ["iPad", IPAD, { width: 820, height: 1106 }]] as const)
  test(`${name}: the sign-in link is handed over, survives a reload, finishes in another browser, and the page says so`, async ({ browser, colorScheme, baseURL }, info) => {
    const c = await browser.newContext({ userAgent, viewport, hasTouch: true, colorScheme, baseURL }), page = await c.newPage();
    await page.request.post("/api/connectors/roam/disconnect");
    await page.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", { value: 5 })); // as a real iPhone and iPad say; the emulation says 1
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { (window as any).copied = t; } } }));
    await page.goto("/connect/roam");
    const copy = page.getByRole("button", { name: "Copy the sign-in link" }); await copy.click();
    await expect(page.getByText("Copied. Now paste it into Safari.")).toBeVisible();
    await checkScreen(page, info, `Connect Roam on an ${name}`);
    const url = await page.evaluate(() => (window as any).copied); expect(url).toContain("/oauth/authorize?");
    await page.reload(); await copy.click(); expect(await page.evaluate(() => (window as any).copied)).toBe(url); // back from Safari, the app may reload
    // "Sign in here" opened the Roam app, or was cancelled: the link already copied still works, and so does asking twice at once.
    await page.getByRole("link", { name: "Sign in here" }).click(); await page.getByRole("link", { name: "Cancel" }).click(); await page.waitForLoadState();
    const again = await Promise.all([1, 2].map(async () => (await (await page.request.get("/connect/roam?link=1")).json()).url)); expect(again).toEqual([url, url]);
    await page.goto("/connect/roam"); await expect(copy).toBeEnabled();
    const other = await (await browser.newContext()).newPage(); await other.goto(url); await other.getByRole("link", { name: "Allow" }).click(); await other.waitForLoadState();
    await other.reload(); await expect(other.getByText("This sign-in link is old")).toHaveCount(0); // Safari reloads the page it finished on
    await expect(page.getByRole("heading", { name: "Roam is connected" })).toBeVisible({ timeout: 12_000 });
    await checkScreen(page, info, `Roam connected on an ${name}`);
    await page.reload(); await expect(page.getByRole("heading", { name: "Roam is connected" })).toBeVisible(); // reloaded after it finished
    await page.request.post("/api/connectors/roam/disconnect"); await other.context().close(); await c.close();
  });

test("A phone that can't copy shows the link itself, and a sign-in that won't open can be tried again", async ({ browser, baseURL }, info) => {
  const c = await browser.newContext({ userAgent: PHONE, viewport: { width: 393, height: 660 }, hasTouch: true, baseURL }), page = await c.newPage();
  await page.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("no"); } } }); Object.defineProperty(navigator, "share", { value: undefined }); });
  let down = true; await page.route("**/connect/roam?link=1", (r) => (down ? r.fulfill({ status: 502, json: {} }) : r.continue()));
  await page.goto("/connect/roam"); await expect(page.getByText("Roam's sign-in didn't open.")).toBeVisible(); down = false;
  await page.getByRole("button", { name: "Try again" }).click(); await page.getByRole("button", { name: "Copy the sign-in link" }).click();
  await expect(page.locator("#url")).toContainText("/oauth/authorize?"); await checkScreen(page, info, "Connect Roam: the link itself"); await c.close();
});

test("A Mac's Safari goes straight to Roam's sign-in", async ({ browser, baseURL }) => {
  const c = await browser.newContext({ userAgent: MAC, hasTouch: false, baseURL }), page = await c.newPage();
  await page.goto("/connect/roam"); await expect(page.getByRole("link", { name: "Allow" })).toBeVisible(); await c.close();
});

test("Signing in to Roam again on a phone: only the new sign-in counts, and an admin's OK still missing is said", async ({ browser, baseURL }, info) => {
  const c = await browser.newContext({ userAgent: PHONE, viewport: { width: 320, height: 568 }, hasTouch: true, baseURL }), page = await c.newPage();
  let roam: any = { connected: true, signed_in_at: "2026-12-01T00:00:00Z", error: "Roam's sign-in expired. Connect it again." };
  await page.route("**/api/connectors", (r) => r.fulfill({ json: { roam } }));
  await page.goto("/connect/roam"); await expect(page.getByRole("button", { name: "Copy the sign-in link" })).toBeEnabled();
  await page.waitForTimeout(4500); await expect(page.getByRole("heading", { name: "Roam is connected" })).toBeHidden();
  roam = { connected: true, signed_in_at: "2026-12-29T00:00:00Z", error: "Roam needs an admin's OK for Recall." };
  await expect(page.getByRole("heading", { name: "Roam is connected" })).toBeVisible(); await expect(page.locator("#done")).toContainText("admin's OK"); await expect(page.getByText("coming in")).toHaveCount(0);
  await checkScreen(page, info, "Signed in to Roam, waiting for an admin"); await c.close();
});

test("A phone signed out of Recall is told so, and Back returns to where Connect Roam was tapped", async ({ browser, baseURL }, info) => {
  const c = await browser.newContext({ userAgent: PHONE, viewport: { width: 320, height: 568 }, hasTouch: true, baseURL }), page = await c.newPage();
  await page.request.post("/api/connectors/roam/disconnect"); await page.goto("/"); await page.evaluate(() => { location.href = "/connect/roam"; });
  await expect(page.getByRole("button", { name: "Copy the sign-in link" })).toBeEnabled(); await page.getByRole("link", { name: "Back" }).click(); await expect(page).toHaveURL(/:\d+\/$/);
  await page.route("**/connect/roam?link=1", (r) => r.fulfill({ status: 401, body: "" })); await page.goto("/connect/roam");
  await expect(page.getByText("You're signed out of Recall.")).toBeVisible(); await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await checkScreen(page, info, "Connect Roam, signed out"); await c.close();
});
