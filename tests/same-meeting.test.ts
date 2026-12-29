// One call, one page: a fuller recording takes a thin one's place, a repeat makes nothing, and what a person chose by
// hand stays (same-meeting.ts).
import { test, expect } from "bun:test";
const S = await import("../app/same-meeting.ts");
const talk = (n: number, who: (i: number) => string, from = 0) => Array.from({ length: n }, (_, i) => `[00:00:${String(i % 60).padStart(2, "0")}] ${who(i)}: Line number ${i + from} about the garden and the spring planting plan.`).join("\n");
const page = (t: string) => `# Weekly\n\n## Notes\n\nA summary.\n\n## Transcript\n\n${t}\n`;
const names = (i: number) => (i % 2 ? "Sam Rivera" : "Jo Park"), others = (i: number) => (i % 4 ? "Others" : "Jo Park");

test("Granola's first minutes give way to Roam's whole call; the other way round nothing is made", () => {
  const thin = { md: page(talk(6, others)), app: "granola" }, whole = { md: page(talk(60, names)), app: "roam" };
  expect(S.compare(thin, whole)).toBe("fuller");
  expect(S.compare(whole, thin)).toBe("skip");
});
test("The same length, but with a name on every line, is fuller; notes alone never replace a transcript", () => {
  const a = { md: page(talk(40, others)), app: "granola" }, b = { md: page(talk(40, names)), app: "roam" };
  expect(S.compare(a, b)).toBe("fuller"); expect(S.compare(b, a)).toBe("skip");
  expect(S.compare(a, { md: "# Weekly\n\n## Notes\n\nOnly a summary.", app: "roam" })).toBe("skip");
  expect(S.compare({ md: "# Weekly\n\n## Notes\n\nOnly a summary.", app: "granola" }, b)).toBe("fuller");
});
test("A teammate's copy of the same Roam recording is a repeat; two Roam sessions with one title are both kept", () => {
  const one = { md: page(talk(30, names)), app: "roam" };
  expect(S.compare(one, one)).toBe("skip");
  expect(S.compare(one, { md: page(talk(30, names, 500)), app: "roam" })).toBe("different");
});
test("Only what a notetaker sends by itself is compared; a pasted transcript is always kept", () => {
  expect(S.automatic("meeting:roam")).toBe(true); expect(S.automatic("meeting:pasted")).toBe(false); expect(S.automatic("drive:1")).toBe(false);
  expect(S.appOf("Meeting from Granola (pasted): Weekly (2026-12-21).")).toBe("granola"); expect(S.appOf("Meeting from Roam: Weekly: two (2026-12-21).")).toBe("roam");
});
test("Choices made by hand stay: project, taken-out, the company switch, the day it was saved", () => {
  const fresh = "---\ntitle: \"New\"\nproject: b\ncompany: true\ncompany_why: meeting\nsaved: 2026-12-29\n---\n\nbody";
  const kept = S.keepChoices("---\ntitle: Old\nproject: a\nplaced: 2026-12-22T00:00:00Z\ncompany: false\ncompany_why: hand\nsaved: 2026-12-21\n---\nx", fresh);
  for (const l of ["project: a", "placed: 2026-12-22T00:00:00Z", "company: false", "company_why: hand", "saved: 2026-12-21", 'title: "New"']) expect(kept).toContain(l);
  expect(kept).not.toContain("project: b"); expect(kept).not.toContain("company: true"); expect(kept).toEndWith("body");
  const out = S.keepChoices("---\nunplaced: 2026-12-22T00:00:00Z\ncompany: true\ncompany_why: meeting\n---\nx", fresh);
  expect(S.keepChoices("---\nstate: done\nthought: realization\nsaved: 2026-12-21\n---\nx", fresh)).toMatch(/state: done\nthought: realization/);
  expect(out).toContain("unplaced:"); expect(out).not.toContain("project:"); expect(out).toContain("company_why: meeting");
});

// Two people talking for real: every line its own words, so no phrase is shared by accident.
const said = (words: string, n: number, who: (i: number) => string, step: number) => { const w = words.split(" "); return Array.from({ length: n }, (_, i) => `[00:00:${String(i % 60).padStart(2, "0")}] ${who(i)}: ${Array.from({ length: 10 }, (_, k) => w[(i * step + k * (i % 5 + 1)) % w.length]).join(" ")}`).join("\n"); };
const garden = "seed soil bed water light frost garlic fence tool shed path gate rain", music = "ticket stage crowd guitar drum singer poster van hotel booking lamp cable mixer";
test("Two different calls under one title on one day, one in each app, are both kept, whichever is longer", () => {
  const g = (n: number) => ({ md: page(said(garden, n, others, 3)), app: "granola" }), r = (n: number) => ({ md: page(said(music, n, names, 5)), app: "roam" });
  expect(S.compare(g(20), r(60))).toBe("different"); expect(S.compare(g(60), r(20))).toBe("different");
  // The same call, heard a little differently by the two apps (every sixth word), is still one.
  const heard = said(garden, 40, names, 3).split("\n").map((l) => l.split(" ").map((w, i) => (i > 3 && i % 6 === 0 ? "um" : w)).join(" ")).join("\n");
  expect(S.compare({ md: page(said(garden, 20, others, 3)), app: "granola" }, { md: page(heard), app: "roam" })).toBe("fuller");
});
test("The same notes from the same app are a repeat, even with no transcript", () => {
  const a = { md: "# Weekly\n\n## Notes\n\nWe planned the spring beds and the fence.", app: "roam" };
  expect(S.compare(a, a)).toBe("skip"); expect(S.compare(a, { md: "# Weekly\n\n## Notes\n\nWe booked the van and the hotel.", app: "roam" })).toBe("different");
});
test("What a person typed on the page is found, apart from the notetaker's own line", () => {
  const p = (n: string) => `---\ntitle: x\n---\n\n> s\n\n## Why I saved this\n\n${n}\n\n## Attached\n\n- a.md\n\n## Content\n\nbody`;
  expect(S.ownWords(p("Meeting from Granola: Weekly (2026-12-21)."))).toBe("");
  expect(S.ownWords(p("Meeting from Granola: Weekly (2026-12-21).\n\nAsk Jo about the fence."))).toBe("Ask Jo about the fence.");
});

test("A first sync's old calls start nothing; new ones, pasted ones and undated ones still do", () => {
  const now = Date.parse("2026-12-29T18:00:00Z"), roam = (d: string) => `Meeting from Roam: Weekly (${d}).`;
  expect(S.pastCall("meeting:roam", roam("2026-11-03"), now)).toBe(true);
  expect(S.pastCall("meeting:roam", roam("2026-12-28"), now)).toBe(false);
  expect(S.pastCall("meeting:roam", "Meeting from Roam: Weekly.", now)).toBe(false);
  expect(S.pastCall("meeting", roam("2026-11-03"), now)).toBe(false);
});
