// Projects from trends. Anything the librarian can't place in a project (a meeting, a voice note, a save) waits here
// (<person>/unsorted-meetings.json, named before it held more than meetings) instead of asking "Which project?" one
// item at a time. Once a few have gathered and nothing is waiting to be filed, the librarian reads them side by
// side and looks for what keeps coming back: the same business, place, client, event, initiative, or a body of
// work the person keeps returning to. Each trend becomes one Clarify question for the whole group, either
// "these belong in <a project you have>" or "these look like one new project: <name>". One tap answers for all.
// A project is never made from one note (Max, 16 Dec 2026: projects come from trends). An item that fits no
// group is left alone after two looks: it stays findable, it just isn't in a project.

import { join } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import * as store from "./store.ts";
import * as cues from "./cues.ts";
import * as projects from "./projects.ts";
import { chat, type Catalog } from "./librarian.ts";

// hint: the project the librarian would have made for this one item alone; a trend only when others share it.
export type Loose = { id: string; title: string; summary: string; tags: string[]; tries?: number; kind?: "meeting" | "note"; hint?: string; said?: string };
const file = (dir: string) => join(dir, "unsorted-meetings.json");
const read = (dir: string): Loose[] => { try { return store.read<Loose[]>(file(dir), []); } catch { return []; } };
// Finding trends is a few reads of many notes, not one per save: worth the stronger model (LIBRARIAN_CLAUDE_MODEL still files each save).
const MODEL = Bun.env.ORGANIZE_CLAUDE_MODEL ?? "claude-sonnet-5-5";
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/** A filed item with no project: wait to be grouped with others like it. */
export async function note(dir: string, item: Loose) {
  await store.update<Loose[]>(file(dir), [], (l) => { if (!l.some((x) => x.id === item.id)) l.push(item); });
}
/** Items placed some other way (by hand, or a group answer) stop waiting. */
export async function drop(dir: string, ids: string[]) {
  if (!read(dir).some((x) => ids.includes(x.id))) return;
  await store.update<Loose[]>(file(dir), [], (l) => l.filter((x) => !ids.includes(x.id)));
}
export const waiting = (dir: string) => read(dir).filter((x) => (x.tries ?? 0) < 2).length;
const busy = (dir: string) => existsSync(join(dir, "inbox")) && readdirSync(join(dir, "inbox")).some((f) => f.endsWith(".json"));

/** Group this person's waiting items into Clarify questions. Returns how many questions it asked. */
export async function organize(dir: string, catalog: Catalog): Promise<number> {
  if (busy(dir)) return 0; // still filing: wait until the whole batch is in, so groups are as full as they can be
  const batch = read(dir).filter((x) => (x.tries ?? 0) < 2).slice(0, 150); // many side by side: trends show across many
  if (batch.length < 3) return 0;
  // A name alone says little ("Upside"): a few titles already in each project show what it is about.
  const inside = new Map<string, string[]>();
  for (const it of projects.scanPages(dir)) if (it.project) { const l = inside.get(it.project) ?? []; if (l.length < 4) l.push(it.title); inside.set(it.project, l); }
  const known = projects.projectsOf(catalog).map((p) => `- ${p.id}: ${[p.name, ...(p.aliases ?? [])].join(" / ")}${inside.get(p.id)?.length ? ` (holds: ${inside.get(p.id)!.map((t) => `"${t}"`).join(", ")})` : ""}`).join("\n");
  const lines = batch.map((x) => `- ${x.id} | ${x.kind === "note" ? "note" : "meeting"}${x.said ? ` ${x.said}` : ""} | ${x.title} | ${x.summary.slice(0, 220)} | ${x.tags.slice(0, 6).join(", ")}${x.hint ? ` | guess: ${x.hint}` : ""}`).join("\n");
  const raw = await chat([{ role: "user", content: `These are items from one person's library that are not in a project yet: meetings, voice notes and saves. Read them side by side and find the projects they point to: what keeps coming back.

A project is a business, a physical space, a client, an event, a product, or an initiative the person is working on or building (a lounge, a product launch, a client account, a retreat, an app, a book, a move). It can also be a body of work the person keeps returning to and is actively building, when several notes clearly return to the same specific thing (a practice they're developing, a program they're designing).
Not a project: a person's name alone, a kind of meeting ("weekly sync", "1:1"), a mood or a single reflection, a broad life topic ("Ideas", "Thoughts", "Reflections", "Personal Growth", "Spirituality", "Productivity", "Life"), a generic topic ("marketing").

Known projects (id: names, and a few things already in each):
${known || "(none)"}

Items (id | kind and date | title | summary | tags | guess: the project the librarian would have made from this item alone):
${lines}

Rules:
- Put an item in a group only when its title, summary or tags clearly point to that project. Leave everything else out; most reflections belong nowhere, and that's fine.
- Use a known project when items are about it: set "existing" to its id. A known project can take 1 item.
- A new project is a trend: at least 3 items, or 2 that both name it outright. A guess shared by several items is a strong sign; a guess on one item alone is not.
- Name a new project the way the person names it in the items, 1 to 4 words, Title Case. Merge near-duplicates into one project (one name, every item).
- An item goes in one group at most.

Reply with JSON only: {"groups": [{"name": "<project name>", "existing": "<known project id or null>", "items": ["<item id>", ...], "why": "<one short line: what these items share>"}]}` }], { json: true, model: MODEL, maxTokens: 8000 });
  let groups: { name?: string; existing?: string | null; items?: string[]; why?: string }[] = [];
  try { groups = JSON.parse(raw).groups ?? []; } catch { groups = []; }
  const ids = new Set(batch.map((x) => x.id)), placed = new Set<string>();
  let asked = 0;
  for (const g of groups) {
    const items = [...new Set((g.items ?? []).filter((i) => ids.has(i) && !placed.has(i)))];
    const existing = (g.existing && projects.projectsOf(catalog).find((p) => p.id === g.existing)) || (g.name ? projects.matchProject(catalog, g.name) : undefined);
    const name = (g.name ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (!items.length || (!existing && (items.length < 2 || !name || projects.generic(name)))) continue;
    const titles = items.map((i) => batch.find((x) => x.id === i)!.title);
    const noun = (n: number) => items.every((i) => batch.find((x) => x.id === i)!.kind !== "note") ? (n === 1 ? "meeting" : "meetings") : (n === 1 ? "note" : "notes");
    for (const i of items) {
      placed.add(i);
      if (existing) await cues.group(dir, `move:${existing.id}`, i, (n) => ({ title: existing.name, snippet: [g.why, titles.slice(0, 3).join(" · ")].filter(Boolean).join(" — "),
        question: `${n} ${noun(n)} ${n === 1 ? "looks like it belongs" : "look like they belong"} in ${existing.name}. Move ${n === 1 ? "it" : "them"} there?`,
        options: [{ id: `to:${existing.id}`, label: `Move to ${existing.name}` }, { id: "leave", label: "Leave as is" }] }));
      else await cues.group(dir, `make:${slug(name)}`, i, (n) => ({ title: name, snippet: [g.why, titles.slice(0, 3).join(" · ")].filter(Boolean).join(" — "),
        question: `${n} ${noun(n)} look like one project: "${name}". Make it a project?`,
        options: [{ id: `new:${name}`, label: `Make "${name}"` }, { id: "leave", label: "Leave as is" }] }));
    }
    asked++;
  }
  // Grouped items stop waiting; the rest get one more look when new ones arrive.
  await store.update<Loose[]>(file(dir), [], (l) => l.filter((x) => !placed.has(x.id)).map((x) => (ids.has(x.id) ? { ...x, tries: (x.tries ?? 0) + 1 } : x)));
  if (asked) console.log(`[organize] ${dir.split("/").pop()}: ${asked} project question${asked === 1 ? "" : "s"} from ${placed.size} items`);
  return asked;
}
