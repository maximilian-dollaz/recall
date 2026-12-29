// Roam's Magic Minutes: Connect Roam goes through a sign-in like the real one (fake-roam.ts), then every past meeting
// arrives once, with names on the lines; a call Granola had only the start of is filled in where it already was.
import { test, expect, checkScreen } from "./qa";

const browse = async (page: any) => (await (await page.request.get("/api/browse")).json());
test("Connect Roam, allow it, and every past meeting arrives once, by name", async ({ page, problems }, info) => {
  await page.goto("/connectors"); await page.waitForLoadState("networkidle");
  const card = page.locator(".card", { has: page.locator(".name", { hasText: /^Roam$/ }) }); await expect(card).toBeVisible();
  await checkScreen(page, info, "Connectors with Roam");
  await card.getByRole("link", { name: "Connect Roam" }).click();
  await page.getByRole("link", { name: "Allow" }).click();
  await page.waitForLoadState("networkidle");
  await checkScreen(page, info, "After Roam's sign-in");
  await expect.poll(async () => { const s = await (await page.request.get("/api/connectors")).json(); return !!s.roam.last_sync && !s.roam.syncing && s.roam.saved; }, { timeout: 20_000 }).toBe(2);
  await expect.poll(async () => (await browse(page)).pending, { timeout: 20_000 }).toBe(0);
  const get = async (id: string) => (await (await page.request.get(`/api/item?id=${encodeURIComponent(id)}`)).json()).markdown as string;
  // The page Granola started: same address, project and switch, now with the whole call and who said what.
  const plan = await get("projects/qa-meeting-granola-thin");
  expect(plan).toContain("Sam Rivera: Good morning, let us start with the February launch.");
  expect(plan).toContain("[ ] Send the partner one-pager: By Friday (Jo Park)");
  // Asking again brings nothing twice, and the call still being written up waits.
  await page.request.post("/api/connectors/roam/sync");
  await page.waitForTimeout(1500);
  const s = await (await page.request.get("/api/connectors")).json(); expect(s.roam.saved).toBe(2); expect(s.roam.error).toBeFalsy();
  await page.goto("/connectors"); await expect(card.locator(".chip")).toHaveText("On");
  await expect(card.getByText("Bring in older")).toHaveCount(0);
  await checkScreen(page, info, "Roam connected");
  await page.request.post("/api/connectors/roam/disconnect"); // the next setup starts from the button again
});
