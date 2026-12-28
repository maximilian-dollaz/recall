// Which model sorts a person's saves best for the least money? (Max, 28 Dec 2026: "find the best model at the
// cheapest cost, as if you're in my shoes".) Runs on a copy of one person's library, entirely on this computer:
// nothing leaves it, and nothing in the library is changed.
//
// The answer key is the person's own teaching (sorting.json): every "Right", every move in Clarify or Find, every
// project they named by hand. Each method is asked where those saves belong, without being shown the answer:
//   match     free: the save's meaning (nomic-embed-text, the model already on the server) compared with what is
//             already filed; the project of its closest neighbours wins. "margin" says how clear the win was.
//   <model>   a model from Ollama on this computer, asked the way Recall's placement pass asks (organize.place).
//             The same open weights are sold by hosted providers, so its accuracy here is theirs too.
//   hybrid    match when its margin is clear, the model only when it isn't: accuracy, and how many saves needed it.
// Token counts per model are kept, so the monthly cost at any provider's price can be worked out.
//
//   bun tools/sort-eval.ts --dir <person folder> --catalog <library/categories.json> [--ollama http://127.0.0.1:11434]
//        [--models qwen3:8b,gemma3:4b,claude-haiku-5-5] [--limit 200] [--key filed] [--out result.json]

import { readFileSync, writeFileSync } from "node:fs";
import { scanPages, projectsOf, fullName, type ProjectItem } from "../app/projects.ts";

const arg = (k: string, d = "") => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const DIR = arg("dir"), CATALOG = arg("catalog"), OLLAMA = arg("ollama", "http://127.0.0.1:11434").replace(/\/$/, "");
const MODELS = arg("models").split(",").filter(Boolean), LIMIT = Number(arg("limit", "200")), OUT = arg("out");
if (!DIR || !CATALOG) { console.error("usage: --dir <person folder> --catalog <categories.json>"); process.exit(2); }

type Example = { item: string; title: string; summary: string; tags: string[]; project: string | null; how: string };
const catalog = JSON.parse(readFileSync(CATALOG, "utf8"));
const all = projectsOf(catalog);
const byId = new Map(all.map((p) => [p.id, p]));
const areaOf = (id?: string | null): string | undefined => { let p = id ? byId.get(id) : undefined; for (let i = 0; p && i < 6; i++) { if (p.area || !p.parent) return p.id; p = byId.get(p.parent); } return p?.id; };
const teach = JSON.parse(readFileSync(`${DIR}/sorting.json`, "utf8")) as { examples: Example[] };
// The newest answer per save is the truth (a later move overrides an earlier "Right").
const truth = new Map<string, Example>();
for (const e of teach.examples ?? []) if (e.project && byId.has(e.project)) truth.set(e.item, e);
const pages = scanPages(DIR).filter((it) => it.project && byId.has(it.project));
// --key filed: when the owner's own answers are few, every filed save is a question too (leave-one-out), with the
// project it sits in now as the answer: "does this method agree with the sorting the owner has accepted?".
const spread = <T,>(l: T[], n: number) => l.length <= n ? l : Array.from({ length: n }, (_, i) => l[Math.floor((i * l.length) / n)]);
const key: Example[] = arg("key") === "filed"
  ? spread(pages, LIMIT).map((p) => ({ item: p.id, title: p.title, summary: p.summary, tags: p.tags, project: p.project!, how: "filed" }))
  : [...truth.values()].slice(-LIMIT);
console.log(`answer key: ${key.length} saves the owner placed or confirmed; ${pages.length} filed saves to compare against; ${all.length} projects and areas`);

const text = (x: { title: string; summary?: string; tags?: string[] }) => [x.title, x.summary, (x.tags ?? []).join(", ")].filter(Boolean).join(". ").slice(0, 2000);

// ── match: meaning only, no paid model ───────────────────────────────────────────────────────────────────────────
async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 64) {
    const r = await fetch(`${OLLAMA}/api/embed`, { method: "POST", timeout: false, body: JSON.stringify({ model: "nomic-embed-text", input: texts.slice(i, i + 64).map((t) => `clustering: ${t}`) }) });
    if (!r.ok) throw new Error(`embed ${r.status}: ${await r.text()}`);
    out.push(...((await r.json()) as any).embeddings);
  }
  return out;
}
const cos = (a: number[], b: number[]) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); };
const K = 7;
type Guess = { project: string | null; margin: number };
async function matchAll(): Promise<Map<string, Guess>> {
  const refs: { id: string; project: string; v: number[] }[] = [];
  const rv = await embed(pages.map(text));
  pages.forEach((p, i) => refs.push({ id: p.id, project: p.project!, v: rv[i] }));
  const kv = await embed(key.map(text));
  const out = new Map<string, Guess>();
  key.forEach((e, i) => {
    // Never compare a save with itself, or with the pieces of it.
    const near = refs.filter((r) => r.id !== e.item && !r.id.startsWith(`${e.item}-`)).map((r) => ({ p: r.project, s: cos(kv[i], r.v) })).sort((a, b) => b.s - a.s).slice(0, K);
    const score = new Map<string, number>(); for (const n of near) score.set(n.p, (score.get(n.p) ?? 0) + n.s);
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
    const total = ranked.reduce((s, [, v]) => s + v, 0) || 1;
    out.set(e.item, { project: ranked[0]?.[0] ?? null, margin: ((ranked[0]?.[1] ?? 0) - (ranked[1]?.[1] ?? 0)) / total });
  });
  return out;
}

// ── a model: asked the way the placement pass asks ───────────────────────────────────────────────────────────────
const known = all.map((p) => { const t = pages.filter((it) => it.project === p.id).slice(0, 4).map((it) => it.title);
  return `- ${p.id}: ${p.area ? "AREA OF LIFE " : ""}${fullName(catalog, p)}${t.length ? ` (holds e.g.: ${t.join("; ")})` : ""}`; }).join("\n");
type Tokens = { calls: number; input: number; output: number; seconds: number; skipped?: number };
const BATCH = Number(arg("batch", "6"));
async function modelAll(model: string): Promise<{ guesses: Map<string, Guess>; tokens: Tokens }> {
  const guesses = new Map<string, Guess>(), tokens: Tokens = { calls: 0, input: 0, output: 0, seconds: 0 };
  for (let i = 0; i < key.length; i += BATCH) {
    const batch = key.slice(i, i + BATCH);
    // The placement pass shows a few filed titles per project; leave this batch's own saves out of them.
    const content = `Place each note from one person's library where it belongs: one of their projects, or an area of life when it fits the area but no project inside it.

Their areas and projects:
${known.split("\n").map((l) => batch.reduce((s, e) => s.replace(e.title, "…"), l)).join("\n")}

Rules:
- Pick the most specific project that clearly fits; an area when only the area fits.
- People (when it is an area) is for notes about specific people. Inner work (healing, love and approval, emotions, therapy, faith, practice, dreams, meditation) belongs to Spiritual evolution.
- A reminder or to-do about someone, or time spent with someone, is not a note about them: place it by what it is for.
- Most notes belong somewhere in a life this well mapped: choose the area when no project fits. "none" only when no area of life fits at all.
- sure: how sure you are, 0 to 1.

Notes:
${batch.map((x) => `- ${x.item} | ${x.title} | ${(x.summary ?? "").slice(0, 220)} | ${(x.tags ?? []).slice(0, 6).join(", ")}`).join("\n")}

Reply with JSON only: {"places": [{"id": "<note id>", "project": "<project id, none, or aside>", "sure": 0.0}]}`;
    const t0 = Date.now();
    // Bun's fetch gives up after 5 minutes by default; a local model on a laptop can take longer on one batch.
    // A batch that fails or stalls is skipped (its saves count as unanswered), so one stuck batch can't end the run.
    let d: any;
    try {
      if (model.startsWith("claude-")) {
        // Claude models go to the Anthropic API (ANTHROPIC_API_KEY in the environment); same prompt, same scoring.
        const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", timeout: false, signal: AbortSignal.timeout(300_000), headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model, max_tokens: 1200, temperature: 0, messages: [{ role: "user", content }] }) } as any);
        if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
        const a: any = await r.json();
        const text = (a.content ?? []).map((c: any) => c.text ?? "").join("");
        d = { prompt_eval_count: a.usage?.input_tokens, eval_count: a.usage?.output_tokens, message: { content: text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1) } };
      } else {
        const r = await fetch(`${OLLAMA}/api/chat`, { method: "POST", timeout: false, signal: AbortSignal.timeout(900_000), body: JSON.stringify({ model, stream: false, think: false, format: "json", messages: [{ role: "user", content }], options: { temperature: 0, num_ctx: 16384, num_predict: 1200 } }) } as any);
        if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
        d = await r.json();
      }
    } catch (e) { console.error(`\n${model}: batch ${i / BATCH + 1} skipped: ${String(e).slice(0, 160)}`); tokens.skipped = (tokens.skipped ?? 0) + batch.length; continue; }
    finally { tokens.seconds += (Date.now() - t0) / 1000; tokens.calls++; }
    tokens.input += d.prompt_eval_count ?? 0; tokens.output += d.eval_count ?? 0;
    let places: any[] = []; try { places = JSON.parse(d.message?.content ?? "{}").places ?? []; } catch {}
    for (const p of places) if (batch.some((e) => e.item === String(p.id))) guesses.set(String(p.id), { project: byId.has(String(p.project)) ? String(p.project) : null, margin: Number(p.sure) || 0 });
    process.stdout.write(`\r${model}: ${Math.min(i + BATCH, key.length)}/${key.length}`);
  }
  process.stdout.write("\n");
  return { guesses, tokens };
}

// ── scoring ──────────────────────────────────────────────────────────────────────────────────────────────────────
function score(name: string, g: (e: Example) => Guess | undefined) {
  let exact = 0, area = 0, answered = 0;
  for (const e of key) { const x = g(e); if (!x?.project) continue; answered++; if (x.project === e.project) exact++; if (areaOf(x.project) === areaOf(e.project)) area++; }
  const pct = (n: number) => Math.round((1000 * n) / Math.max(1, key.length)) / 10;
  return { method: name, exact_pct: pct(exact), right_area_pct: pct(area), answered_pct: pct(answered) };
}

const results: any = { key: key.length, filed: pages.length, projects: all.length, at: new Date().toISOString(), methods: [], tokens: {} };
const match = await matchAll();
results.methods.push(score("match (free)", (e) => match.get(e.item)));
for (const t of [0.15, 0.25, 0.35]) {
  const sure = key.filter((e) => (match.get(e.item)?.margin ?? 0) >= t);
  const s = score(`match, clear wins only (margin ≥ ${t})`, (e) => ((match.get(e.item)?.margin ?? 0) >= t ? match.get(e.item) : undefined));
  results.methods.push({ ...s, note: `${sure.length} of ${key.length} saves were clear; the rest would go to a model` });
}
const save = () => { if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 1)); };
save(); // the free match is in, whatever happens to the models
for (const m of MODELS) {
  const { guesses, tokens } = await modelAll(m);
  results.tokens[m] = { ...tokens, per_save_input: Math.round(tokens.input / Math.max(1, key.length)), per_save_output: Math.round(tokens.output / Math.max(1, key.length)) };
  results.methods.push(score(m, (e) => guesses.get(e.item)));
  for (const t of [0.25, 0.35]) {
    const sent = key.filter((e) => (match.get(e.item)?.margin ?? 0) < t).length;
    results.methods.push({ ...score(`hybrid: match, else ${m} (margin < ${t})`, (e) => ((match.get(e.item)?.margin ?? 0) >= t ? match.get(e.item) : guesses.get(e.item))), sent_to_model_pct: Math.round((1000 * sent) / key.length) / 10 });
  }
  save();
}
console.table(results.methods);
console.log(JSON.stringify(results.tokens, null, 1));
save();
