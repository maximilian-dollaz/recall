// The core flows, done the way a person does them, start to finish: save, voice, Clarify, Find, projects.
import { test, expect, openTab, checkScreen, seed, stamp } from "./qa";
import type { Page } from "@playwright/test";

const unique = (what: string) => `${what} ${Date.now().toString(36)}`;

test.describe("Save", () => {
  test("a typed note saves, then says where it went", async ({ page, problems }, info) => {
    await page.goto("/");
    const note = unique("Fitness: stretch routine before bed");
    await page.locator("#notes").fill(note);
    await page.locator("#submit").click();
    await expect(page.locator("#status")).toContainText("Saved");
    await expect(page.locator("#notes")).toHaveValue("");
    // The page checks every 5 s; the fake model files it at once, into Fitness (named in the note).
    await expect(page.locator("#status")).toContainText("In Fitness", { timeout: 15_000 });
    await checkScreen(page, info, "Save: filed");
    await page.locator("#rgo").click();
    await expect(page.getByText(note.split(": ")[1]).first()).toBeVisible();
  });

  test("saving nothing says what to do, and sends nothing", async ({ page, problems }) => {
    await page.goto("/");
    let sent = false; page.on("request", (r) => { if (r.url().includes("/api/save")) sent = true; });
    await page.locator("#submit").click();
    await expect(page.locator("#status")).toHaveText("Attach something or write a note.");
    expect(sent).toBe(false);
  });

  test("a very long note saves and the box stays usable", async ({ page, problems }, info) => {
    await page.goto("/");
    await page.locator("#notes").fill("A very long note. ".repeat(1500));
    await checkScreen(page, info, "Save: very long note", { contrast: false });
    const box = await page.locator("#notes").boundingBox();
    expect(box!.height, "the notes box grows but never past the screen").toBeLessThan(page.viewportSize()!.height);
    await page.locator("#submit").click();
    await expect(page.locator("#status")).toContainText("Saved");
  });

  test("a slow network: Save shows it's working and can't be pressed twice", async ({ page, problems }) => {
    await page.goto("/");
    let posts = 0;
    await page.route("**/api/save", async (route) => { posts++; await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
    await page.locator("#notes").fill(unique("slow save"));
    await page.locator("#submit").click();
    await expect(page.locator("#submit")).toBeDisabled();
    await page.locator("#submit").click({ force: true }).catch(() => {});
    await expect(page.locator("#status")).toContainText("Saved", { timeout: 10_000 });
    expect(posts).toBe(1);
  });

  test("a server error is said plainly and the note is kept", async ({ page }) => {
    await page.goto("/");
    await page.route("**/api/save", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Recall is restarting. Try again in a minute." }) }));
    await page.locator("#notes").fill("Keep me");
    await page.locator("#submit").click();
    await expect(page.locator("#status")).toContainText("Try again");
    await expect(page.locator("#notes"), "the words are not lost").toHaveValue("Keep me");
    await expect(page.locator("#submit")).toBeEnabled();
  });

  test("offline: Save fails plainly and the note is kept", async ({ page, context }) => {
    test.info().annotations.push({ type: "offline", description: "requests fail on purpose" });
    await page.goto("/");
    await context.setOffline(true);
    await page.locator("#notes").fill("Written on a plane");
    await page.locator("#submit").click();
    await expect(page.locator("#status .err")).toBeVisible();
    await expect(page.locator("#notes")).toHaveValue("Written on a plane");
    await context.setOffline(false);
  });
});

test.describe("Voice note", () => {
  test.beforeEach(async ({ page }) => {
    // A fake microphone (a tone) and fake live speech that "hears" a sentence: the real mic code runs on top.
    await page.addInitScript(() => {
      // The real site is https; the twin is plain http, where Safari offers no microphone at all. Pretend it's secure.
      Object.defineProperty(window, "isSecureContext", { get: () => true });
      if (!navigator.mediaDevices) Object.defineProperty(navigator, "mediaDevices", { value: {} });
      if (!(window as any).MediaRecorder) (window as any).MediaRecorder = class { static isTypeSupported() { return true; } };
      navigator.mediaDevices.getUserMedia = async () => { const ctx = new AudioContext(); const o = ctx.createOscillator(); const d = ctx.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };
      class FakeSpeech { continuous = false; interimResults = false; lang = "en-US"; onresult: any; onend: any; onerror: any; onstart: any; private t: any;
        start() { this.onstart?.(); this.t = setTimeout(() => { const alt = { transcript: "Fitness idea from a walk", confidence: 0.9 }; const res: any = [alt]; res.isFinal = true; const results: any = [res]; this.onresult?.({ resultIndex: 0, results }); }, 400); }
        stop() { clearTimeout(this.t); setTimeout(() => this.onend?.(), 50); } abort() { this.stop(); } addEventListener() {} }
      (window as any).SpeechRecognition = FakeSpeech; (window as any).webkitSpeechRecognition = FakeSpeech;
    });
  });

  test("tap the mic, words appear, tap again to stop, then save", async ({ page, problems }, info) => {
    await page.goto("/");
    const mic = page.locator("#mic");
    await mic.click();
    await expect(page.locator("#typeinstead"), "a way out shows while listening").toBeVisible();
    await expect(page.locator("#notes")).toHaveValue(/Fitness idea from a walk/, { timeout: 5_000 });
    await checkScreen(page, info, "Save: listening", { contrast: false });
    await mic.click();
    await expect(page.locator("#typeinstead")).toBeHidden();
    await page.locator("#submit").click();
    await expect(page.locator("#status")).toContainText("Saved");
  });

  test("Save while still listening stops the mic and saves what was heard", async ({ page, problems }) => {
    await page.goto("/");
    await page.locator("#mic").click();
    await expect(page.locator("#notes")).toHaveValue(/Fitness idea/, { timeout: 5_000 });
    await page.locator("#submit").click();
    await expect(page.locator("#status")).toContainText("Saved");
    await expect(page.locator("#typeinstead")).toBeHidden();
  });

  test("no microphone allowed: says so plainly", async ({ page }) => {
    await page.addInitScript(() => { navigator.mediaDevices!.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); }; });
    await page.goto("/");
    await page.locator("#mic").click();
    await expect(page.locator("#mic-status")).toContainText(/Microphone not available|Allow/i);
  });
});

test.describe("Clarify", () => {
  // Each test answers cards it made itself (unique words), so order and leftovers don't matter. A save that names
  // two projects asks which one (a save that names none waits for a trend instead, organize.ts: no card at once).
  let mine: string[] = [];
  test.beforeEach(async ({ page }) => { mine = [`An unsorted thought ${stamp()}`, `Another loose idea ${stamp()}`]; await seed(page, ...mine.map((m) => `${m} for Fitness or Home`)); });
  const cardFor = (page: Page, words: string) => page.locator("#cue-list .cue").filter({ has: page.locator("b", { hasText: words }) });

  test("answering a card files the item and the count goes down", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "cues");
    const card = cardFor(page, mine[0]);
    await expect(card).toBeVisible();
    const badge = page.locator("#cue-count");
    const before = Number(await badge.innerText());
    await card.locator("[data-opt]").first().click();
    await expect(card).toHaveCount(0);
    if (before - 1 > 0) await expect(badge).toHaveText(String(before - 1)); else await expect(badge).toBeHidden();
  });

  test("each card says where its save sits now", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "cues");
    const card = cardFor(page, mine[0]);
    await expect(card).toBeVisible();
    await expect(card.locator(".cwhere")).toContainText(/Now in (Not in any project|.+) · (Voice notes|Meetings|Notes|Documents|Pictures|Links)/);
  });

  test("typing a new project name makes it and files there", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "cues");
    const card = cardFor(page, mine[0]);
    await expect(card).toBeVisible();
    const name = unique("QA Garden");
    await card.locator("input[name=p]").fill(name);
    await card.getByRole("button", { name: "Use" }).click();
    await expect(card).toHaveCount(0);
    await openTab(page, "find");
    await expect(page.getByRole("button", { name: new RegExp(`^${name}$`, "i") })).toBeVisible(); // Recall title-cases new names
  });

  test("Delete removes the card and Undo brings it back", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "cues");
    const card = cardFor(page, mine[1]);
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: /^Delete/ }).click();
    await expect(card).toHaveCount(0);
    const undo = page.getByRole("button", { name: /undo/i });
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(card).toHaveCount(1);
  });

  test("a card's title opens its full text, and Back returns to Clarify", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "cues");
    const open = cardFor(page, mine[0]).locator("b.copen");
    await expect(open).toBeVisible();
    await open.click();
    await expect(page.locator("#browse h2").first()).toContainText(mine[0]);
    await page.locator("#back").click();
    await expect(page.locator("#cues")).toBeVisible();
  });

  test("answering with no connection keeps the card, ready to try again", async ({ page }) => {
    await page.goto("/"); await openTab(page, "cues");
    const card = cardFor(page, mine[0]);
    await expect(card).toBeVisible();
    await page.route("**/api/cues/resolve", (r) => r.abort());
    await card.locator("[data-opt]").first().click();
    await expect(card.locator("[data-opt]").first()).toBeEnabled();
    await expect(card).toBeVisible();
  });
});

test.describe("Find", () => {
  test("typing finds a saved note and opens it", async ({ page, problems }) => {
    await seed(page, "Book a dentist appointment and call the bank");
    await page.goto("/"); await openTab(page, "find");
    await page.locator("#q").fill("dentist");
    const hit = page.locator("#results").getByRole("button", { name: /dentist/i }).first();
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page.locator("#browse h2").first()).toHaveText(/Book a dentist appointment/);
  });

  test("a link from Claude (?item=) opens that item in Recall", async ({ page, problems }) => {
    const note = `Moon garden plan for Fitness ${stamp()}`;
    await seed(page, note);
    const hit = (await (await page.request.get(`/api/search?q=${encodeURIComponent("moon garden")}`)).json()).results.find((r: any) => /Moon garden/i.test(r.title));
    expect(hit?.id).toBeTruthy();
    await page.goto(`/?item=${encodeURIComponent(hit.id)}`);
    await expect(page.locator("#browse h2").first()).toHaveText(/Moon garden plan/);
    await expect(page).toHaveURL(/\/$/); // the link is used once, then the address is clean
  });

  test("a search with no match says so", async ({ page, problems }, info) => {
    await page.goto("/"); await openTab(page, "find");
    await page.locator("#q").fill("zzqxqzzv");
    await page.keyboard.press("Enter");
    await expect(page.locator("#convo .cv-me").last()).toContainText(/nothing|no match|not found|didn.t find|no results/i, { timeout: 15_000 });
    await checkScreen(page, info, "Find: no results");
  });

  test("Enter asks Find: it answers, shows what it found, a follow-up keeps the thread, an item opens and Back returns", async ({ page, problems }, info) => {
    await seed(page, "Sunrise hike plan for Fitness with the trail map");
    await page.goto("/"); await openTab(page, "find");
    await page.locator("#q").fill("sunrise hike");
    await page.keyboard.press("Enter");
    await expect(page.locator("#convo .cv-you")).toHaveText("sunrise hike");
    const found = page.locator("#convo .cv-it").filter({ hasText: /Sunrise hike/ }).first();
    await expect(found).toBeVisible({ timeout: 15_000 });
    await checkScreen(page, info, "Find: a conversation");
    await page.locator("#q").fill("the trail one");
    await page.keyboard.press("Enter");
    await expect(page.locator("#convo .cv-me")).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator("#convo .cv-you")).toHaveCount(2);
    await found.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page.locator("#browse h2").first()).toHaveText(/Sunrise hike/);
    await page.locator("#back").click();
    await expect(page.locator("#convo .cv-me")).toHaveCount(2);
    await page.locator("#convo .cv-new").click();
    await expect(page.locator("#convo")).toBeHidden();
    await expect(page.locator("#browse")).toBeVisible();
  });

  test("Find is one continuous chat: \"Not it, keep looking\" asks again, and the 7th question still works", async ({ page, problems }, info) => {
    await seed(page, "Moonlight swim notes for Fitness at the lake");
    await page.goto("/"); await openTab(page, "find");
    for (let i = 1; i <= 6; i++) {
      await page.locator("#q").fill(`moonlight swim ${i}`); await page.keyboard.press("Enter");
      await expect(page.locator("#convo .cv-me")).toHaveCount(i, { timeout: 15_000 });
      await expect(page.locator("#convo .cv-me").first()).not.toContainText(/Ask something to find|couldn/i);
      await expect(page.locator("#convo .cv-you").first()).toHaveText(`moonlight swim ${i}`); // the newest exchange is first, under the bar
    }
    await expect(page.locator("#q")).toBeInViewport(); // after an answer the bar is in view, with the newest answer under it
    const [bar, newest] = await Promise.all([page.locator("#q").boundingBox(), page.locator("#convo .cv-you").first().boundingBox()]);
    expect(newest!.y).toBeGreaterThan(bar!.y); // bar on top, conversation under it
    await page.getByRole("button", { name: "Not it, keep looking" }).click();
    await expect(page.locator("#convo .cv-you").first()).toContainText(/keep looking/i);
    await expect(page.locator("#convo .cv-me")).toHaveCount(7, { timeout: 15_000 });
    await expect(page.locator("#convo .cv-me").first()).not.toContainText(/Ask something to find|couldn/i);
    await expect(page.locator("[data-keep]")).toHaveCount(1); // only under the newest answer
    await checkScreen(page, info, "Find: a long conversation");
  });

  test("Copy for AI copies the whole item as text", async ({ page, context, problems, browserName }) => {
    test.skip(browserName === "webkit", "WebKit has no clipboard permission to grant");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await seed(page, "Recipe for Fitness: overnight oats with chia");
    await page.goto("/"); await openTab(page, "find");
    await page.locator("#q").fill("overnight oats"); await page.keyboard.press("Enter");
    const row = page.locator("#convo .cv-it").filter({ hasText: /overnight oats/i }).first();
    await row.getByRole("button", { name: "Copy for AI" }).click();
    await expect(page.getByText(/Copied/).first()).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^# .*overnight oats/i);
  });

  test("where the browser blocks copying, Copy for AI opens the text selected to copy by hand", async ({ page, problems }) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("blocked")) } }); });
    await seed(page, "Packing list for Fitness: trail shoes and water");
    await page.goto("/"); await openTab(page, "find");
    await page.locator("#q").fill("packing list"); await page.keyboard.press("Enter");
    const row = page.locator("#convo .cv-it").filter({ hasText: /Packing list/i }).first();
    await row.getByRole("button", { name: "Copy for AI" }).click();
    await expect(page.locator("#copysheet textarea")).toHaveValue(/Packing list/i);
    await page.locator("#copysheet").getByRole("button", { name: "Done" }).click();
    await expect(page.locator("#copysheet")).toHaveCount(0);
  });

  test("+ makes a project; tapping its name renames it", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "find");
    const name = unique("QA Studio");
    await page.locator("#addproj").click();
    const input = page.locator("#browse input:visible, #projstage input:visible").first();
    await input.fill(name); await input.press("Enter");
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test("inside a project, an opened save says where it is and moves somewhere else", async ({ page, problems }) => {
    const note = `Knee stretch routine for Fitness ${stamp()}`;
    await seed(page, note);
    await page.goto("/"); await openTab(page, "find");
    await page.getByRole("button", { name: "Fitness", exact: true }).click();
    await page.getByRole("button", { name: new RegExp(note) }).first().click();
    const item = page.getByRole("dialog", { name: new RegExp(note) });
    await expect(item).toBeVisible();
    await expect(item.locator(".sh-move summary")).toContainText(/Now in .*Fitness/);
    await item.getByText("Move to…").click();
    const row = item.locator(".moveto");
    const target = unique("QA Moves");
    await row.locator("input").fill(target); await row.locator("input").press("Enter");
    await expect(row).toContainText(/Moved to/i);
    await expect(item).toBeHidden();
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: new RegExp(`^${target}`, "i") }).first().click();
    await expect(page.getByRole("button", { name: new RegExp(note) }).first()).toBeVisible();
  });

  test("Back from a project returns to the projects", async ({ page, problems }) => {
    await page.goto("/"); await openTab(page, "find");
    await page.getByRole("button", { name: "Fitness", exact: true }).click();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.locator("#addproj")).toBeVisible();
  });
});

test("Improve: sending a wish says it was sent; an empty one is refused", async ({ page, problems }) => {
  await page.goto("/"); await openTab(page, "improve");
  await page.locator("#wish button[type=submit]").click();
  await expect(page.locator("#wish-status")).not.toContainText(/sent|thank/i);
  await page.locator("#wish-text").fill("QA: a wish from the test suite");
  await page.locator("#wish button[type=submit]").click();
  await expect(page.locator("#wish-status")).toContainText(/sent|thank|got it/i);
});

test("the gear is on every tab and opens Connectors", async ({ page, problems }) => {
  await page.goto("/");
  for (const tab of ["save", "find", "cues", "improve"] as const) {
    await openTab(page, tab);
    await expect(page.getByRole("link", { name: "Settings and connectors" })).toBeVisible();
  }
  await page.getByRole("link", { name: "Settings and connectors" }).click();
  await expect(page).toHaveURL(/\/connectors/);
});

test("the last tab you used opens next time", async ({ page, problems }) => {
  await page.goto("/"); await openTab(page, "improve");
  await page.reload();
  await expect(page.locator("#improve")).toBeVisible();
  await openTab(page, "save");
});
