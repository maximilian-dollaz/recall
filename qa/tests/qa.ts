// Shared checks for every QA test: the page must never throw, log an error, or fail a request; nothing may spill
// off the side of the screen, overlap another control, or be too small to tap on a phone; text must be readable.
import { test as base, expect, type Page, type TestInfo } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

export const EMPTY_URL = `http://127.0.0.1:${Number(process.env.QA_PORT ?? 4504) + 20}`;

type Problems = { errors: string[] };
/** A test with the page watched: any page error, console error or failed request fails the test at the end. */
export const test = base.extend<{ problems: Problems }>({
  problems: async ({ page }, use, info) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => { if (!IGNORED_PAGE.some((r) => r.test(e.message))) errors.push(`page error: ${e.message}`); });
    page.on("console", (m) => { if (m.type() === "error" && !IGNORED_CONSOLE.some((r) => r.test(m.text()))) errors.push(`console error: ${m.text()}`); });
    page.on("response", (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
    page.on("requestfailed", (r) => { const f = r.failure()?.errorText ?? ""; if (!/ERR_ABORTED|cancelled|NS_BINDING_ABORTED|Load request cancelled|Frame load interrupted/i.test(f) && !info.annotations.some((a) => a.type === "offline")) errors.push(`request failed: ${r.method()} ${new URL(r.url()).pathname} (${f})`); });
    await use({ errors });
    expect(errors, "the page logged errors or a request failed").toEqual([]);
  },
});
export { expect };

// Noise that is not a bug in Recall: a browser refusing a missing favicon, a fake mic's permission chatter.
// (Requests: a cancelled one is not a failure; "Frame load interrupted" is Safari handing a file to Downloads.)
const IGNORED_CONSOLE = [/favicon/i, /Failed to load resource: the server responded with a status of 4\d\d/];
// Safari's words for a request cut off because the page was left (every request here is same-origin, so it is never
// a real access-control problem). The sweep reloads pages fast, so these come up there and mean nothing.
const IGNORED_PAGE = [/due to access control checks/];

/** Save notes straight to the twin (as the page does) and wait until the fake model has filed them. A note that
 *  names a project ("for Fitness") lands there; one that names none becomes a Clarify card. Lets each test make
 *  the data it needs instead of leaning on what earlier tests left behind. */
export async function seed(page: Page, ...notes: string[]) {
  for (const n of notes) { const r = await page.request.post("/api/save", { multipart: { notes: n } }); expect(r.ok()).toBe(true); }
  await expect.poll(async () => (await (await page.request.get("/api/browse")).json()).pending, { timeout: 15_000 }).toBe(0);
}
export const stamp = () => Date.now().toString(36);

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 600;

/** Open Recall on a tab and wait for it to settle. */
export async function openTab(page: Page, tab: "save" | "find" | "cues" | "improve") {
  if (!page.url().startsWith("http")) await page.goto("/");
  await page.waitForLoadState("networkidle").catch(() => {}); // the page reopens the last tab on load; let that finish first
  if (await page.locator(`#tab-${tab}`).getAttribute("aria-current") !== "page") await page.locator(`#tab-${tab}`).click();
  await expect(page.locator(`#${tab}`)).toBeVisible();
  await page.waitForLoadState("networkidle").catch(() => {});
}

/** Layout checks on what is on screen now. Returns problems as plain sentences. */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate((phone) => {
    const out: string[] = [];
    const W = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > W + 1) {
      const wide = [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > W + 1 && getComputedStyle(e).position !== "fixed"; })
        .filter((e) => !e.closest("[style*='overflow'], .dock, .rb-strip, nav") ).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${[...e.classList].join(".")}`);
      out.push(`page scrolls sideways (${document.documentElement.scrollWidth}px wide on a ${W}px screen)${wide.length ? ": " + wide.join(", ") : ""}`);
    }
    const visible = (e: Element) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05 && !(e as HTMLElement).closest("[hidden]"); };
    // A control's words, and where it is (id or class), so a report line leads straight to the code.
    const where = (e: Element) => e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}${e.classList.length ? "." + [...e.classList].slice(0, 2).join(".") : ""}${e.parentElement ? " in " + (e.parentElement.id ? "#" + e.parentElement.id : e.parentElement.tagName.toLowerCase() + (e.parentElement.classList[0] ? "." + e.parentElement.classList[0] : "")) : ""}`;
    const label = (e: Element) => `${((e as HTMLElement).innerText || e.getAttribute("aria-label") || e.getAttribute("title") || e.tagName).trim().replace(/\s+/g, " ").slice(0, 40)} [${where(e)}]`;
    // With a dialog open (an item's sheet), only what is in it can be tapped: check that layer alone.
    // The same for a panel that covers the whole screen (an open project board): what is under it is out of reach.
    // A screen-covering panel is a fixed layer over most of the screen that has controls of its own (a backdrop
    // picture has none). Found by shape, not by a point test, so it works the same in Safari and Chrome.
    const hasCtrl = (e: Element) => !!e.querySelector("button, a[href], input, textarea, [role=button]");
    const cover = (e: Element) => { const st = getComputedStyle(e); if (st.position !== "fixed" || !visible(e) || !hasCtrl(e)) return false; const r = e.getBoundingClientRect(); return r.width * r.height >= 0.6 * innerWidth * innerHeight; };
    const topCover = () => [...document.querySelectorAll("body *")].filter(cover).filter((e, _, all) => !all.some((o) => o !== e && o.contains(e))).pop();
    const modal = [...document.querySelectorAll("[role=dialog], dialog[open]")].filter(visible).pop() ?? topCover();
    // And a control under an opaque panel that covers the screen (the home grid under an open project) can't be
    // tapped either: keep only controls that are on top where they sit (or under the floating gear), plus any off screen.
    const onTop = (e: Element) => { const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
      const t = document.elementFromPoint(x, y); return !t || e === t || e.contains(t) || t.contains(e) || !!t.closest(".gear, .savebar"); };
    const ctrls = [...(modal ?? document).querySelectorAll("button, a[href], input:not([type=hidden]), textarea, select, [role=button]")].filter(visible).filter(onTop);
    // Floating chrome (the gear, a sticky Save bar) is meant to sit over content that scrolls under it.
    // Content in a panel that scrolls (a project board, itself fixed) is scrolling content, not chrome.
    const floating = (e: Element) => { for (let x: Element | null = e; x && x !== document.body; x = x.parentElement) { const st = getComputedStyle(x); if (x !== e && /auto|scroll/.test(st.overflowY) && x.scrollHeight > x.clientHeight) return false; if (st.position === "fixed" || st.position === "sticky") return true; } return false; };
    // A button laid inside a text box on purpose (the mic in the notes box) is part of that box.
    const field = (e: Element) => /^(TEXTAREA|INPUT|SELECT)$/.test(e.tagName);
    // So is a small corner button laid on a tile on purpose (a tile's delete ×): absolutely placed, much smaller, same parent.
    const area = (x: Element) => { const r = x.getBoundingClientRect(); return r.width * r.height; };
    const badge = (a: Element, b: Element) => a.parentElement === b.parentElement && [[a, b], [b, a]].some(([s, t]) => getComputedStyle(s).position === "absolute" && area(s) <= 48 * 48 && area(t) > 4 * area(s));
    const adornment = (a: Element, b: Element) => badge(a, b) || (field(a) || field(b)) && a.parentElement === b.parentElement && [a, b].some((x) => getComputedStyle(x).position === "absolute");
    // Two controls on top of each other: one of them can't be tapped.
    for (let i = 0; i < ctrls.length; i++) for (let j = i + 1; j < ctrls.length; j++) {
      const a = ctrls[i], b = ctrls[j]; if (a.contains(b) || b.contains(a) || floating(a) !== floating(b) || adornment(a, b)) continue;
      const r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
      const ox = Math.min(r.right, s.right) - Math.max(r.left, s.left), oy = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
      if (ox > 4 && oy > 4 && ox * oy > 0.3 * Math.min(r.width * r.height, s.width * s.height)) out.push(`"${label(a)}" and "${label(b)}" overlap`);
    }
    // On a phone a control smaller than 24px is a miss waiting to happen (Apple asks for 44; 24 is the floor).
    // A link inside a sentence is exempt, as in the accessibility rules (WCAG 2.5.8).
    const inline = (e: Element) => e.tagName === "A" && getComputedStyle(e).display === "inline";
    if (phone) for (const e of ctrls) { const r = e.getBoundingClientRect(); if ((r.width < 24 || r.height < 24) && !inline(e) && !(e as HTMLElement).closest(".chips, kbd")) out.push(`"${label(e)}" is too small to tap (${Math.round(r.width)}×${Math.round(r.height)})`); }
    // Text cut off with no way to see the rest.
    for (const e of [...document.querySelectorAll<HTMLElement>("button, h1, h2, h3, b, label")].filter(visible)) {
      const s = getComputedStyle(e); if (s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none" && s.webkitLineClamp) continue;
      if (e.scrollWidth > e.clientWidth + 2 && s.overflowX === "hidden" && e.clientWidth > 0) out.push(`"${label(e)}" is cut off`);
    }
    return [...new Set(out)];
  }, isPhone(page));
}

/** Scrolled to the very bottom, nothing may still sit under the floating gear or Save bar: the last thing on the
 *  page must be reachable and readable (the gear sitting on a tile's words counts, even if the tile is big). */
export async function hiddenAtBottom(page: Page): Promise<string[]> {
  const y = await page.evaluate(() => scrollY);
  // The page, and every panel that scrolls on its own (a project board), to the very bottom.
  await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); for (const e of document.querySelectorAll<HTMLElement>("body *")) { const o = getComputedStyle(e).overflowY; if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight) e.scrollTop = e.scrollHeight; } });
  await page.waitForTimeout(150);
  const out = await page.evaluate(() => {
    const isFloat = (e: Element) => { for (let x: Element | null = e; x && x !== document.body; x = x.parentElement) { const st = getComputedStyle(x); if (x !== e && /auto|scroll/.test(st.overflowY) && x.scrollHeight > x.clientHeight - 1 && st.position !== "fixed") return false; if (st.position === "fixed" || st.position === "sticky") return true; } return false; };
    const floats = [...document.querySelectorAll("body *")].filter((e) => { const p = getComputedStyle(e).position; const r = e.getBoundingClientRect(); return (p === "fixed" || p === "sticky") && r.width && r.height && r.height < innerHeight / 3 && !(e as HTMLElement).closest("[hidden]"); });
    const ctrls = [...document.querySelectorAll("button, a[href], input:not([type=hidden]), textarea, [role=button]")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && !isFloat(e) && !(e as HTMLElement).closest("[hidden]"); });
    const found: string[] = [];
    for (const c of ctrls) { const r = c.getBoundingClientRect(); for (const f of floats) { if (f.contains(c)) continue; const s = f.getBoundingClientRect();
      const ox = Math.min(r.right, s.right) - Math.max(r.left, s.left), oy = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
      if (ox > 8 && oy > 8 && ox * oy > 0.5 * Math.min(r.width * r.height, s.width * s.height)) found.push(`at the bottom of the page, "${((c as HTMLElement).innerText || c.getAttribute("aria-label") || c.tagName).trim().slice(0, 40)}" is hidden under "${((f as HTMLElement).innerText || f.getAttribute("aria-label") || f.tagName).trim().slice(0, 40)}"`); } }
    return found;
  });
  await page.evaluate((y) => scrollTo(0, y), y);
  return out;
}

/** Text that can't be read against its background (WCAG AA contrast), from axe. */
export async function contrastProblems(page: Page): Promise<string[]> {
  const r = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  return r.violations.flatMap((v) => v.nodes.map((n) => `low contrast: ${n.target.join(" ")} (${(n.any[0]?.message ?? "").replace(/\s+/g, " ").slice(0, 120)})`));
}

/** Screenshot attached to the report under a plain name, plus every layout and contrast check. */
export async function checkScreen(page: Page, info: TestInfo, name: string, opts: { contrast?: boolean } = {}) {
  await page.waitForTimeout(400); // let fades and slides finish
  const problems = [...await layoutProblems(page), ...await hiddenAtBottom(page), ...(opts.contrast === false ? [] : await contrastProblems(page))];
  // A phone gets the screen as the person sees it: Chromium's full-page capture drops the phone's touch-screen
  // setting for the rest of the test (found while building this suite), which would change what is tested after.
  await info.attach(`${name} (${info.project.name})`, { body: await page.screenshot({ fullPage: !isPhone(page) }), contentType: "image/png" });
  expect.soft(problems, `${name}: layout and readability`).toEqual([]);
}
