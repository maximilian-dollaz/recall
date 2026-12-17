// Meeting labels (meeting-labels.ts): the model's answer is cleaned, and labels land on the page once, readable.
import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const temp = (p?: string) => !!p && (p.startsWith(tmpdir()) || p.startsWith("/var/folders/") || p.startsWith("/tmp/"));
if (!temp(Bun.env.RECALL_DATA)) Bun.env.RECALL_DATA = mkdtempSync(join(tmpdir(), "recall-labels-"));
const L = await import("../app/meeting-labels.ts");

test("the model's answer is cleaned: lists trimmed and capped, actions need a task, bad JSON gives nothing", () => {
  const l = L.parse('Sure! {"attendees": ["Pat Lee", "Pat Lee", " - Sam "], "topics": ["Launch Order", "a", "b", "c", "d", "e"], "decisions": ["Website first"], "actions": [{"who": "Sam", "what": "Cut the reel", "when": "Jan 9"}, {"who": "Pat"}]}');
  expect(l).toEqual({ attendees: ["Pat Lee", "Sam"], topics: ["launch order", "a", "b", "c", "d"], decisions: ["Website first"], actions: [{ who: "Sam", what: "Cut the reel", when: "Jan 9" }] });
  expect(L.parse("no json here")).toBe(null);
});

const page = `---\ntitle: "Weekly sync"\ntags: ["meeting"]\n---\n\n> The team set the launch order.\n\n## Why I saved this\n\nMeeting from Fathom: Weekly sync (2026-12-12).\n\n## Content\n\nWith: Pat Lee, Sam Doe\n\nPat: website first.\n`;
const labels = { attendees: ["Pat Lee", "Sam Doe"], topics: ["launch order"], decisions: ["Website first"], actions: [{ who: "Sam", what: "Cut the reel", when: "Jan 9" }] };

test("labels go in the frontmatter and as a short block under the summary; the rest of the page is untouched", () => {
  const md = L.withLabels(page, labels);
  expect(md).toContain('attendees: ["Pat Lee", "Sam Doe"]'); expect(md).toContain('topics: ["launch order"]');
  expect(md.indexOf("## Who was there")).toBeGreaterThan(md.indexOf("> The team set"));
  expect(md.indexOf("## Who was there")).toBeLessThan(md.indexOf("## Why I saved this"));
  expect(md).toContain("- **Sam:** Cut the reel (Jan 9)");
  expect(md).toContain("Meeting from Fathom: Weekly sync (2026-12-12).");
  expect(L.labelled(md)).toBe(true); expect(L.labelled(page)).toBe(false);
  expect(L.named(page)).toEqual(["Pat Lee", "Sam Doe"]);
});

test("labelling twice replaces the labels, never stacks them", () => {
  const twice = L.withLabels(L.withLabels(page, labels), { ...labels, topics: ["fundraising"], decisions: [] });
  expect(twice.match(/## Who was there/g)!.length).toBe(1);
  expect(twice.match(/^topics:/gm)!.length).toBe(1); expect(twice).toContain('topics: ["fundraising"]');
  expect(twice).not.toContain("## Decisions");
});
