// Company meetings (the True Nature side): the latest three on the company home, every meeting with who and what,
// filters by person and subject, a long meeting, one with no labels yet and an empty one, in all four setups.
import { test, expect, openTab, checkScreen } from "./qa";

const toCompany = async (page: any) => {
  await page.addInitScript(() => { try { localStorage.setItem("cl-space", "team"); } catch {} });
  await page.goto("/"); await openTab(page, "find");
  await expect(page.locator("#mtgstage")).toBeVisible();
};

test("Meetings lead the company home: the latest three, with who was there and the subjects", async ({ page, problems }, info) => {
  await toCompany(page);
  const rows = page.locator("#mtgstage .mtg");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("Northwind Studio launch sync");
  await expect(rows.first()).toContainText("With Sam Rivera, Jo Park, QA");
  await expect(rows.first()).toContainText("launch date");
  await checkScreen(page, info, "Company home with meetings");
});

test("All meetings: filter by a person, then a subject, then clear both", async ({ page, problems }, info) => {
  await toCompany(page);
  await page.locator("#mtgall").click();
  await expect(page.locator("#browse h2", { hasText: "Meetings" })).toBeVisible();
  await expect(page.locator("#browse .mtg")).toHaveCount(4);
  await page.locator('.mtg-chip[data-v="Jo Park"]').click();
  await expect(page.locator("#browse .mtg")).toHaveCount(2);
  await page.locator('.mtg-chip[data-v="budget"]').click();
  await expect(page.locator("#browse .mtg")).toHaveCount(2);
  await page.locator('.mtg-chip[data-v="launch date"]').click();
  await expect(page.locator("#browse .mtg")).toHaveCount(1);
  await checkScreen(page, info, "Meetings filtered");
  await page.locator('.mtg-chip[data-v="launch date"]').click(); // a subject tapped again clears it
  await expect(page.locator("#browse .mtg")).toHaveCount(2);
  await page.locator('.mtg-chip[data-v="Jo Park"]').click();
  await expect(page.locator("#browse .mtg")).toHaveCount(4);
  await page.locator("#back").click();
  await expect(page.locator("#mtgstage")).toBeVisible();
});

test("A labelled meeting reads: who, subjects, decisions, action items; Back returns to the list", async ({ page, problems }, info) => {
  await toCompany(page);
  await page.locator("#mtgall").click();
  await page.locator(".mtg", { hasText: "Northwind Studio launch sync" }).click();
  await expect(page.locator("#browse")).toContainText("Who was there");
  await expect(page.locator("#browse")).toContainText("Jo Park: Send the new timeline (Friday)");
  await checkScreen(page, info, "Meeting");
  await page.locator("#back").click();
  await expect(page.locator("#browse h2", { hasText: "Meetings" })).toBeVisible();
});

test("A very long meeting, one with no labels and an empty one all open cleanly", async ({ page, problems }, info) => {
  await toCompany(page);
  await page.locator("#mtgall").click();
  for (const name of ["Riverside School quarterly planning", "Fitness check-in", "Untitled meeting"]) {
    await page.locator(".mtg", { hasText: name }).click();
    await expect(page.locator("#browse h2").first()).toContainText(name);
    await checkScreen(page, info, `Meeting: ${name}`);
    await page.locator("#back").click();
    await expect(page.locator("#browse h2", { hasText: "Meetings" })).toBeVisible();
  }
});

test("A meeting leads with its next step and your own action items; a name shows only what that person said", async ({ page, problems }, info) => {
  await toCompany(page);
  await page.locator("#mtgall").click();
  await page.locator(".mtg", { hasText: "Northwind Studio launch sync" }).click();
  await expect(page.locator(".mtg-box", { hasText: "Next step" })).toContainText("Send the new launch timeline");
  await expect(page.locator(".mtg-box", { hasText: "Your action items" })).toContainText("Book the venue");
  await page.locator('[data-who="Sam Rivera"]').click();
  await expect(page.locator("#mtg-said")).toContainText("February gives us room");
  await expect(page.locator("#mtg-said")).not.toContainText("I will send the new timeline");
  await checkScreen(page, info, "What one person said");
  await page.locator('[data-who="Sam Rivera"]').click();
  await expect(page.locator("#mtg-all")).toBeVisible();
});
