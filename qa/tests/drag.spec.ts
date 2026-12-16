// Drag anything anywhere (Max, 16 Dec 2026): in a project, lift a tile and drop it on a kind of thought, another
// project, or the Back arrow (out of this project). A mouse drags; a finger holds, then drags. Every drop has Undo.
import { test, expect, openTab, seed, stamp } from "./qa";
import type { Page, Locator } from "@playwright/test";

// Where it is once it has stopped moving (the board grows open with an animation).
async function center(l: Locator) { let prev = ""; for (let i = 0; i < 20; i++) { const b = (await l.boundingBox())!; const k = `${b.x},${b.y},${b.width}`; if (k === prev) return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; prev = k; await l.page().waitForTimeout(80); } const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }

/** Lift `from` and drop it on whatever `to()` finds once the tray is up. Touch on phones (hold, then move), mouse on desktop. */
async function drag(page: Page, from: Locator, to: () => Locator, touch: boolean) {
  await from.scrollIntoViewIfNeeded(); // late in a run the project holds dozens of notes
  const a = await center(from);
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    const pt = (x: number, y: number) => [{ x, y, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(a.x, a.y) });
    await page.waitForTimeout(520);
    await expect(page.locator(".droptray.up")).toBeVisible();
    const target = to(); await target.scrollIntoViewIfNeeded().catch(() => {}); const b = await center(target);
    for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8) });
    await expect(target).toHaveClass(/drop-on/);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 12, a.y + 12, { steps: 3 });
    await expect(page.locator(".droptray.up")).toBeVisible();
    const target = to(); const b = await center(target);
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await expect(target).toHaveClass(/drop-on/);
    await page.mouse.up();
  }
  await expect(page.locator(".droptray")).toHaveCount(0);
}

test.describe("Drag and drop in a project", () => {
  let note = "";
  test.beforeEach(async ({ page }) => { note = `Hip mobility idea for Fitness ${stamp()}`; await seed(page, note);
    await page.goto("/"); await openTab(page, "find");
    await page.getByRole("button", { name: "Fitness", exact: true }).click();
    await expect(page.getByRole("button", { name: new RegExp(note) }).first()).toBeVisible(); });
  const tile = (page: Page) => page.locator(".bd-body [data-i]").filter({ hasText: note }).first();
  const touchy = (info: { project: { name: string } }) => /iphone/.test(info.project.name);

  test("drop on a kind of thought relabels it, and Undo puts it back", async ({ page, problems }, info) => {
    await drag(page, tile(page), () => page.locator(".droptray [data-dk=realization]"), touchy(info));
    await expect(page.locator(".toast")).toContainText("Realizations");
    await expect(page.locator(".bd-topics.lens")).toContainText("Realizations");
    await page.locator(".toast button", { hasText: "Undo" }).click();
    await expect(page.locator(".bd-topics.lens [data-l=realization]")).toHaveCount(0);
  });

  test("drop on another project moves it there, and Undo brings it back", async ({ page, problems }, info) => {
    await drag(page, tile(page), () => page.locator(".droptray [data-dp]").filter({ hasText: /^Northwind Studio$/ }), touchy(info));
    await expect(page.locator(".toast")).toContainText("Moved to Northwind Studio");
    await expect(tile(page)).toHaveCount(0);
    await page.locator(".toast button", { hasText: "Undo" }).click();
    await expect(tile(page)).toBeVisible();
  });

  test("drop on the Back arrow takes it out of the project", async ({ page, problems }, info) => {
    await drag(page, tile(page), () => page.locator(".bd-close").first(), touchy(info));
    await expect(page.locator(".toast")).toContainText("Taken out of Fitness");
    await expect(tile(page)).toHaveCount(0);
  });

  test("in a short window every place to drop can still be reached", async ({ page, problems }, info) => {
    test.skip(/iphone/.test(info.project.name), "desktop window sizes");
    await page.setViewportSize({ width: 1280, height: 600 });
    await tile(page).scrollIntoViewIfNeeded(); const a = await center(tile(page));
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 12, a.y + 12, { steps: 3 });
    await expect(page.locator(".droptray.up")).toBeVisible(); await page.waitForTimeout(300);
    for (const k of ["realization", "message"]) await expect(page.locator(`.droptray [data-dk=${k}]`)).toBeInViewport();
    await expect(page.locator(".droptray .dt-out")).toBeInViewport();
    await page.mouse.up();
  });

  test("let go over nothing: it goes back, and a plain tap still opens it", async ({ page, problems }, info) => {
    await tile(page).scrollIntoViewIfNeeded(); const a = await center(tile(page)), h = { x: a.x + 30, y: a.y }; // back where it was: not a target
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 12, a.y + 12, { steps: 3 });
    await expect(page.locator(".droptray.up")).toBeVisible();
    await page.mouse.move(h.x, h.y, { steps: 6 }); await page.mouse.up();
    await expect(page.locator(".droptray")).toHaveCount(0);
    await expect(page.locator(".toast")).toHaveCount(0);
    await expect(tile(page)).toBeVisible(); await expect(tile(page)).not.toHaveClass(/lifted/);
    await page.waitForTimeout(500);
    await tile(page).click();
    await expect(page.getByRole("dialog", { name: new RegExp(note) })).toBeVisible();
  });
});
