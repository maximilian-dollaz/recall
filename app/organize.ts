// Buckets that form on their own (Max, 16 Dec 2026: "the sorting mechanism automatically creates projects based upon
// trends that it sees"). Like a crystal forming in a solution: a save the librarian can't place in a project doesn't
// ask "Which project?" on its own. It waits in the pool (<person>/unsorted-meetings.json, the name kept from when only
// meetings did this), and once enough has gathered and nothing is waiting to be filed, the librarian looks at the
// whole pool and sees what keeps coming up. Saves about the same business, place or initiative, or the same theme of
// the person's life (a calling, a relationship, a practice, a recurring realization), become one Clarify question
// for the group: "these belong in <a project you have>" or "these look like one new project: <name>". One tap
// answers for all of them; the name can be changed on the card. A seed needs mass: a new project needs at least 3
// saves (2 meetings). A save that fits no group waits for the next look, when new saves may join it.
// A meeting that fits no group is left alone after two looks.

import { join } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import * as store from "./store.ts";
import * as cues from "./cues.ts";
import * as projects from "./projects.ts";
import { chat, DEEP_MODEL, type Catalog } from "./librarian.ts";

export type Loose = { id: string; title: string; summary: string; tags: string[]; tries?: number; meeting?: boolean; hint?: string; asked?: boolean };
const file = (dir: string) => join(dir, "unsorted-meetings.json");
const read = (dir: string): Loose[] => { try { return store.read<Loose[]>(file(dir), []); } catch { return []; } };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

// Set aside (Max, 16 Dec 2026): the notes of a project he removed stay searchable but never group into a project again.
const asideFile = (dir: string) => join(dir, "set-aside.json");
export const isAside = (dir: string, id: string) => store.read<string[]>(asideFile(dir), []).includes(id);
export async function setAside(dir: string, ids: string[]) {
  await store.update<string[]>(asideFile(dir), [], (l) => [...new Set([...l, ...ids])]);
  await drop(dir, ids);
}
/** A filed meeting with no project: wait to be grouped. */
export async function note(dir: string, item: Loose) {
  if (isAside(dir, item.id)) return;
  await store.update<Loose[]>(file(dir), [], (l) => { if (!l.some((x) => x.id === item.id)) l.push(item); });
}
/** Items placed some other way (by hand, or a group answer) stop waiting. */
export async function drop(dir: string, ids: string[]) {
  if (!read(dir).some((x) => ids.includes(x.id))) return;
  await store.update<Loose[]>(file(dir), [], (l) => l.filter((x) => !ids.includes(x.id)));
}
// However a save gets back into a batch, the deep model reads it at most this many times in all (28 Dec 2026), so no
// loop can send the same save again and again. Counted in deep-sends.json: { "<id>": times sent }.
export const MAX_SENDS = 4;
const sendsFile = (dir: string) => join(dir, "deep-sends.json");
const sends = (dir: string) => { try { return store.read<Record<string, number>>(sendsFile(dir), {}); } catch { return {}; } };
const sent = (dir: string, ids: string[]) => store.update<Record<string, number>>(sendsFile(dir), {}, (m) => { for (const i of ids) m[i] = (m[i] ?? 0) + 1; });
const LOOKS = 3; // a save that fits no group after this many looks stays loose (Find still has it)
export const waiting = (dir: string) => read(dir).filter((x) => (x.tries ?? 0) < LOOKS).length;
const busy = (dir: string) => existsSync(join(dir, "inbox")) && readdirSync(join(dir, "inbox")).some((f) => f.endsWith(".json"));

/** Group this person's waiting meetings into Clarify questions. Returns how many questions it asked. */
export async function organize(dir: string, catalog: Catalog): Promise<number> {
  if (busy(dir)) return 0; // still filing: wait until the whole batch is in, so groups are as full as they can be
  const n = sends(dir);
  const batch = read(dir).filter((x) => (x.tries ?? 0) < LOOKS && (n[x.id] ?? 0) < MAX_SENDS).sort((a, b) => (a.tries ?? 0) - (b.tries ?? 0)).slice(0, 150);
  if (batch.length < 3) return 0;
  // Each known project with a few of its items' titles: a name alone ("Upside") doesn't say a voice-agent note belongs there.
  const filed = projects.scanPages(dir).filter((it) => it.project);
  const known = projects.projectsOf(catalog).map((p) => { const t = filed.filter((it) => it.project === p.id).slice(0, 5).map((it) => it.title);
    return `- ${p.id}: ${p.area ? "AREA OF LIFE " : ""}${projects.fullName(catalog, p)}${(p.aliases ?? []).length ? ` / ${p.aliases!.join(" / ")}` : ""}${t.length ? ` (holds e.g.: ${t.join("; ")})` : ""}`; }).join("\n");
  const areas = projects.projectsOf(catalog).filter((p) => p.area);
  const retired: string[] = ((catalog as any).retired ?? []).map(String);
  const isRetired = (n: string) => retired.some((r) => { const a = r.toLowerCase(), b = n.toLowerCase(); return a.length >= 3 && (b.includes(a) || a.includes(b)); });
  const lines = batch.map((x) => `- ${x.id} | ${x.title} | ${x.summary.slice(0, 160)} | ${x.tags.slice(0, 6).join(", ")}${x.hint ? ` | maybe: ${x.hint}` : ""}`).join("\n");
  const raw = await chat([{ role: "user", content: `These are saves from one person's library (voice notes, notes, meetings, documents) that are not in a project yet. Find what keeps coming up, and group the ones that belong together.

A project is one of two things:
1. Something the person is working on or building: a business, a physical space, a client, an event, an initiative.
2. A theme of their life they keep returning to: a calling or purpose, a relationship, a practice (health, spiritual, creative), a recurring struggle or realization, a season of life. Name it the way they would, warmly and specifically ("Purpose and calling", "Healing with Dad", "Morning practice"), never clinically.
Not a project: a person's name alone, a kind of save ("voice notes", "weekly sync", "ideas", "thoughts"), a broad topic ("life", "personal", "personal growth", "business ideas", "misc", "reflections", "AI").

Known projects (id: names):
${known || "(none)"}

${(() => { const open = cues.openGroups(dir); return open.length ? `Already suggested and waiting for the owner's answer (to add saves to one, use its exact name):\n${open.map((n) => `- ${n}`).join("\n")}\n\n` : ""; })()}${retired.length ? `Never propose these names or anything like them; the owner removed them: ${retired.join(", ")}.\n\n` : ""}Saves (id | title | summary | tags | sometimes a project name the person or the librarian floated for it):
${lines}

Rules:
- Put a save in a group only when its title or summary clearly points to that project or theme. Leave everything else out; it waits for later.
- Use a known project when the saves are about it: set "existing" to its id.${areas.length ? `
- The owner's life has these AREAS (the rivers; each new project is a stream that flows into one): ${areas.map((a) => `${a.id} (${a.name})`).join(", ")}. EVERY new project MUST name the area it belongs in, in "area" (inner life, healing, faith, consciousness and emotions belong in the spiritual area; a person or relationship in the people area). Saves that belong to an area but to no particular project inside it go to the area itself ("existing" = the area's id).` : ""}
- Otherwise name the new project 1 to 4 words, in the person's own terms.
- A new project needs at least 3 saves, or 2 that both name it outright. A known project can take 1.
- Prefer a few strong groups over many thin ones. A save goes in one group at most.
- People (when it is an area) is for specific people: who someone is, notes about them. Never suggest a theme project inside People (dating, relationships, social life are themes: Spiritual evolution, or the area they serve). Inner work (healing, love and approval, emotions, therapy, faith, practice) belongs to Spiritual evolution, even when relationships come up in it.
- One group per project: never two names for the same thing ("Phone Booth Voice Agent" and "Phone Booth Startup" are one project). Close themes of the same area of life ("Faith", "Spiritual growth", "Consciousness and spirit") are one project too; finer distinctions form inside it later.

Reply with JSON only: {"groups": [{"name": "<project name>", "existing": "<known project id or null>", "area": "<area id for a new project, or null>", "items": ["<save id>", ...], "why": "<one short line: what these saves share>"}]}` }], { json: true, model: DEEP_MODEL, max_tokens: 8000 });
  await sent(dir, batch.map((x) => x.id));
  let groups: { name?: string; existing?: string | null; area?: string | null; items?: string[]; why?: string }[] = [];
  try { groups = JSON.parse(raw).groups ?? []; } catch { groups = []; }
  // A new project the read left without an area: one short follow-up asks which river it flows into.
  const orphans = areas.length ? groups.filter((g) => !g.existing && g.name && !(g.area && areas.some((a) => a.id === g.area))) : [];
  if (orphans.length) {
    const r2 = await chat([{ role: "user", content: `Which area of the owner's life does each project belong in? Areas: ${areas.map((a) => `${a.id} (${a.name})`).join(", ")}.
Projects:\n${orphans.map((g) => `- ${g.name}: ${g.why ?? ""}`).join("\n")}
Reply with JSON only: {"<project name>": "<area id>"}` }], { json: true }).catch(() => "{}");
    let m: any = {}; try { m = JSON.parse(r2); } catch {}
    for (const g of orphans) if (areas.some((a) => a.id === m[g.name!])) g.area = m[g.name!];
  }
  const ids = new Set(batch.map((x) => x.id)), placed = new Set<string>();
  const word = (list: Loose[]) => list.every((x) => x.meeting) ? ["meeting", "meetings"] : ["save", "saves"];
  let asked = 0;
  for (const g of groups) {
    const items = [...new Set((g.items ?? []).filter((i) => ids.has(i) && !placed.has(i)))];
    const existing = (g.existing && projects.projectsOf(catalog).find((p) => p.id === g.existing)) || (g.name ? projects.matchProject(catalog, g.name) : undefined);
    const name = (g.name ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    const members = items.map((i) => batch.find((x) => x.id === i)!);
    const named = (x: Loose) => name.length >= 4 && `${x.title} ${x.summary}`.toLowerCase().includes(name.toLowerCase());
    const need = members.every((x) => x.meeting) || members.every(named) ? 2 : 3;
    if (!items.length || (!existing && (items.length < need || !name || projects.generic(name) || isRetired(name)))) continue;
    const area = !existing && g.area ? areas.find((a) => a.id === g.area) : undefined;
    const titles = members.map((x) => x.title);
    const [one, many] = word(members);
    for (const i of items) {
      placed.add(i);
      if (existing) await cues.group(dir, `move:${existing.id}`, i, (n) => ({ title: existing.name, snippet: [g.why, titles.slice(0, 3).join(" · ")].filter(Boolean).join(" — "),
        question: `${n} ${n === 1 ? one : many} ${n === 1 ? "looks like it belongs" : "look like they belong"} in ${projects.fullName(catalog, existing)}. Move ${n === 1 ? "it" : "them"} there?`,
        options: [{ id: `to:${existing.id}`, label: `Move to ${existing.name}` }, { id: "leave", label: "Leave as is" }] }));
      else await cues.group(dir, `make:${slug(name)}`, i, (n) => ({ title: name, snippet: [g.why, titles.slice(0, 3).join(" · ")].filter(Boolean).join(" — "),
        question: `${n} ${many} keep coming back to one thing: "${name}"${area ? `, in ${area.name}` : ""}. Make it a project?`,
        options: [{ id: `new:${name}${area ? `@${area.id}` : ""}`, label: `Make "${name}"` }, ...(area ? [{ id: `to:${area.id}`, label: `Just ${area.name}` }] : []), { id: "leave", label: "Leave as is" }] }));
    }
    asked++;
  }
  // Grouped saves stop waiting, but stay in the pool marked as asked: they are still in no project until the owner
  // answers, and taking them out let the next pass put them back fresh, so the deep model re-read the same saves every
  // 5 minutes (28 Dec 2026: most of December's Claude bill). The rest get another look when new saves arrive.
  await store.update<Loose[]>(file(dir), [], (l) => l.map((x) => (placed.has(x.id) ? { ...x, tries: LOOKS, asked: true } : ids.has(x.id) ? { ...x, tries: (x.tries ?? 0) + 1 } : x)));
  if (asked) console.log(`[organize] ${dir.split("/").pop()}: ${asked} project question${asked === 1 ? "" : "s"} from ${placed.size} saves`);
  return asked;
}

/** Once per person: everything already filed in no project joins the pool, and its lone "Which project is this for?"
 *  card goes (the pool asks once for the whole group instead). */
export async function backfill(dir: string, loose: { id: string; title: string; summary: string; tags: string[] }[]) {
  const flag = join(dir, "organize-backfilled");
  if (existsSync(flag)) return 0;
  const have = new Set(read(dir).map((x) => x.id));
  const aside = new Set(store.read<string[]>(asideFile(dir), []));
  const add = loose.filter((x) => !have.has(x.id) && !aside.has(x.id));
  if (add.length) await store.update<Loose[]>(file(dir), [], (l) => [...l, ...add.map((x) => ({ id: x.id, title: x.title, summary: x.summary, tags: x.tags }))]);
  await cues.forgetQuestion(dir, add.map((x) => x.id), "Which project is this for?");
  await Bun.write(flag, new Date().toISOString());
  return add.length;
}

/** Saves deleted since they joined the pool leave it. */
export async function prune(dir: string, alive: Set<string>) {
  if (read(dir).every((x) => alive.has(x.id))) return;
  await store.update<Loose[]>(file(dir), [], (l) => l.filter((x) => alive.has(x.id)));
}

// ── Zero gaps (Max, 16 Dec 2026) ──────────────────────────────────────────────
// A note that waits for a trend can wait forever. So each loose note is first read on its own against the areas and
// projects that exist: where one clearly fits, it goes there and Clarify asks "Right place?" (teach.ts learns from the
// answer). What fits nowhere joins the pool, where notes that keep coming back to one thing become a new project.
const placeTried = (dir: string) => join(dir, "place-tried.json");
export type Placement = { id: string; project: string; sure: number };
export async function place(dir: string, catalog: Catalog, loose: { id: string; title: string; summary: string; tags: string[] }[]): Promise<Placement[]> {
  const tried = new Set(store.read<string[]>(placeTried(dir), []));
  const n = sends(dir);
  const batch = loose.filter((x) => !tried.has(x.id) && !isAside(dir, x.id) && (n[x.id] ?? 0) < MAX_SENDS).slice(0, 60);
  const retired: string[] = (catalog as any).retired ?? [];
  if (!batch.length) return [];
  const all = projects.projectsOf(catalog);
  const filed = projects.scanPages(dir).filter((it) => it.project);
  const known = all.map((p) => { const t = filed.filter((it) => it.project === p.id).slice(0, 4).map((it) => it.title);
    return `- ${p.id}: ${p.area ? "AREA OF LIFE " : ""}${projects.fullName(catalog, p)}${t.length ? ` (holds e.g.: ${t.join("; ")})` : ""}`; }).join("\n");
  const raw = await chat([{ role: "user", content: `Place each note from one person's library where it belongs: one of their projects, or an area of life when it fits the area but no project inside it.

Their areas and projects:
${known}

Rules:
- Pick the most specific project that clearly fits; an area when only the area fits.
- People (when it is an area) is for notes about specific people. Inner work (healing, love and approval, emotions, therapy, faith, practice, dreams, meditation) belongs to Spiritual evolution.
- A reminder or to-do about someone, or time spent with someone, is not a note about them: place it by what it is for.
- Work on these removed projects is out of scope; answer "aside" for it: ${retired.join(", ") || "(none)"}.
- Most notes belong somewhere in a life this well mapped: choose the area when no project fits. "none" only when no area of life fits at all.
- sure: how sure you are, 0 to 1.

Notes:
${batch.map((x) => `- ${x.id} | ${x.title} | ${x.summary.slice(0, 220)} | ${x.tags.slice(0, 6).join(", ")}`).join("\n")}

Reply with JSON only: {"places": [{"id": "<note id>", "project": "<project id, none, or aside>", "sure": 0.0}]}` }], { json: true, max_tokens: 6000, model: DEEP_MODEL });
  await sent(dir, batch.map((x) => x.id));
  let d: any = {}; try { d = JSON.parse(raw); } catch { try { d = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? ""); } catch { console.error(`[place] unreadable answer`); return []; } }
  const ids = new Set(all.map((p) => p.id)), mine = new Set(batch.map((x) => x.id));
  const aside = (Array.isArray(d.places) ? d.places : []).filter((p: any) => mine.has(String(p.id)) && String(p.project) === "aside").map((p: any) => String(p.id));
  if (aside.length) await setAside(dir, aside); // removed work (Upside…) stays findable, never sorted
  const out: Placement[] = (Array.isArray(d.places) ? d.places : []).filter((p: any) => mine.has(String(p.id)) && ids.has(String(p.project)) && Number(p.sure) >= 0.5)
    .map((p: any) => ({ id: String(p.id), project: String(p.project), sure: Number(p.sure) }));
  await store.update<string[]>(placeTried(dir), [], (l) => [...new Set([...l, ...batch.map((x) => x.id)])]);
  return out;
}
