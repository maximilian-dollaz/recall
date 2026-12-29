// The company library's buckets (Max, 26 Dec 2026): the company side of Recall is laid out in seven buckets, some
// with sub-buckets, instead of whatever projects each person happened to file into.
//
//   True Nature   › Leadership and rocks · Money · Technology · Media and storytelling
//   Elemental     (Zero Proof Lounge is now Elemental)
//   Frequency
//   Experiencia   › Kilimanjaro
//   Ecoversity
//   EWOC          › NLBM (New Law Business Model) · Team Lift
//   People
//
// A save keeps its own project in the person's library; the company side only reads it into a bucket. A project maps
// to its bucket by name, alias or by a parent that does; a sub-bucket is a project of that name, or is read from what
// the save is about. `share` says whether a meeting filed there goes to the team by itself (company.ts): Ecoversity,
// EWOC and People wait for Max's answer, so they take only what someone chooses to share.

import { projectsOf, type ProjectItem } from "./projects.ts";
import type { Catalog } from "./librarian.ts";

export type Sub = { id: string; name: string; words: RegExp; claims?: boolean }; // claims: a save that names it goes there, whatever project it sits in
export type Bucket = { id: string; name: string; names: string[]; share: boolean; subs: Sub[] };

export const BUCKETS: Bucket[] = [
  { id: "true-nature", name: "True Nature", names: ["true nature", "true nature media", "tnm", "truenature"], share: true, subs: [
    { id: "leadership", name: "Leadership and rocks", words: /\b(rocks?|leadership|accountability|quarterly goals?|team sessions?|who owns|integration session|wisdom council|operating)\b/i },
    { id: "money", name: "Money", words: /\b(raise|raising|fundrais\w*|pre-?seed|investors?|budgets?|funding|revenue|cash|deposit|\$\s?\d[\d,.]*\s?[km]?)\b/i },
    { id: "technology", name: "Technology", words: /\b(recall|soul map|passport|website|crm|app|software|platform|ai agents?|tech)\b/i },
    { id: "media", name: "Media and storytelling", words: /\b(media|film|video|docuseries|story(telling)?|brand|game|podcast|creative visions|content|tv)\b/i },
  ] },
  { id: "elemental", name: "Elemental", names: ["elemental", "zero proof lounge", "zero proof", "zero proof bar", "0 proof", "refuge"], share: true, subs: [] },
  { id: "frequency", name: "Frequency", names: ["frequency", "frequency wellness lounge", "frequency lounge", "frequency wellness", "wellness lounge"], share: true, subs: [] },
  { id: "experiencia", name: "Experiencia", names: ["experiencia"], share: true, subs: [
    { id: "kilimanjaro", name: "Kilimanjaro", words: /\b(kilimanjaro|killi)\b/i, claims: true },
  ] },
  { id: "ecoversity", name: "Ecoversity", names: ["ecoversity"], share: false, subs: [] },
  { id: "ewoc", name: "EWOC", names: ["ewoc", "eyes wide open collective", "eyes wide open"], share: false, subs: [
    { id: "nlbm", name: "NLBM", words: /\b(nlbm|new law( business model)?|lifted)\b/i, claims: true },
    { id: "team-lift", name: "Team Lift", words: /\b(team lift|creator'?s campus|malawi)\b/i, claims: true },
  ] },
  { id: "people", name: "People", names: ["people"], share: false, subs: [] },
];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const byName = new Map(BUCKETS.flatMap((b) => [b.id, ...b.names].map((n) => [norm(n), b] as const)));
const subByName = new Map(BUCKETS.flatMap((b) => b.subs.map((s) => [norm(s.name), { b, s }] as const)));

/** The bucket a project belongs to: by its own name or aliases, else by a parent's. Unknown → undefined. */
export function bucketOfProject(catalog: Catalog, projectId?: string): { bucket: Bucket; sub?: Sub } | undefined {
  if (!projectId) return undefined;
  const all = new Map(projectsOf(catalog).map((p) => [p.id, p as typeof p & { parent?: string }]));
  for (let id: string | undefined = projectId, hops = 0; id && hops < 6; hops++) {
    const p = all.get(id); const names = [id, p?.name ?? "", ...(p?.aliases ?? [])].map(norm);
    for (const n of names) { const hit = subByName.get(n); if (hit) return { bucket: hit.b, sub: hit.s }; }
    for (const n of names) { const b = byName.get(n); if (b) return { bucket: b }; }
    id = p?.parent;
  }
  return undefined;
}

/** A save's place in the company library: its bucket, and the sub-bucket its project names or its words point to. */
export function placeOf(catalog: Catalog, it: Pick<ProjectItem, "project" | "title" | "summary" | "notes"> & { topics?: string[] }) {
  const text = [it.title, it.summary, (it.topics ?? []).join(" ")].filter(Boolean).join(" ");
  // A save that names Kilimanjaro, NLBM or Team Lift goes there, wherever it was filed.
  for (const b of BUCKETS) for (const s of b.subs) if (s.claims && s.words.test(text)) return { bucket: b, sub: s };
  const hit = bucketOfProject(catalog, it.project); if (!hit) return undefined;
  if (hit.sub || !hit.bucket.subs.length) return hit;
  return { bucket: hit.bucket, sub: hit.bucket.subs.find((s) => s.words.test(text)) };
}

/** Project ids whose meetings may go to the team by themselves, the names that count as naming the company, and the
 *  project ids in buckets that never share by themselves (Ecoversity, EWOC, People: they ask instead). */
export function shareable(catalog: Catalog) {
  const ids = new Set<string>(); const names = new Set<string>(); const held = new Set<string>();
  for (const p of projectsOf(catalog)) { const b = bucketOfProject(catalog, p.id)?.bucket; if (b?.share) ids.add(p.id); else if (b) held.add(p.id); }
  for (const b of BUCKETS) if (b.share) for (const n of b.names) if (n.includes(" ")) names.add(norm(n));
  return { ids, names: [...names], held };
}
