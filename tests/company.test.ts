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
const { asks, decide, isOn, mark, read, skipped, suggest, meetingIn, aboutCompany, substantive, judge, itemIn, withTeammates, meetingVerdict, companyStrength } = await import("../app/company.ts");

const R = (x: Partial<Rules> = {}): Rules => ({ meetings: true, phrases: [], skipMeetings: [], declined: [], flips: [], ...x });

test("the wording people use asks for it; talking about the idea doesn't", () => {
  for (const s of ["Save to Company Brain", "save this to the company brain please", "Send it to True Nature", "add to the company recall", "post to our team brain", "#companybrain"]) expect(asks(s, R())).toBe(true);
  for (const s of ["We should build a company brain someday", "True Nature Media quarterly plan", "notes on the brain"]) expect(asks(s, R())).toBe(false);
  expect(asks("this is for the team", R({ phrases: ["for the team"] }))).toBe(true);
});

const C = { projects: new Set(["true-nature-media", "frequency"]), names: ["true nature media", "frequency wellness lounge", "frequency"] };
const talk = "We went through the launch order, the website copy, the reel schedule and who owns each piece. ".repeat(3);

test("said, then text, then a True Nature meeting; private never; other meetings are kept out", () => {
  expect(decide({ notes: "save to company brain", body: "", meeting: false, title: "x", private: false }, R(), C)).toBe("said");
  expect(decide({ notes: "", body: "Plan\n\nSave to Company Brain\n", meeting: false, title: "Doc", private: false }, R(), C)).toBe("text");
  expect(decide({ notes: "Meeting from Otter: Kickoff", body: talk, meeting: true, title: "Kickoff", private: false, project: "true-nature-media" }, R(), C)).toBe("meeting");
  expect(decide({ notes: "Meeting from Otter: Dentist", body: talk, meeting: true, title: "Dentist", private: false, project: "health" }, R(), C)).toBe("kept-out");
  expect(decide({ notes: "save to company brain", body: "", meeting: true, title: "x", private: true }, R(), C)).toBe(null);
  expect(decide({ notes: "", body: talk, meeting: true, title: "Therapy 1:1", private: false, project: "true-nature-media" }, R({ skipMeetings: ["therapy"] }), C)).toBe("kept-out");
  expect(decide({ notes: "a photo", body: "", meeting: false, title: "x", private: false }, R(), C)).toBe(null);
});

test("a company meeting: filed in a company project or naming True Nature or one of its projects; and real", () => {
  expect(aboutCompany({ project: "true-nature-media", text: "" }, C)).toBe(true);
  expect(aboutCompany({ text: "Guest x TrueNature intro" }, C)).toBe(true);
  expect(aboutCompany({ text: "Notes: the True Nature launch" }, C)).toBe(true);
  expect(aboutCompany({ text: "Walkthrough of the Frequency Wellness Lounge build" }, C)).toBe(true);
  expect(aboutCompany({ text: "The frequency of our check-ins" }, C)).toBe(false); // one-word names are everyday words
  expect(substantive("---\ntitle: \"True Nature sync\"\ntags: [\"true-nature\", \"meeting\", \"" + "x".repeat(300) + "\"]\n---\n\n> A long summary line that the librarian wrote about an empty record.\n\n## Why I saved this\n\nMeeting from Granola: Sync (2026-12-01).\n\n## Notes\n\n(no notes)\n")).toBe(false);
  expect(aboutCompany({ text: "# Chat\nWith: Pat, Lee\nEye drops and the drive home" }, C)).toBe(false); // teammates alone aren't enough
  expect(substantive("# Meeting\nDate: 2026-12-01\nFrom Granola\n\n## Notes\n\n(no notes)")).toBe(false);
  expect(substantive(talk)).toBe(true);
  expect(meetingIn({ title: "Sync", text: talk, project: "true-nature-media" }, R(), undefined)).toBe(false); // no facts, nothing by itself
  expect(meetingIn({ title: "Sync", text: talk, project: "true-nature-media" }, R(), C)).toBe(true);
  expect(meetingIn({ title: "Chat", text: talk, project: "true-nature-media", shelf: "personal" }, R(), C)).toBe(false); // read as personal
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

test("an item's own switch wins; unset, a meeting is judged by the rules and anything else is off", () => {
  expect(isOn({ title: "a", company: false, tags: ["meeting"] }, R(), () => true)).toBe(false);
  expect(isOn({ title: "a", company: true }, R())).toBe(true);
  expect(isOn({ title: "Sync", notes: "Meeting from Granola: Sync (2026-12-01)." }, R(), () => true)).toBe(true);
  expect(isOn({ title: "Sync", notes: "Meeting from Granola: Sync (2026-12-01)." }, R(), () => false)).toBe(false);
  expect(isOn({ title: "Sync", tags: ["meeting"] }, R())).toBe(false);                                   // nobody judged it
  expect(judge({ person: "pat", kind: "document", title: "Standup", tags: ["meeting"], text: talk, project: "true-nature-media" }, R({ skipMeetings: ["standup"] }), C)).toBe(false);
  expect(judge({ person: "pat", kind: "image", title: "A photo", tags: [], text: "True Nature", project: "true-nature-media" }, R(), C)).toBe(false);
  expect(skipped("Weekly 1:1 with the designer", R({ skipMeetings: ["1:1"] }))).toBe(true);
});

test("for someone whose every True Nature save goes in: notes, voice notes and documents about it go, photos never", () => {
  const r = R({ everything: ["max"] });
  expect(decide({ notes: "Idea for the True Nature retreat", body: "", meeting: false, title: "Retreat idea", private: false, person: "max", kind: "note" }, r, C)).toBe("about");
  expect(decide({ notes: "", body: "", meeting: false, title: "Lounge shot", private: false, person: "max", kind: "image", project: "true-nature-media" }, r, C)).toBe(null);
  expect(decide({ notes: "Idea for the True Nature retreat", body: "", meeting: false, title: "Retreat idea", private: false, person: "pat", kind: "note" }, r, C)).toBe(null); // not on the list
  expect(decide({ notes: "Groceries", body: "", meeting: false, title: "List", private: false, person: "max", kind: "note" }, r, C)).toBe(null);
  expect(itemIn({ kind: "audio", text: "voice note", project: "true-nature-media" }, C)).toBe(true);
  expect(itemIn({ kind: "document", text: "True Nature deck", shelf: "personal" }, C)).toBe(false);
  expect(judge({ person: "max", kind: "note", title: "x", text: "True Nature plan" }, r, C)).toBe(true);
  expect(judge({ person: "max", kind: "video", title: "x", text: "True Nature plan" }, r, C)).toBe(false);
});

test("sure ones go in, unsure ones ask in Clarify, the rest stay private", () => {
  const T = { ...C, teammates: [["Pat", "Patrick"], ["Lee"], ["Sam"]] };
  expect(withTeammates(["Pat Lee", "Sam Doe", "A Client"], T, "Pat")).toEqual(["Sam Doe"]);
  expect(withTeammates(["Patrick Lee", "A Client"], T, "Pat")).toEqual([]);           // the saver's other name
  expect(withTeammates(["sam@client.example", "A Client"], T, "Pat")).toEqual([]);    // an email is not a name
  const v = (x: any) => meetingVerdict({ title: "Sync", text: talk, saver: "Pat", ...x }, R(), T);
  expect(v({ project: "true-nature-media" })).toBe("in");                                           // a company project
  expect(v({ text: talk + " True Nature plan. More on True Nature." })).toBe("in");                   // named twice
  expect(v({ title: "True Nature weekly" })).toBe("in");                                            // in the title
  expect(v({ attendees: ["Pat Lee", "Sam Doe"], text: talk + " the True Nature deck" })).toBe("in"); // a teammate and named
  expect(v({ attendees: ["Pat Lee", "Sam Doe"] })).toBe("ask");                                      // a teammate, never named
  expect(v({ text: talk + " oh and True Nature" })).toBe("ask");                                     // named once in passing
  expect(v({ project: "upside" })).toBe("out");                                                      // neither, and filed in another business
  expect(v({})).toBe("ask");                                                                         // neither, and placed nowhere: a doubt
  expect(v({ attendees: ["Pat Lee", "Sam Doe"], shelf: "personal" })).toBe("out");                 // read as personal
  expect(v({ attendees: ["Pat Lee", "Sam Doe"], text: "short" })).toBe("out");                     // not a real meeting
  expect(decide({ notes: "", body: talk, meeting: true, title: "Coffee", private: false, attendees: ["Pat Lee", "Sam Doe"], saver: "Pat" }, R(), T)).toBe("ask");
  expect(companyStrength({ text: "x TrueNature y" }, C)).toBe(1);
});

test("a name mentioned once counts once, even when the company's names repeat or overlap", () => {
  const c = { projects: new Set<string>(), names: ["true nature", "frequency wellness lounge", "wellness lounge"] };
  expect(companyStrength({ text: "Someone said True Nature could host a picnic." }, c)).toBe(1);
  expect(companyStrength({ text: "We toured the Frequency Wellness Lounge." }, c)).toBe(1);
  expect(companyStrength({ text: "True Nature and the Frequency Wellness Lounge." }, c)).toBe(2);
});

test("a meeting filed in Ecoversity, EWOC or People never shares by itself: it asks when it names True Nature", () => {
  const H = { projects: new Set(["true-nature-media"]), names: ["true nature"], teammates: [["Pat"], ["Sam"]], held: new Set(["ewoc"]) };
  const v = (x: any) => meetingVerdict({ title: "Roadmap", text: talk, saver: "Pat", project: "ewoc", ...x }, R(), H);
  expect(v({ text: talk + " True Nature plan. More on True Nature." })).toBe("ask");  // named twice: asks, not in
  expect(v({ title: "True Nature roadmap" })).toBe("ask");                           // even in the title
  expect(v({ attendees: ["Pat Lee", "Sam Doe"] })).toBe("ask");                       // a teammate was in it
  expect(v({})).toBe("out");                                                          // neither: stays theirs
  expect(v({ project: "true-nature-media", text: talk + " True Nature." })).toBe("in"); // a company project still goes in
  expect(itemIn({ kind: "note", text: "True Nature plan", project: "ewoc" }, H)).toBe(false);
});
