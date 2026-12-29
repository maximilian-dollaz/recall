// The company library's buckets (buckets.ts): projects map by name, alias or parent; sub-buckets by name or words.
import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const temp = (p?: string) => !!p && (p.startsWith(tmpdir()) || p.startsWith("/var/folders/") || p.startsWith("/tmp/"));
if (!temp(Bun.env.RECALL_DATA)) Bun.env.RECALL_DATA = mkdtempSync(join(tmpdir(), "recall-buckets-"));
const B = await import("../app/buckets.ts");
const cat: any = { projects: [
  { id: "true-nature", name: "True Nature", area: true }, { id: "true-nature-media", name: "True Nature Media", parent: "true-nature" },
  { id: "zero-proof-lounge", name: "Zero Proof Lounge", aliases: ["Zero Proof"], parent: "true-nature" },
  { id: "frequency-wellness-lounge", name: "Frequency Wellness Lounge", parent: "true-nature" },
  { id: "eyes-wide-open-collective", name: "Eyes Wide Open Collective", area: true }, { id: "fitness", name: "Fitness", area: true },
] };
const place = (project: string | undefined, title: string) => { const p = B.placeOf(cat, { project, title, summary: "", notes: "" }); return p ? `${p.bucket.name}${p.sub ? " › " + p.sub.name : ""}` : "none"; };

test("projects land in Max's buckets: renamed ones by name, others by their parent", () => {
  expect(place("true-nature-media", "Brief")).toBe("True Nature");
  expect(place("zero-proof-lounge", "Bar plan")).toBe("Elemental");             // Zero Proof Lounge is now Elemental
  expect(place("frequency-wellness-lounge", "Pricing")).toBe("Frequency");       // its own name wins over its parent
  expect(place("eyes-wide-open-collective", "Notes")).toBe("EWOC");
  expect(place("fitness", "Run")).toBe("none");                                   // not a company bucket
});

test("sub-buckets come from the words; Kilimanjaro, NLBM and Team Lift claim a save wherever it was filed", () => {
  expect(place("true-nature-media", "Pre-seed raise: investors and budget")).toBe("True Nature › Money");
  expect(place("true-nature-media", "Docuseries and brand story")).toBe("True Nature › Media and storytelling");
  expect(place("true-nature-media", "Kilimanjaro trip plan")).toBe("Experiencia › Kilimanjaro");
  expect(place(undefined, "LIFTed with New Law proposal")).toBe("EWOC › NLBM");
  expect(place("eyes-wide-open-collective", "Creator's Campus pilot")).toBe("EWOC › Team Lift");
});

test("only True Nature, Elemental, Frequency and Experiencia share meetings by themselves", () => {
  const s = B.shareable(cat);
  expect([...s.ids].sort()).toEqual(["frequency-wellness-lounge", "true-nature", "true-nature-media", "zero-proof-lounge"]);
  expect(s.ids.has("eyes-wide-open-collective")).toBe(false);
  expect(s.held.has("eyes-wide-open-collective")).toBe(true); // EWOC asks instead
});
