// After a meeting (followup.ts): who on the team was in it, and whose action items are whose.
import { test, expect } from "bun:test";
const F = await import("../app/followup.ts");
const team = [{ pid: "pat", names: ["Pat Lee", "Patrick"] }, { pid: "sam", names: ["Sam Rivers"] }, { pid: "lee", names: ["Lee Park"] }, { pid: "lee2", names: ["Lee Chen"] }];

test("each person gets only their own action items; unclear owners get nobody's", () => {
  const p = F.plan({ attendees: ["Pat", "Sam Rivers", "Dana from Northwind"], actions: [
    { who: "Sam", what: "Send the deck", when: "Friday" }, { who: "me", what: "Book the venue" },
    { who: "Lee", what: "Two people are called Lee" }, { who: "", what: "Nobody named" }, { who: "Dana", what: "Not on the team" } ] }, "pat", team);
  expect(p.people.sort()).toEqual(["pat", "sam"]);
  expect(p.items.get("sam")!.map((a) => a.what)).toEqual(["Send the deck"]);
  expect(p.items.get("pat")!.map((a) => a.what)).toEqual(["Book the venue"]);
  expect(p.items.has("lee")).toBe(false); expect(p.items.has("lee2")).toBe(false);
});

test("a teammate's copy is private in their library, says who recorded it, and lists their tasks first", () => {
  const md = "---\ntitle: Launch\ncompany: true\ncompany_why: meeting\nsaved_by: Pat\n---\n\n## Next step\n\nShip it\n";
  const c = F.copyFor(md, "Pat Lee", [{ who: "Sam", what: "Send the deck", when: "Friday" }]);
  expect(c).toContain("company: false\ncompany_why: copy"); expect(c).not.toContain("company: true");
  expect(c).toContain("Recorded by Pat Lee"); expect(c.indexOf("Send the deck (Friday)")).toBeLessThan(c.indexOf("## Next step"));
});

test("the Grok ping carries the person's own items and how to read the meeting", () => {
  const e = F.event({ id: "m1", title: "Launch", recordedBy: "Pat", mine: [{ who: "Sam", what: "Send the deck" }], nextStep: "Ship it" });
  expect(e).toMatchObject({ event: "new_meeting", id: "m1", your_action_items: [{ what: "Send the deck" }], read_with: "read_item", recorded_by: "Pat" });
});
