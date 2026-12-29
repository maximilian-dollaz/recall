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
  expect(out).toContain("unplaced:"); expect(out).not.toContain("project:"); expect(out).toContain("company_why: meeting");
});
