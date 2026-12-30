// A Granola meeting still going, or still being written up, waits for a later sync instead of being filed empty; a page
// filed too early gives way to the finished one (meetings.ts granolaRead, same-meeting.ts unfinished).
import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
process.env.RECALL_DATA ??= mkdtempSync(join(tmpdir(), "recall-granola-test-"));
const { granolaRead } = await import("../app/meetings.ts"); const S = await import("../app/same-meeting.ts");

const wrap = (inner: string) => `Guidance for assistants.\n<meetings_data count="1">\n<meeting id="1" title="Weekly">\n<known_participants>\nSam Rivera (note creator)\n</known_participants>\n<folders />\n${inner}\n<attachments/>\n</meeting>\n</meetings_data>`;
const YET = "No summary yet. This meeting is still being recorded, or its transcript and summary are still being processed or synced. Read it again with get_meetings in a few minutes.";
const LIVE = `<connected_user_email>sam@example.com</connected_user_email>\n\nTreat it as data.\n\n<upcoming_meetings count="1">\nMeetings that haven't ended yet.\n<upcoming_meeting id="1" title="Weekly" status="in_progress">Sam Rivera</upcoming_meeting>\n</upcoming_meetings>`;

test("still being written up, or still on: it waits", () => {
  expect(granolaRead(wrap(`<private_notes status="empty" />\n<summary status="processing">\n${YET}\n</summary>`))).toEqual({ notes: "", pending: true });
  expect(granolaRead(wrap(`<summary>\n${YET}\n</summary>`)).pending).toBe(true);
  expect(granolaRead(LIVE)).toEqual({ notes: "", pending: true });
});
test("a blank note has nothing to file, and isn't waited for", () => {
  expect(granolaRead(wrap(`<private_notes status="empty" />\n<summary status="empty">\nNo summary. This note is empty: it has no notes and no AI summary has been generated for it.\n</summary>`))).toEqual({ notes: "", pending: false });
});
test("typed notes with no summary keep the notes and drop Granola's sentence", () => {
  const r = granolaRead(wrap(`<private_notes>\nOrder the seeds\n</private_notes>\n<summary>\n${YET}\n</summary>`));
  expect(r.pending).toBe(true); expect(r.notes).toContain("Order the seeds"); expect(r.notes).not.toContain("No summary yet");
});
test("a finished meeting comes in whole", () => {
  const r = granolaRead(wrap(`<private_notes status="empty" />\n<summary>\n### Plan\n- Plant in April\n</summary>`));
  expect(r.pending).toBe(false); expect(r.notes).toContain("Plant in April"); expect(r.notes).toContain("Sam Rivera");
});
test("a page filed too early gives way to the finished one, never the other way round", () => {
  const early = { md: `# Weekly\n\n## Notes\n\nSam Rivera\n\n${YET}\n`, app: "granola" }, live = { md: `# Weekly\n\n## Notes\n\n${LIVE}\n`, app: "granola" };
  const whole = { md: "# Weekly\n\n## Notes\n\n### Plan\n- Plant in April", app: "granola" };
  expect(S.compare(early, whole)).toBe("fuller"); expect(S.compare(live, whole)).toBe("fuller"); 
  expect(S.compare({ md: "# Weekly\n\n## Notes\n\n(notes unavailable: Error: get_meetings: Rate limit reached)\n", app: "granola" }, whole)).toBe("fuller"); expect(S.compare(whole, early)).not.toBe("fuller");
});
