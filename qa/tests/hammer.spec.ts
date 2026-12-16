// The hammer: on every screen, press every button and link that stays on the page, one at a time, from a fresh
// load each time. Nothing may throw, log an error or fail a request, and the page must still answer afterwards.
// Catches the "this button does nothing / breaks the page" bugs no one wrote a test for.
import { test, expect, openTab, layoutProblems } from "./qa";
import type { Page } from "@playwright/test";

const SCREENS: Record<string, (page: Page) => Promise<void>> = {
  save: async (p) => { await p.goto("/"); await openTab(p, "save"); },
  find: async (p) => { await p.goto("/"); await openTab(p, "find"); },
  project: async (p) => { await p.goto("/"); await openTab(p, "find"); await p.getByRole("button", { name: "Northwind Studio", exact: true }).click(); await p.locator(".pboard.open").waitFor(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(700); /* the board grows out of its tile */ },
  clarify: async (p) => { await p.goto("/"); await openTab(p, "cues"); },
  improve: async (p) => { await p.goto("/"); await openTab(p, "improve"); },
  connectors: async (p) => { await p.goto("/connectors"); await p.waitForLoadState("networkidle"); },
};
// Buttons that leave the twin (sign-in to Granola etc.), destroy the sample data other tests rely on, or open a
// system dialog the test can't close. Everything else gets pressed.
const SKIP = /^(Delete|Delete all|Connect (Granola|Otter|Fathom)|Disconnect|Sign out)/i;

for (const [name, open] of Object.entries(SCREENS)) {
  test(`press everything on ${name}`, async ({ page, problems }) => {
    test.setTimeout(180_000);
    await open(page);
    const targets = await page.evaluate(() => {
      // Only what a finger can reach now: on screen-sized layers, not covered by an open panel.
      const vis = (e: Element) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); if (!(r.width > 0 && r.height > 0 && s.visibility !== "hidden" && !(e as HTMLElement).closest("[hidden]"))) return false;
        e.scrollIntoView({ block: "center" }); const q = e.getBoundingClientRect(); const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!top && (e === top || e.contains(top)); };
      const cover = (() => { const c = [...document.querySelectorAll("body *")].filter((x) => { const r = x.getBoundingClientRect(); return getComputedStyle(x).position === "fixed" && !x.closest("[hidden]") && r.width * r.height >= 0.6 * innerWidth * innerHeight && !!x.querySelector("button, a[href], [role=button]"); }); return c.filter((x) => !c.some((o) => o !== x && o.contains(x))).pop(); })();
      const list = [...(cover ?? document).querySelectorAll("button, [role=button], a[href]")].filter(vis).filter((e) => !(e as HTMLButtonElement).disabled);
      return list.map((e, i) => { e.setAttribute("data-qa-hit", String(i)); return { i, kind: `${e.tagName}.${[...e.classList].sort().join(".")}`, label: ((e as HTMLElement).innerText || e.getAttribute("aria-label") || e.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 50), href: e.getAttribute("href") ?? "", type: e.getAttribute("type") ?? "" }; });
    });
    expect(targets.length, `${name} has something to press`).toBeGreaterThan(0);
    // The same control repeated (each Clarify card's "Fitness", each tile) is pressed a few times, not every time:
    // the sweep stays minutes long however much is in the library.
    const pressed: string[] = []; const seen = new Map<string, number>();
    for (const t of targets) {
      const key = `${t.kind}|${t.label.replace(/[0-9a-z]{8}$/i, "")}`, kindKey = t.kind;
      if ((seen.get(key) ?? 0) >= 1 || (seen.get(kindKey) ?? 0) >= 3) continue;
      seen.set(key, (seen.get(key) ?? 0) + 1); seen.set(kindKey, (seen.get(kindKey) ?? 0) + 1);
      if (SKIP.test(t.label) || /^https?:\/\/(?!127\.0\.0\.1)/.test(t.href) || t.href.startsWith("/connect/") || t.type === "submit") continue;
      await open(page);
      await page.evaluate(() => { const vis = (e: Element) => { const r = e.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0 && !(e as HTMLElement).closest("[hidden]"))) return false;
        e.scrollIntoView({ block: "center" }); const q = e.getBoundingClientRect(); const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!top && (e === top || e.contains(top)); };
        const cover = (() => { const c = [...document.querySelectorAll("body *")].filter((x) => { const r = x.getBoundingClientRect(); return getComputedStyle(x).position === "fixed" && !x.closest("[hidden]") && r.width * r.height >= 0.6 * innerWidth * innerHeight && !!x.querySelector("button, a[href], [role=button]"); }); return c.filter((x) => !c.some((o) => o !== x && o.contains(x))).pop(); })();
        [...(cover ?? document).querySelectorAll("button, [role=button], a[href]")].filter(vis).filter((e) => !(e as HTMLButtonElement).disabled).forEach((e, i) => e.setAttribute("data-qa-hit", String(i))); });
      const el = page.locator(`[data-qa-hit="${t.i}"]`);
      if (!(await el.count()) || !(await el.isVisible())) continue;
      await el.click({ timeout: 3000, trial: false }).catch((e) => { throw new Error(`could not press "${t.label}" on ${name}: ${String(e).split("\n")[0]}`); });
      pressed.push(t.label || t.href);
      await page.waitForTimeout(250);
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
      // Still alive: the page answers and the tab bar (or the Connectors page) is there.
      expect(await page.evaluate(() => document.readyState), `after pressing "${t.label}" the page is still alive`).toBe("complete");
      if (page.url().startsWith("http://127.0.0.1")) {
        const lp = await layoutProblems(page);
        expect.soft(lp.filter((x) => x.includes("scrolls sideways")), `after pressing "${t.label}" on ${name}`).toEqual([]);
      }
    }
    test.info().annotations.push({ type: "pressed", description: pressed.join(" · ") });
  });
}
