// The Company Brain rules (company.ts): what turns the switch on by itself, and the rules the team's corrections
// suggest. Pure: every call is given its rules, so nothing reads or writes anyone's library. `bun test tests/company.test.ts`
import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Rules, Flip } from "../app/company.ts";
// company.ts knows the data folder: point it at a scratch one first, so no later test file finds the real library set.
const temp = (p?: string) => !!p && (p.startsWith(tmpdir()) || p.startsWith("/var/folders/") || p.startsWith("/tmp/"));
if (!temp(Bun.env.RECALL_DATA)) Bun.env.RECALL_DATA = mkdtempSync(join(tmpdir(), "recall-company-"));
const { asks, decide, isOn, mark, read, skipped, suggest } = await import("../app/company.ts");

const R = (x: Partial<Rules> = {}): Rules => ({ meetings: true, phrases: [], skipMeetings: [], declined: [], flips: [], ...x });

test("the wording people use asks for it; talking about the idea doesn't", () => {
  for (const s of ["Save to Company Brain", "save this to the company brain please", "Send it to True Nature", "add to the company recall", "post to our team brain", "#companybrain"]) expect(asks(s, R())).toBe(true);
  for (const s of ["We should build a company brain someday", "True Nature Media quarterly plan", "notes on the brain"]) expect(asks(s, R())).toBe(false);
  expect(asks("this is for the team", R({ phrases: ["for the team"] }))).toBe(true);
});

test("said, then text, then meeting; private never", () => {
  expect(decide({ notes: "save to company brain", body: "", meeting: false, title: "x", private: false }, R())).toBe("said");
  expect(decide({ notes: "", body: "Plan\n\nSave to Company Brain\n", meeting: false, title: "Doc", private: false }, R())).toBe("text");
  expect(decide({ notes: "Meeting from Otter: Kickoff", body: "", meeting: true, title: "Kickoff", private: false }, R())).toBe("meeting");
  expect(decide({ notes: "save to company brain", body: "", meeting: true, title: "x", private: true }, R())).toBe(null);
  expect(decide({ notes: "", body: "", meeting: true, title: "Therapy 1:1", private: false }, R({ skipMeetings: ["therapy"] }))).toBe(null);
  expect(decide({ notes: "", body: "", meeting: true, title: "Kickoff", private: false }, R({ meetings: false }))).toBe(null);
  expect(decide({ notes: "a photo", body: "", meeting: false, title: "x", private: false }, R())).toBe(null);
});

test("an item's own switch wins; unset, a meeting is on and anything else off", () => {
  expect(isOn({ title: "a", company: false, tags: ["meeting"] }, R())).toBe(false);
  expect(isOn({ title: "a", company: true }, R())).toBe(true);
  expect(isOn({ title: "Standup", notes: "Meeting from Granola: Standup (2026-12-01)." }, R())).toBe(true);
  expect(isOn({ title: "Standup", tags: ["meeting"] }, R({ skipMeetings: ["standup"] }))).toBe(false);
  expect(isOn({ title: "A photo", tags: [] }, R())).toBe(false);
  expect(skipped("Weekly 1:1 with the designer", R({ skipMeetings: ["1:1"] }))).toBe(true);
});

test("the switch is written on the page and read back, replacing what was there", () => {
  const page = `---\ntitle: "x"\ncompany: true\ncompany_why: meeting\ntags: []\n---\n\n> hi\n`;
  const off = mark(page, false, "hand");
  expect(read(off)).toEqual({ company: false, why: "hand" });
  expect(off.match(/^company:/gm)!.length).toBe(1);
  expect(off.endsWith("> hi\n")).toBe(true);
  expect(read(`---\ntitle: "x"\n---\n`)).toEqual({});
});

const flip = (i: number, x: Partial<Flip>): Flip => ({ at: new Date().toISOString(), person: "max", item: `projects/m${i}`, on: false, was: "default", title: "", meeting: true, notes: "", ...x });

test("three meetings taken out with a shared title word suggest keeping those out; No is never asked again", () => {
  const flips = [flip(1, { title: "Designer 1:1" }), flip(2, { title: "Coach 1:1" }), flip(3, { title: "Editor 1:1 catch-up" })];
  const s = suggest(R({ flips }));
  expect(s[0]).toMatchObject({ key: "skip:1:1", kind: "skip-meetings", n: 3 });
  expect(suggest(R({ flips: flips.slice(0, 2) }))).toEqual([]);
  expect(suggest(R({ flips, declined: ["skip:1:1"] })).some((x) => x.key === "skip:1:1")).toBe(false);
  // Put back in afterwards: the latest flip of each item is what counts.
  expect(suggest(R({ flips: [...flips, flip(3, { on: true, title: "Editor 1:1 catch-up" })] })).some((x) => x.key === "skip:1:1")).toBe(false);
});

test("three saves put in by hand that say the same words suggest a phrase", () => {
  const n = (i: number, notes: string) => flip(i, { on: true, meeting: false, notes, title: `t${i}` });
  const s = suggest(R({ flips: [n(1, "mood shots for the lounge launch"), n(2, "more for the lounge launch"), n(3, "lounge launch colours")] }));
  expect(s.find((x) => x.kind === "phrase")?.word).toBe("lounge launch");
});
