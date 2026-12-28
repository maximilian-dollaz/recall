// Drag anything anywhere (Max, 16 Dec 2026): in a project, lift a tile and drop it on a kind of thought, another
// project, or the Back arrow (out of this project). A mouse drags; a finger holds, then drags. Every drop has Undo.
import { test, expect, openTab, seed, stamp } from "./qa";
import type { Page, Locator } from "@playwright/test";

// Where it is once it has stopped moving (the board grows open with an animation).
async function center(l: Locator) { let prev = ""; for (let i = 0; i < 20; i++) { const b = (await l.boundingBox())!; const k = `${b.x},${b.y},${b.width}`; if (k === prev) return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; prev = k; await l.page().waitForTimeout(80); } const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }

/** Lift `from` and drop it on whatever `to()` finds once the tray is up. Touch on phones (hold, then move), mouse on desktop. */

/** A finger, in any browser: touch pointer events sent to whatever is under the point (CDP touch is Chromium-only,
 *  and the app listens to pointer events, so this is what WebKit on an iPhone sends it too). */
function finger(page: Page) {
  const send = (type: string, x: number, y: number) => page.evaluate(([type, x, y]) => {
    const t = document.elementFromPoint(x as number, y as number) ?? document.body;
    t.dispatchEvent(new PointerEvent(type as string, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x as number, clientY: y as number, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  }, [type, x, y] as const);
  return { down: (x: number, y: number) => send("pointerdown", x, y), move: (x: number, y: number) => send("pointermove", x, y), up: (x: number, y: number) => send("pointerup", x, y) };
}

async function drag(page: Page, from: Locator, to: () => Locator, touch: boolean) {
  await from.scrollIntoViewIfNeeded(); // late in a run the project holds dozens of notes
  const a = await center(from);
  if (touch) {
    const f = finger(page);
    await f.down(a.x, a.y);
    await page.waitForTimeout(520);
    await expect(page.locator(".droptray.up")).toBeVisible(); await page.waitForTimeout(320);
    const target = to(); await target.scrollIntoViewIfNeeded().catch(() => {}); const b = await center(target);
    for (let i = 1; i <= 8; i++) await f.move(a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8);
    await expect(target).toHaveClass(/drop-on/);
    await f.up(b.x, b.y);
  } else {
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 12, a.y + 12, { steps: 3 });
    await expect(page.locator(".droptray.up")).toBeVisible(); await page.waitForTimeout(320);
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

  test("a dropped tile leaves at once and the next one slides into its place", async ({ page, problems }, info) => {
    const other = `Shoulder warmup for Fitness ${stamp()}`; await seed(page, other);
    await page.reload(); await openTab(page, "find"); await page.getByRole("button", { name: "Fitness", exact: true }).click();
    await expect(tile(page)).toBeVisible();
    // A slow server: the tile still has to leave before it answers.
    await page.route("**/api/item/project", async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
    const tiles = page.locator(".bd-body [data-i]"); const ids = await tiles.evaluateAll((xs) => xs.map((x) => (x as HTMLElement).dataset.i));
    const mine = await tile(page).getAttribute("data-i"); const k = ids.indexOf(mine!); const next = ids[k + 1] ?? ids[k - 1];
    await tile(page).scrollIntoViewIfNeeded(); await page.waitForTimeout(200); const was = (await tile(page).boundingBox())!;
    await drag(page, tile(page), () => page.locator(".droptray [data-dp]").filter({ hasText: /^Northwind Studio$/ }), /iphone/.test(info.project.name));
    await expect(tile(page)).toHaveCount(0, { timeout: 900 });
    if (ids[k + 1]) { await page.waitForTimeout(450); const now = (await page.locator(`.bd-body [data-i="${next}"]`).boundingBox())!; expect(Math.abs(now.y - was.y) + Math.abs(now.x - was.x)).toBeLessThan(12); }
    await expect(page.locator(".toast")).toContainText("Moved to Northwind Studio");
    await expect(tile(page)).toHaveCount(0); // and it stays gone once the fresh view comes
  });

  test("held over Back it goes to Find; held over a project it opens; let go there and it lands in it", async ({ page, problems }, info) => {
    test.skip(/iphone/.test(info.project.name), "the touch path is covered by the other drags; this one walks two screens with a mouse");
    await tile(page).scrollIntoViewIfNeeded(); const a = await center(tile(page));
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 12, a.y + 12, { steps: 3 });
    const back = await center(page.locator(".bd-close").first()); await page.mouse.move(back.x, back.y, { steps: 8 });
    await expect(page.locator(".bd-close").first()).toHaveClass(/springing/);
    const panel = page.locator('.panel[data-dock]').filter({ hasText: "Northwind Studio" }).first();
    await expect(page.locator(".bd-title h2")).toHaveCount(0, { timeout: 4000 }); // back on Find, still carrying it
    await expect(panel).toBeVisible(); const p = await center(panel); await page.mouse.move(p.x, p.y, { steps: 8 });
    await expect(page.locator(".bd-title h2")).toContainText("Northwind Studio", { timeout: 3000 }); // it opened
    await page.waitForTimeout(600); const body = await center(page.locator(".bd-body"));
    await page.mouse.move(body.x, body.y, { steps: 5 }); await page.mouse.up();
    await expect(page.locator(".toast")).toContainText("Moved to Northwind Studio");
    await expect(page.locator(".bd-body [data-i]").filter({ hasText: note }).first()).toBeVisible();
  });

  test("with a finger: hold over Back, then over a project, let go inside it", async ({ page, problems }, info) => {
    test.skip(!/iphone/.test(info.project.name), "touch");
    const f = finger(page); let at = { x: 0, y: 0 };
    const slide = async (from: { x: number; y: number }, to: { x: number; y: number }) => { for (let i = 1; i <= 8; i++) await f.move(from.x + (to.x - from.x) * i / 8, from.y + (to.y - from.y) * i / 8); at = to; };
    await tile(page).scrollIntoViewIfNeeded(); const a = await center(tile(page));
    await f.down(a.x, a.y); await page.waitForTimeout(520);
    await expect(page.locator(".droptray.up")).toBeVisible();
    const back = await center(page.locator(".bd-close").first()); await slide(a, back);
    await expect(page.locator(".bd-title h2")).toHaveCount(0, { timeout: 4000 });
    const panel = page.locator('.panel[data-dock]').filter({ hasText: "Northwind Studio" }).first(); await panel.scrollIntoViewIfNeeded().catch(() => {});
    const p = await center(panel); await slide(back, p);
    await expect(page.locator(".bd-title h2")).toContainText("Northwind Studio", { timeout: 4000 });
    await page.waitForTimeout(700); const body = await center(page.locator(".bd-body")); await slide(p, body);
    await f.up(at.x, at.y);
    await expect(page.locator(".toast")).toContainText("Moved to Northwind Studio");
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
    await tile(page).evaluate((x) => x.scrollIntoView({ block: "start" })); await page.waitForTimeout(150); // above where the tray comes up
    const a = await center(tile(page)), h = { x: a.x + 30, y: a.y }; // back where it was: not a target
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
