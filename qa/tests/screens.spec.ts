// Every screen, looked at: each tab, a project, an item, the gear's Connectors page. Each gets a screenshot in the
// report and the layout + readability checks (qa.ts), in all four setups (desktop/iPhone × light/dark).
import { test, expect, openTab, checkScreen, seed, stamp, EMPTY_URL } from "./qa";

test("Save", async ({ page, problems }, info) => {
  await page.goto("/");
  await expect(page.locator("#save")).toBeVisible();
  await expect(page.locator("#submit")).toBeEnabled();
  await checkScreen(page, info, "Save");
});

test("Find home shows the projects and a + tile", async ({ page, problems }, info) => {
  await page.goto("/"); await openTab(page, "find");
  await expect(page.getByRole("button", { name: "Fitness", exact: true })).toBeVisible();
  await expect(page.locator("#addproj")).toBeVisible();
  await checkScreen(page, info, "Find");
});

test("A project and an item in it", async ({ page, problems }, info) => {
  const note = `Morning run plan for Fitness ${stamp()}`;
  // Enough notes to fill a phone screen, so the bottom of the board (under the gear) is tested too.
  await seed(page, note, ...Array.from({ length: 5 }, (_, i) => `Fitness log ${i + 1}: a walk, some stretching, notes on how it felt ${stamp()}`));
  await page.goto("/"); await openTab(page, "find");
  await page.getByRole("button", { name: "Fitness", exact: true }).click();
  await expect(page.getByRole("button", { name: new RegExp(note) }).first()).toBeVisible();
  await checkScreen(page, info, "Project");
  await page.getByRole("button", { name: new RegExp(note) }).first().click();
  const item = page.getByRole("dialog", { name: new RegExp(note) });
  await expect(item).toBeVisible();
  await checkScreen(page, info, "Item");
  await item.getByRole("button", { name: "Close" }).click();
  await expect(item).toBeHidden();
});

test("Clarify", async ({ page, problems }, info) => {
  await seed(page, `A thought about the breath ${stamp()}`);
  await page.goto("/"); await openTab(page, "cues");
  await expect(page.locator("#cue-list .cue, #cue-list .crow").first()).toBeVisible();
  await checkScreen(page, info, "Clarify");
});

test("Improve", async ({ page, problems }, info) => {
  await page.goto("/"); await openTab(page, "improve");
  await checkScreen(page, info, "Improve");
});

test("Connectors (the gear)", async ({ page, problems }, info) => {
  await page.goto("/");
  const gear = page.getByRole("link", { name: /settings|connectors/i }).last();
  await expect(gear).toBeVisible();
  await gear.click();
  await expect(page).toHaveURL(/\/connectors/);
  await checkScreen(page, info, "Connectors");
});

test("A brand-new library (first run)", async ({ page, problems }, info) => {
  await page.goto(EMPTY_URL + "/");
  await checkScreen(page, info, "First run: Save");
  await page.locator("#tab-find").click(); await page.waitForLoadState("networkidle");
  await checkScreen(page, info, "First run: Find");
  await page.locator("#tab-cues").click(); await page.waitForLoadState("networkidle");
  await expect(page.getByText("Nothing waiting on you")).toBeVisible();
  await checkScreen(page, info, "First run: Clarify");
});
