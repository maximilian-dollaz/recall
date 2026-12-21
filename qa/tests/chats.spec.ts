// AI chats (Max, 20 Dec 2026): a conversation with Claude, ChatGPT or Grok Bot saved through the connector is kept
// whole and private, sits in its project's own "AI chats" section, and catch_up hands its "What mattered" to agents.
import { test, expect, openTab, checkScreen, stamp } from "./qa";

test("an AI chat lands in its project's AI chats section, private, and catch-up reads what mattered", async ({ page, problems }, info) => {
  const title = `Morning training plan chat ${stamp()}`;
  const chat = `## Summary\nPlanning morning training.\n\n## What mattered\n- I train best before sunrise\n- Claude: rest days are part of the plan\n\n## How it went\n- Me: good pace, fewer options next time\n- Claude: I should ask one question at a time\n\n**Me:** How should I plan my training for Fitness?\n\n**Claude:** Start with three mornings a week.\n` +
    Array.from({ length: 12 }, (_, i) => `\n**Me:** And week ${i + 2}?\n\n**Claude:** Add a little more distance, and keep one easy day.\n`).join("");
  const r = await page.request.post("/api/save", { multipart: {
    notes: "My training chat, for Fitness", chat: "1", chat_app: "Grok Bot", title,
    files: { name: `${title}.md`, mimeType: "text/markdown", buffer: Buffer.from(chat) } } });
  expect(r.ok()).toBe(true);
  await expect.poll(async () => (await (await page.request.get("/api/browse")).json()).pending, { timeout: 15_000 }).toBe(0);

  // catch_up's source: newest chats with the person's own "What mattered" list.
  const recent = await (await page.request.get("/api/chats/recent?limit=5")).json();
  const mine = recent.chats.find((c: any) => c.title === title);
  expect(mine, "the chat is listed for catch-up").toBeTruthy();
  expect(mine.with).toBe("Grok Bot");
  expect(mine.what_mattered).toContain("I train best before sunrise");
  expect(mine.what_mattered, "every point of What mattered, not just the first").toContain("rest days are part of the plan");
  expect(mine.what_mattered).not.toContain("How it went");
  expect(mine.how_it_went, "the review comes back to agents").toContain("ask one question at a time");
  expect(mine.summary).toBe("Planning morning training.");

  await page.goto("/"); await openTab(page, "find");
  await page.getByRole("button", { name: "Fitness", exact: true }).click();
  const section = page.locator("section.bucket.chats");
  await expect(section.locator("h3")).toContainText("AI chats");
  await expect(section.locator(".bd-card", { hasText: title })).toBeVisible();
  await expect(page.locator("section.bucket.notes .bd-card, section.bucket.documents .bd-card", { hasText: title })).toHaveCount(0);
  const card = section.locator(".bd-card", { hasText: title });
  await expect(card, "the card says who the chat was with").toContainText("with Grok Bot");
  await expect(card, "the card leads with the first thing that mattered").toContainText("I train best before sunrise");
  await checkScreen(page, info, "Project: AI chats");
  await section.locator(".bd-card", { hasText: title }).click();
  const item = page.getByRole("dialog", { name: new RegExp(title) });
  await expect(item).toBeVisible();
  await expect(item).toContainText("rest days are part of the plan");
  await expect(item.locator("h3", { hasText: title }), "no file-name heading above the chat").toHaveCount(0);
  // The first turn after the "What mattered" list is its own paragraph, not glued to the list.
  await expect(item.locator(".sh-body p", { hasText: "How should I plan my training" })).toHaveCount(1);
  await expect(item.locator(".sh-body ul", { hasText: "How should I plan" })).toHaveCount(0);
  await expect(item.locator(".sh-links a", { hasText: ".md" }), "no file chip repeating the chat").toHaveCount(0);
  // Scrolled to the end, Move to… is never under the gear.
  await item.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const mv = await item.locator(".mvbtn").boundingBox(), gear = await page.locator(".gear").boundingBox();
  if (mv && gear) expect(mv.y > gear.y + gear.height || mv.y + mv.height < gear.y || mv.x > gear.x + gear.width || mv.x + mv.width < gear.x, "Move to… clear of the gear").toBe(true);
  await checkScreen(page, info, "AI chat open");
});
