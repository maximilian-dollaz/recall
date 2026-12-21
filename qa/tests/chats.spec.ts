// AI chats (Max, 20 Dec 2026): a conversation with Claude, ChatGPT or Grok Bot saved through the connector is kept
// whole and private, sits in its project's own "AI chats" section, and catch_up hands its "What mattered" to agents.
import { test, expect, openTab, checkScreen, stamp } from "./qa";

test("an AI chat lands in its project's AI chats section, private, and catch-up reads what mattered", async ({ page, problems }, info) => {
  const title = `Morning training plan chat ${stamp()}`;
  const chat = `## What mattered\n- I train best before sunrise\n- Claude: rest days are part of the plan\n\n**Me:** How should I plan my training for Fitness?\n\n**Claude:** Start with three mornings a week.\n`;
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
  await checkScreen(page, info, "AI chat open");
});
