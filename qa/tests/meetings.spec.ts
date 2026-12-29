// Company meetings (the True Nature side): the latest three on the company home, every meeting with who and what,
// filters by person and subject, a long meeting, one with no labels yet and an empty one, in all four setups.
import { test, expect, openTab, checkScreen, stamp } from "./qa";

const toCompany = async (page: any) => {
  await page.addInitScript(() => { try { localStorage.setItem("cl-space", "team"); } catch {} });
  await page.goto("/"); await openTab(page, "find");
};
// Meetings live inside their project (Max, 18 Dec 2026), not on the company's Find page.
const openMeeting = async (page: any, project: string, title: string) => {
  await page.getByRole("button", { name: new RegExp(project) }).first().click();
  const card = page.locator(".mcard", { hasText: title }); await expect(card).toBeVisible(); await card.click();
  await expect(page.locator("#browse h2").first()).toContainText(title);
};

test("The company's Find page has no Meetings section; a project's Meetings section shows each with its date and who", async ({ page, problems }, info) => {
  await toCompany(page);
  await expect(page.locator("#projstage")).toBeVisible();
  await expect(page.locator("#mtgstage")).toHaveCount(0);
  await page.getByRole("button", { name: /Northwind Studio/ }).first().click();
  const sec = page.locator("section.bucket.meetings"); await expect(sec).toBeVisible();
  const card = sec.locator(".mcard", { hasText: "Northwind Studio launch sync" });
  await expect(card.locator(".mdate")).toHaveText(/Dec 15/); await expect(card).toContainText("With Sam Rivera, Jo Park, QA");
  await checkScreen(page, info, "Project with meetings");
});

test("A meeting leads with its next step and your own action items; a name shows only what that person said; Back returns to the project", async ({ page, problems }, info) => {
  await toCompany(page);
  await openMeeting(page, "Northwind Studio", "Northwind Studio launch sync");
  await expect(page.locator(".mtg-box", { hasText: "Next step" })).toContainText("Send the new launch timeline");
  await expect(page.locator(".mtg-box", { hasText: "Your action items" })).toContainText("Book the venue");
  await page.locator('[data-who="Sam Rivera"]').click();
  await expect(page.locator("#mtg-said")).toContainText("February gives us room");
  await expect(page.locator("#mtg-said")).not.toContainText("I will send the new timeline");
  await checkScreen(page, info, "What one person said");
  await page.locator('[data-who="Sam Rivera"]').click();
  await expect(page.locator("#mtg-all")).toBeVisible();
  await page.locator("#back").click();
  await expect(page.locator("section.bucket.meetings")).toBeVisible();
});

test("A very long meeting and one with no labels open cleanly from their projects", async ({ page, problems }, info) => {
  await toCompany(page);
  await openMeeting(page, "Riverside School", "Riverside School quarterly planning");
  await checkScreen(page, info, "Meeting: long");
  await page.locator("#back").click();
  await page.locator(".bd-close").first().click();
  await openMeeting(page, "Fitness", "Fitness check-in");
  await checkScreen(page, info, "Meeting: no labels");
});

test("On a slow connection, Back from a meeting and then its project still lands on the projects", async ({ page, problems }) => {
  await toCompany(page);
  await openMeeting(page, "Riverside School", "Riverside School quarterly planning");
  await page.route("**/api/browse", async r => { await new Promise(d => setTimeout(d, 1200)); await r.continue(); });
  await page.locator("#back").click();
  await page.locator(".bd-close").first().click();
  await expect(page.locator("#projstage")).toBeVisible({ timeout: 10_000 });
});

test("Unsure whether a meeting is the company's: Clarify asks, and Keep private answers it", async ({ page, problems }, info) => {
  // Its own meeting each run (the setups share one library): True Nature named once, in passing.
  const title = `Garden walk ${stamp()}`;
  const r = await page.request.post("/api/save", { multipart: { notes: "We walked the beds by the fence and talked about the soil and the light in the afternoon. ".repeat(3) + "Someone said True Nature could host a picnic there.", meeting: "1", meeting_title: title, meeting_date: "2026-12-20", meeting_app: "Granola" } });
  expect(r.ok()).toBe(true);
  // Filing runs in the background (slower when the whole suite is running): wait for its question, then find its card.
  let cueId = "";
  await expect.poll(async () => { const cs = (await (await page.request.get("/api/cues")).json()).cues || []; cueId = cs.find((c: any) => c.kind === "share" && JSON.stringify(c).includes(title))?.id || ""; return !!cueId; }, { timeout: 40_000 }).toBe(true);
  await page.goto("/"); await openTab(page, "cues");
  const card = page.locator(`.cue[data-cue="${cueId}"]`);
  await expect(card).toContainText("Share it with the team?");
  await expect(card.getByRole("button", { name: /Share with True Nature/ })).toBeVisible();
  await checkScreen(page, info, "Clarify: share with the team?");
  await card.getByRole("button", { name: /Keep private/ }).click();
  await expect(page.locator(`.cue[data-cue="${cueId}"]`)).toHaveCount(0);
});

test("A company call with personal talk in it asks, and the question says that is why", async ({ page, problems }) => {
  const title = `True Nature planning ${stamp()}`;
  await page.request.post("/api/save", { multipart: { notes: "Jo Park: True Nature opens in spring and we walk the beds first. ".repeat(4) + "Sam Rivera: And my birthday is on Sunday, come by.", meeting: "1", meeting_title: title, meeting_date: "2026-12-20", meeting_app: "Granola" } });
  let cue: any; await expect.poll(async () => { cue = ((await (await page.request.get("/api/cues")).json()).cues || []).find((c: any) => c.kind === "share" && JSON.stringify(c).includes(title)); return !!cue; }, { timeout: 40_000 }).toBe(true);
  expect(cue.question).toBe("This call mixes work and personal talk. Share it with the team?");
});

test("From each person: pick a person, see everything they brought into the company library, open one", async ({ page, problems }, info) => {
  await toCompany(page);
  const chip = page.locator('[data-person]').first(); await expect(chip).toBeVisible();
  const name = (await chip.textContent())!.trim();
  await chip.click();
  await expect(page.locator("#browse h2").first()).toHaveText(`From ${name}`);
  await expect(page.locator("#browse [data-pi]").first()).toBeVisible();
  await checkScreen(page, info, "From one person");
  await page.locator("#browse [data-pi]").first().click();
  await page.locator("#back").click();
  await expect(page.locator("#browse h2").first()).toHaveText(`From ${name}`);
});
