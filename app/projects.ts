// Projects: the businesses, spaces and initiatives a person's items are FOR.
// Nobody creates them by hand. The first time a sentence names one ("this is for Elemental"),
// the librarian creates it; every later mention attaches to it. Find can then open a project
// and show every asset for it: photos, voice notes, notes, links, documents.

import { join } from "node:path";
import { quickTopics } from "./topics.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { updateCatalog, type Catalog } from "./librarian.ts";
import * as store from "./store.ts";

export type Project = { id: string; name: string; aliases?: string[]; team?: boolean; area?: boolean; parent?: string };
export type ProjectItem = { id: string; title: string; kind: string; thumb?: string; summary: string; saved: string; project?: string; url?: string; files: string[]; notes?: string; key?: string; by?: string; tags: string[]; batch?: string; placed?: string; saved_at?: string; company?: boolean; companyWhy?: string; attendees?: string[]; topics?: string[]; nextStep?: string; personal?: boolean ; thought?: string; of?: string; inherited?: boolean; unplaced?: boolean };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "project";
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\b(the|a|an|our|my)\b/g, " ").replace(/\s+/g, " ").trim();

export function projectsOf(catalog: Catalog): Project[] { return ((catalog as any).projects ?? []) as Project[]; }

// Words that name a kind of place or thing, not a project: "the lounge" alone is no project.
const GENERIC = new Set(["lounge", "bar", "space", "project", "projects", "media", "room", "studio", "shop", "board", "wall", "design", "inspiration", "mood"]);
export const generic = (n: string) => norm(n.replace(/[-_]+/g, " ")).split(" ").every((w) => !w || GENERIC.has(w));

/** Find the known project a name refers to: "the Elemental lounge" → Elemental. Never on a generic word alone. */
export function matchProject(catalog: Catalog, name: string): Project | undefined {
  const n = norm(name.replace(/[-_]+/g, " ")); if (n.length < 3 || generic(n)) return undefined;
  for (const p of projectsOf(catalog)) {
    for (const cand of [p.name, ...(p.aliases ?? [])]) {
      const c = norm(cand.replace(/[-_]+/g, " ")); if (!c) continue;
      if (c === n || c.replace(/ /g, "") === n.replace(/ /g, "")) return p;
      if (c.length >= 4 && (n.includes(c) || (c.includes(n) && n.length >= 4))) return p;
    }
  }
  return undefined;
}

/** Every known project named anywhere in what someone said, first-mentioned first. Forgiving of how dictation
 *  writes it ("zero-proof", "zeroproof", "Zero Proof's"), never on a generic word ("the lounge"). */
export function namedIn(catalog: Catalog, said: string): Project[] {
  const t = ` ${norm(said.replace(/[-_]+/g, " ").replace(/['’]s\b/g, ""))} `;
  const hits: { p: Project; at: number; len: number }[] = [];
  for (const p of projectsOf(catalog)) {
    const keys = new Set<string>();
    for (const cand of [p.name, ...(p.aliases ?? [])]) {
      const c = norm(cand.replace(/[-_]+/g, " ")); if (c.length < 4 || generic(c)) continue;
      keys.add(c); if (c.includes(" ")) keys.add(c.replace(/ /g, ""));
      // "zero proof lounge" → "zero proof". A one-word core counts only if it's distinctive: "back wall" must not
      // turn every sentence with "back" into that project.
      const core = c.split(" ").filter((w) => !GENERIC.has(w)).join(" ");
      if (core !== c && (core.includes(" ") ? core.length >= 4 : core.length >= 7)) keys.add(core);
    }
    let at = -1, len = 0;
    for (const k of keys) { const i = t.indexOf(` ${k} `); if (i >= 0 && (at < 0 || i < at || (i === at && k.length > len))) { at = i; len = k.length; } }
    if (at >= 0) hits.push({ p, at, len });
  }
  // Named at the same place, the longer name wins: "elemental lounge" is Elemental Lounge, not Elemental.
  return hits.sort((a, b) => a.at - b.at || b.len - a.len).map((h) => h.p);
}

/** The project for a name the librarian returned, creating it when it is new. */
export async function resolveProject(catalog: Catalog, name: string | undefined): Promise<Project | undefined> {
  if (!name) return undefined;
  const clean = name.replace(/^(the|for|at)\s+/i, "").trim().slice(0, 60); if (clean.length < 2) return undefined;
  const found = matchProject(catalog, clean) ?? projectsOf(catalog).find((x) => x.id === slugify(clean)); if (found) return found;
  // Made inside the catalog lock on a fresh read: a project made meanwhile (another save, another person) is kept,
  // and if it's this same one, it's reused instead of made twice.
  const p = await updateCatalog((fresh) => {
    const again = matchProject(fresh, clean) ?? projectsOf(fresh).find((x) => x.id === slugify(clean));
    if (again) return again;
    const made: Project = { id: slugify(clean), name: /[A-Z]/.test(clean) ? clean : clean.replace(/\b\w/g, (c) => c.toUpperCase()), aliases: [] }; // a name typed with capitals keeps them
    (fresh as any).projects = [...projectsOf(fresh), made];
    return made;
  });
  // Keep the caller's copy in step, so the rest of this save sees the project.
  if (!projectsOf(catalog).some((x) => x.id === p.id)) (catalog as any).projects = [...projectsOf(catalog), p];
  return p;
}

// ── Pages on disk ────────────────────────────────────────────────────────────
// Each person's library is a folder of markdown pages (GBrain keeps them in sync). Reading the
// folder is far cheaper than asking the database page by page, and it is what the projects view needs.
const SKIP = new Set(["files", "vault", "inbox", "inbox-failed", ".thumbs", ".trash", "node_modules", ".git", "tests"]);
const IMG = /\.(png|jpe?g|gif|webp|heic|bmp)$/i, AUD = /\.(caf|m4a|mp3|wav|aac|ogg|opus|aiff)$/i, VID = /\.(mp4|mov|m4v|webm|mkv)$/i;

export const VOICE_APPS = /^(memoket|granola|otter|plaud|limitless|bee|voice ?notes?|recall voice)\b/i;
function kindOf(fm: any, files: string[], url?: string): string {
  const k = String(fm.kind ?? "");
  // A picture saved from a web page (web-1.jpg…) is a picture; its page link stays with it. A page preview isn't.
  if (files.some((f) => /\/web-\d+\.\w+$/.test(f))) return "image";
  // A note from a voice recorder (Memoket, Granola…) is a voice note, even when it arrived as a text file (Max, 16 Dec).
  if (VOICE_APPS.test(String(fm.saved_by ?? "")) && !files.some((f) => IMG.test(f) || VID.test(f))) return "voice";
  if (k && k !== "other") return k === "audio" ? "voice" : k;
  if (files.some((f) => IMG.test(f))) return "image";
  if (files.some((f) => AUD.test(f))) return "voice";
  if (files.some((f) => VID.test(f))) return "video";
  if (files.length) return "document";
  if (url) return "link";
  return "note";
}
const dateStr = (v: unknown) => { if (v instanceof Date) return v.toISOString().slice(0, 10); const m = String(v ?? "").match(/\d{4}-\d{2}-\d{2}/); return m ? m[0] : ""; };

function parsePage(path: string, slug: string): ProjectItem | null {
  const content = readFileSync(path, "utf8");
  const m = content.match(/^---\n([\s\S]*?)\n---\n?/); if (!m) return null;
  let fm: any = {}; try { fm = Bun.YAML.parse(m[1]) ?? {}; } catch { return null; }
  const body = content.slice(m[0].length);
  const files = Array.isArray(fm.files) ? fm.files.map(String) : [];
  const notes = body.match(/## Why I saved this\n\n([\s\S]*?)(?:\n\n## |\n*$)/)?.[1]?.trim();
  return {
    id: slug, title: String(fm.title ?? slug).replace(/^(["'])(.*)\1$/, "$2").replace(/''/g, "'"), kind: kindOf(fm, files, fm.url), thumb: files.find((f) => IMG.test(f)),
    summary: body.match(/^> (.+)$/m)?.[1] ?? "", saved: dateStr(fm.saved) || dateStr(fm.created) || slug.match(/\d{4}-\d{2}-\d{2}/)?.[0] || "",
    project: fm.project ? String(fm.project) : undefined, url: fm.url ? String(fm.url) : undefined, files, notes, key: fm.key ? String(fm.key) : passageOf(body), by: fm.saved_by ? String(fm.saved_by) : undefined,
    tags: Array.isArray(fm.tags) ? fm.tags.map((t: unknown) => String(t).toLowerCase()) : [],
    batch: fm.batch ? String(fm.batch) : undefined, unplaced: !!fm.unplaced, placed: fm.placed ? (fm.placed instanceof Date ? fm.placed.toISOString() : String(fm.placed)) : undefined,
    saved_at: fm.saved_at ? (fm.saved_at instanceof Date ? fm.saved_at.toISOString() : String(fm.saved_at)) : undefined,
    company: typeof fm.company === "boolean" ? fm.company : undefined, // the Company Brain switch (company.ts)
    of: fm.piece_of ? String(fm.piece_of) : undefined,
    thought: fm.thought ? String(fm.thought) : undefined, // the kind of thought (thoughts.ts)
    personal: fm.personal === true ? true : undefined, // the person's own voice notes and reflections: never on a board
    companyWhy: fm.company_why ? String(fm.company_why) : undefined,
    attendees: Array.isArray(fm.attendees) ? fm.attendees.map(String) : undefined, topics: Array.isArray(fm.topics) ? fm.topics.map(String) : undefined, nextStep: fm.next_step ? String(fm.next_step) : undefined, // meeting labels (meeting-labels.ts)
  };
}

// A piece (pieces.ts) is a passage in the person's own words: that passage is its key line.
function passageOf(body: string): string | undefined {
  const p = body.match(/## The passage\n\n([\s\S]*?)(?:\n\n## |\n*$)/)?.[1]?.replace(/^[A-Z][\w .'-]{0,30}:\s+/, "").replace(/\s+/g, " ").trim();
  return p ? (p.length > 160 ? p.slice(0, 158).replace(/\s+\S*$/, "") + "…" : p) : undefined;
}

const scanCache = new Map<string, { at: number; items: ProjectItem[] }>();

/** Items whose page mentions the words ("buddha artwork"), for moving many at once. Every word if any page has them
 *  all, otherwise the most specific word alone. Pictures count by what the librarian saw in them, too. */
/** A saved item on any shelf the librarian made (notes, ideas, journal…), not Recall's own pages. */
export const isSavedItem = (id: string) => id.includes("/") && !/^(soul|gdocs|docs|skills|tests|agents|remind|sparks)\//.test(id);
export const ITEM_SHELVES = /^(projects|inspiration|reference|links|people)\//; // saved items; never soul/, gdocs/, docs/, skills/, tests/
export function matchItems(dir: string, words: string[], kind?: string): ProjectItem[] {
  const pool = scanPages(dir).filter((it) => ITEM_SHELVES.test(it.id) && (!kind || it.kind === kind));
  const text = new Map(pool.map((it) => { let t = ""; try { t = readFileSync(join(dir, `${it.id}.md`), "utf8").toLowerCase(); } catch {} return [it.id, t]; }));
  const has = (it: ProjectItem, w: string) => { const t = text.get(it.id) ?? ""; return t.includes(w) || (w.endsWith("s") && t.includes(w.slice(0, -1))); };
  if (!words.length) return kind ? pool.filter((it) => !it.project) : []; // "move the pictures to X": the ones in no project yet
  const every = pool.filter((it) => words.every((w) => has(it, w)));
  if (every.length) return every;
  const rare = words.map((w) => ({ w, n: pool.filter((it) => has(it, w)).length })).filter((x) => x.n).sort((a, b) => a.n - b.n)[0];
  return rare ? pool.filter((it) => has(it, rare.w)) : [];
}
export function invalidate(dir: string) { scanCache.delete(dir); }
// Whole items only (Max, 16 Dec 2026: "Whatever came in, just keep it whole. Don't split it up."). Pieces made
// before then stay on disk, out of sight: pieceMap says which item each one belongs to.
const pieceCache = new Map<string, Map<string, string>>();
export function pieceMap(dir: string): Map<string, string> { scanPages(dir); return pieceCache.get(dir) ?? new Map(); }
export function scanPages(dir: string): ProjectItem[] {
  const c = scanCache.get(dir); if (c && Date.now() - c.at < 20_000) return c.items;
  const items: ProjectItem[] = [];
  const walk = (d: string, rel: string) => {
    let names: string[] = []; try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      if (n.startsWith(".") || SKIP.has(n)) continue;
      const p = join(d, n); let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p, rel ? `${rel}/${n}` : n);
      else if (n.endsWith(".md") && n !== "README.md") { const it = parsePage(p, `${rel ? rel + "/" : ""}${n.slice(0, -3)}`); if (it) items.push(it); }
    }
  };
  walk(dir, "");
  // A piece of a long item sits in the same section as what it came from (a link's pieces with links, a meeting's with meetings).
  const byId = new Map(items.map((it) => [it.id, it]));
  for (const it of items) { if (!it.of) continue;
    const src = byId.get(it.of) ?? items.find((x) => !x.of && (x.id.endsWith("/" + it.of) || it.of!.endsWith("/" + x.id.split("/").pop())));
    if (src) { it.of = src.id; it.kind = src.kind; if (src.tags.includes("meeting") && !it.tags.includes("meeting")) it.tags.push("meeting"); } }
  const map = new Map<string, string>(); for (const it of items) if (it.of) map.set(it.id, it.of);
  // A note sorted through its pieces keeps that place now that it is whole: the project most of its pieces were in,
  // and the kind of thought most of them were (only where the note has none of its own).
  const most = (xs: (string | undefined)[]) => { const n = new Map<string, number>(); for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const kids = new Map<string, ProjectItem[]>(); for (const it of items) if (it.of) kids.set(it.of, [...(kids.get(it.of) ?? []), it]);
  for (const it of items) { if (it.of) continue; const ks = kids.get(it.id); if (!ks) continue;
    if (!it.project && !it.unplaced) { it.project = most(ks.map((k) => k.project)); if (it.project) it.inherited = true; }
    if (!it.thought) it.thought = most(ks.map((k) => k.thought)); }
  pieceCache.set(dir, map);
  const whole = items.filter((it) => !it.of);
  whole.sort((a, b) => b.saved.localeCompare(a.saved) || b.id.localeCompare(a.id));
  scanCache.set(dir, { at: Date.now(), items: whole });
  return whole;
}

// ── Starting projects ────────────────────────────────────────────────────────
// At onboarding a person names their main projects (up to three). They show on their home page from the start,
// empty, and the librarian sorts into them like any other project (<person>/my-projects.json holds the ids).
const startersFile = (dir: string) => join(dir, "my-projects.json");
export function starters(dir: string): string[] { try { return store.read<string[]>(startersFile(dir), []); } catch { return []; } }
export async function setStarters(dir: string, catalog: Catalog, names: string[]): Promise<Project[]> {
  const made: Project[] = [];
  for (const n of names.map((x) => String(x ?? "").trim().replace(/\s+/g, " ")).filter((x) => x.length >= 2).slice(0, 3)) {
    const p = await resolveProject(catalog, n); if (p && !made.some((m) => m.id === p.id)) made.push(p);
  }
  await store.update<string[]>(startersFile(dir), [], (l) => { for (const p of made) if (!l.includes(p.id)) l.push(p.id); return l; });
  return made;
}

// ── Views ────────────────────────────────────────────────────────────────────
export function projectsFor(dir: string, catalog: Catalog) {
  type Row = { id: string; name: string; count: number; cover?: string; latest: string; first: string; thumbs: string[]; counts: Record<string, number> };
  const byId = new Map<string, Row>();
  const known = new Map(projectsOf(catalog).map((p) => [p.id, p]));
  // Newest first, where something placed by hand counts from when it was placed, so it leads its panel.
  const newest = (it: ProjectItem) => [it.placed, it.saved_at, it.saved].filter(Boolean).sort().pop() ?? "";
  for (const it of [...scanPages(dir)].sort((a, b) => newest(b).localeCompare(newest(a)))) {
    if (!it.project) continue;
    const row = byId.get(it.project) ?? { id: it.project, name: known.get(it.project)?.name ?? it.project, count: 0, latest: newest(it), first: it.saved, thumbs: [], counts: {} };
    row.count++; if (!row.cover && it.thumb) row.cover = it.thumb; if (it.saved && it.saved < row.first) row.first = it.saved;
    if (it.thumb && row.thumbs.length < 12) row.thumbs.push(it.thumb);
    row.counts[it.kind] = (row.counts[it.kind] ?? 0) + 1;
    byId.set(it.project, row);
  }
  // Areas of life (Max, 16 Dec 2026: the lake): a project inside an area counts toward its area, and only the areas
  // and the projects in no area are tiles on the home. Areas show from the start, even empty.
  // Deepest first, so a project two levels down (Zero Proof in True Nature Media in True Nature) counts all the way up.
  const depth = (p: Project) => { let d = 0, x: Project | undefined = p; const seen = new Set<string>(); while (x?.parent && !seen.has(x.id)) { seen.add(x.id); x = known.get(x.parent); d++; } return d; };
  for (const p of [...projectsOf(catalog)].sort((a, b) => depth(b) - depth(a))) {
    if (!p.parent || !known.has(p.parent)) continue;
    const kid = byId.get(p.id); if (!kid) continue;
    const a = known.get(p.parent)!;
    const row = byId.get(a.id) ?? { id: a.id, name: a.name, count: 0, latest: "", first: kid.first, thumbs: [], counts: {} };
    row.count += kid.count; if (!row.cover && kid.cover) row.cover = kid.cover; if (kid.latest > row.latest) row.latest = kid.latest;
    if (kid.first && (!row.first || kid.first < row.first)) row.first = kid.first;
    for (const t of kid.thumbs) if (row.thumbs.length < 12) row.thumbs.push(t);
    for (const [k, n] of Object.entries(kid.counts)) row.counts[k] = (row.counts[k] ?? 0) + n;
    byId.set(a.id, row); byId.delete(p.id);
  }
  for (const p of projectsOf(catalog)) if (p.area && !byId.has(p.id)) byId.set(p.id, { id: p.id, name: p.name, count: 0, latest: "", first: "", thumbs: [], counts: {} });
  // The project most recently added to comes first; ones untouched for a while drift to the end (Max, 3 Nov,
  // replacing the 31 Oct "positions never change"). Areas lead, in the order they were set.
  const order = new Map(projectsOf(catalog).filter((p) => p.area).map((p, i) => [p.id, i]));
  const rows = [...byId.values()].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9) || b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name));
  // Starting projects with nothing in them yet still show, after the ones that have items.
  for (const id of starters(dir)) if (!byId.has(id) && known.has(id) && !known.get(id)!.parent && !rows.some((r) => r.id === id)) rows.push({ id, name: known.get(id)!.name, count: 0, latest: "", first: "", thumbs: [], counts: {} });
  return rows;
}

// Cell division, first version: a project's items group by the topic tags the librarian gave them.
// Under five items the project is one cell. Above that, the tag shared by the most items becomes a group,
// then the next, up to seven groups (about what the mind takes in at once); what's left is "Loose ends".
// The nightly librarian will later name and refine these groups.
const GENERIC_TAGS = new Set(["photo", "image", "picture", "screenshot", "video", "voice", "note", "notes", "document", "link", "test", "testing", "idea", "ideas", "inspiration", "project", "design", "concept"]);
export function topicGroups(p: Project, items: ProjectItem[]) {
  const title = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const own = new Set([p.id, ...p.name.toLowerCase().split(/\s+/), ...(p.aliases ?? []).map((a) => a.toLowerCase())]);
  const STOP = new Set(["with", "from", "for", "the", "and", "about", "this", "that", "notes", "note", "idea", "ideas", "inspiration", "concept", "test", "session", "random", "thought", "thoughts"]);
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.replace(/(?<=[^s])s$/, ""));
  // Topic signals: the librarian's tags plus the words of the title (titles name the topic most plainly).
  const tagsOf = (it: ProjectItem) => [...new Set([...it.tags, ...words(it.title)])].filter((t) => t.length > 2 && !t.includes(":") && !own.has(t) && !p.id.includes(t) && !GENERIC_TAGS.has(t));
  if (items.length < 5) return [{ id: "all", name: "Everything", items: items.map((i) => i.id) }];
  let left = [...items];
  const groups: { id: string; name: string; items: string[] }[] = [];
  while (groups.length < 7 && left.length) {
    const count = new Map<string, number>();
    for (const it of left) for (const t of new Set(tagsOf(it))) count.set(t, (count.get(t) ?? 0) + 1);
    const best = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (!best || best[1] < 2) break;
    const members = left.filter((it) => tagsOf(it).includes(best[0]));
    groups.push({ id: best[0], name: title(best[0]), items: members.map((i) => i.id) });
    left = left.filter((it) => !members.includes(it));
  }
  if (left.length) groups.push({ id: "loose", name: groups.length ? "Loose ends" : "Everything", items: left.map((i) => i.id) });
  return groups;
}

export const childrenOf = (catalog: Catalog, id: string) => projectsOf(catalog).filter((x) => x.parent === id);

export async function projectView(dir: string, catalog: Catalog, id: string) {
  const p = projectsOf(catalog).find((x) => x.id === id) ?? { id, name: id, aliases: [] };
  const kids = childrenOf(catalog, id);
  if (kids.length || (p as Project).area) {
    // An area: its projects are the streams (one group each, with their own topics inside), then what sits in the
    // area itself. Opening a project inside it works as before.
    const all = scanPages(dir);
    const own = all.filter((it) => it.project === id);
    const under = (k: Project) => new Set([k.id, ...descendants(catalog, k.id)]);
    const groups: any[] = kids.map((k) => { const ids = under(k); const its = all.filter((it) => it.project && ids.has(it.project)); return { id: `p:${k.id}`, name: k.name, project: k.id, items: its.map((i) => i.id), children: its.length >= 5 ? topicGroups(k, its).filter((g) => g.id !== "all").map((g) => ({ ...g, id: `p:${k.id}:${g.id}` })) : [] }; }).filter((g) => g.items.length);
    if (own.length) groups.push({ id: "loose", name: groups.length ? `Just ${p.name}` : "Everything", items: own.map((i) => i.id) });
    const deep = new Set(descendants(catalog, id));
    const items = [...own, ...all.filter((it) => it.project && deep.has(it.project))];
    const counts: Record<string, number> = {};
    for (const it of items) counts[it.kind] = (counts[it.kind] ?? 0) + 1;
    return { project: p, items, counts, groups, pack: pack(p, items), area: true, projects: kids.map((k) => ({ id: k.id, name: k.name })) };
  }
  const items = scanPages(dir).filter((it) => it.project === id);
  const counts: Record<string, number> = {};
  for (const it of items) counts[it.kind] = (counts[it.kind] ?? 0) + 1;
  // Living topics (meaning-based, they form, divide and fuse); the simple tag grouping if the local AI is down.
  const groups: any[] = await quickTopics(dir, p, items, () => topicGroups(p, items));
  return { project: p, items, counts, groups, pack: pack(p, items) };
}

/** Everything about a project as one piece of text: for pasting into Claude, or sending to a person. */
export function pack(p: Project, items: ProjectItem[]): string {
  const label: Record<string, string> = { image: "Photo", voice: "Voice note", video: "Video", link: "Link", document: "Document", note: "Note" };
  const lines = [`# ${p.name}`, "", `${items.length} saved item${items.length === 1 ? "" : "s"}.`, ""];
  for (const it of items) {
    lines.push(`## ${it.title}  (${label[it.kind] ?? it.kind}, ${it.saved}${it.by ? `, saved by ${it.by}` : ""})`);
    if (it.summary) lines.push(it.summary);
    if (it.notes) lines.push(`Why it was saved: ${it.notes.replace(/\s+/g, " ")}`);
    if (it.url) lines.push(it.url);
    for (const f of it.files) lines.push(`File: ${f}`);
    lines.push("");
  }
  return lines.join("\n");
}

// ── Made and renamed by hand ─────────────────────────────────────────────────
// The + in Find makes a project with the name typed (Max, 15 Dec 2026). It shows at once, empty, and the librarian
// files into it like any other, because every save is sorted against the whole project list.
// Only an exact match (same words, or same id) reuses a project here: typing "Elemental Lounge" must not
// quietly land in "Elemental" the way a spoken mention would.
const cleanName = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
const same = (p: Project, name: string) => [p.name, ...(p.aliases ?? [])].some((c) => norm(c) === norm(name)) || p.id === slugify(name);

export async function createProject(dir: string, name: string): Promise<{ project?: Project; existed?: boolean; error?: string }> {
  const clean = cleanName(name); if (clean.length < 2) return { error: "Give the project a name." };
  let existed = false;
  const project = await updateCatalog((fresh) => {
    const found = projectsOf(fresh).find((p) => same(p, clean)); if (found) { existed = true; return found; }
    let id = slugify(clean); for (let n = 2; projectsOf(fresh).some((p) => p.id === id); n++) id = `${slugify(clean).slice(0, 36)}-${n}`;
    const made: Project = { id, name: clean, aliases: [] };
    (fresh as any).projects = [...projectsOf(fresh), made];
    return made;
  });
  // On this person's home from the start, even before anything is in it (the same list onboarding fills).
  await store.update<string[]>(startersFile(dir), [], (l) => (l.includes(project.id) ? l : [...l, project.id]));
  return { project, existed };
}

/** A new name for a project. Its id never changes, so every item in it, the team board, sharing and company
 *  settings (all keyed by id) stay with it. The old name becomes an alias, so "save this to <old name>" still lands here. */
export async function renameProject(id: string, name: string): Promise<{ project?: Project; error?: string }> {
  const clean = cleanName(name); if (clean.length < 2) return { error: "Give the project a name." };
  return updateCatalog((fresh) => {
    const p = projectsOf(fresh).find((x) => x.id === id); if (!p) return { error: "That project isn't there any more." };
    if (p.name === clean) return { project: p };
    const clash = projectsOf(fresh).find((x) => x.id !== id && norm(x.name) === norm(clean));
    if (clash) return { error: `There's already a project called ${clash.name}.` };
    const old = p.name;
    p.aliases = [...new Set([...(p.aliases ?? []).filter((a) => norm(a) !== norm(clean)), old])];
    p.name = clean;
    return { project: p };
  });
}

// ── Areas of life ────────────────────────────────────────────────────────────
// The lake (Max, 16 Dec 2026): saves are droplets, projects the streams, areas the rivers. An area is a project marked
// area: true; a project in it names it as parent. Set by the owner (tools/areas.ts); the sorter files into either.
export async function setAreas(names: string[], place: Record<string, string> = {}): Promise<Project[]> {
  return updateCatalog((fresh) => {
    const list = projectsOf(fresh);
    const out: Project[] = [];
    for (const raw of names) {
      const name = cleanName(raw); if (name.length < 2) continue;
      // An area matches a project by its own name only: "True Nature" is the area even when it's an alias of
      // "True Nature Media", which keeps its place and gives the alias up.
      let p = list.find((x) => norm(x.name) === norm(name) || x.id === slugify(name));
      for (const x of list) if (x !== p && (x.aliases ?? []).some((a) => norm(a) === norm(name))) x.aliases = x.aliases!.filter((a) => norm(a) !== norm(name));
      if (!p) { let id = slugify(name); for (let n = 2; list.some((x) => x.id === id); n++) id = `${slugify(name).slice(0, 36)}-${n}`; p = { id, name, aliases: [] }; list.push(p); }
      p.area = true; delete p.parent; out.push(p);
    }
    // Areas first, in the order given; then everything else as it was.
    const rest = list.filter((x) => !out.includes(x));
    for (const [proj, area] of Object.entries(place)) {
      const a = out.find((x) => same(x, area)) ?? list.find((x) => x.area && same(x, area));
      const p = list.find((x) => x.id === proj || same(x, proj));
      // Placing a project under an area makes it a project again, even if an earlier run had made it an area.
      if (a && p && p !== a && !out.includes(p)) { delete p.area; p.parent = a.id; }
    }
    (fresh as any).projects = [...out, ...rest];
    return out;
  });
}
/** Every project under this one, at any depth. */
export function descendants(catalog: Catalog, id: string): string[] {
  const all = projectsOf(catalog), out: string[] = [], todo = [id];
  while (todo.length) { const at = todo.pop()!; for (const p of all) if (p.parent === at && p.id !== id && !out.includes(p.id)) { out.push(p.id); todo.push(p.id); } }
  return out;
}
/** Put a project inside an area ("Which area?" in Clarify), or make it an area of its own. */
export async function placeIn(projectId: string, areaId: string | null): Promise<boolean> {
  let ok = false;
  await updateCatalog((fresh) => {
    const list = projectsOf(fresh); const p = list.find((x) => x.id === projectId); if (!p) return;
    if (areaId === null) { p.area = true; delete p.parent; ok = true; return; }
    const a = list.find((x) => x.id === areaId && x.area); if (!a || a === p) return;
    delete p.area; p.parent = a.id; ok = true;
  });
  return ok;
}
/** "Spiritual evolution › Faith and surrender": how the sorter and Clarify name a project inside an area. */
export function fullName(catalog: Catalog, p: Project): string {
  // Every level up to the area: "True Nature › True Nature Media › Art Direction".
  const all = projectsOf(catalog); const names = [p.name]; let at = p; const seen = new Set([p.id]);
  while (at.parent && !seen.has(at.parent)) { const a = all.find((x) => x.id === at.parent); if (!a) break; names.unshift(a.name); seen.add(a.id); at = a; }
  return names.join(" › ");
}
/** Make a project inside an area (a suggestion from the pool), or reuse it. */
export async function createIn(catalog: Catalog, name: string, areaId?: string): Promise<Project | undefined> {
  const p = await resolveProject(catalog, name); if (!p) return undefined;
  const area = areaId ? projectsOf(catalog).find((x) => x.id === areaId && x.area) : undefined;
  if (area && !p.area && !p.parent) await updateCatalog((fresh) => { const q = projectsOf(fresh).find((x) => x.id === p.id); if (q && !q.parent) q.parent = area.id; });
  return p;
}
