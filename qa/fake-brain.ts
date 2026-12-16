// A stand-in for GBrain (the library server Recall files pages into), for UI tests: the same MCP tools
// (put_page, get_page, list_pages, query, search, add_tag, remove_tag, delete_page, whoami). Like GBrain, each page
// is also written as <slug>.md in its person's library folder (where Recall's project views read them).
// Search is plain word matching: no model needed.
//   bun qa/fake-brain.ts 4518 /tmp/recall-qa-xxxx      (the twin's RECALL_DATA)
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";

const port = Number(Bun.argv[2] ?? 4518);
const DATA = Bun.argv[3];
type Page = { slug: string; content: string; tags: string[]; created_at: string; updated_at: string };
const file = DATA ? join(DATA, "fake-brain.json") : "";
const sources: Record<string, Record<string, Page>> = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const persist = () => { if (file) writeFileSync(file, JSON.stringify(sources)); };
const mdPath = (source: string, slug: string) => join(DATA, source === "default" ? "library" : `libraries/${source}`, `${slug}.md`);
function mirror(source: string, slug: string, content?: string) {
  if (!DATA || !/^[a-z0-9][a-z0-9/_-]*$/i.test(slug) || slug.includes("..")) return;
  const p = mdPath(source, slug);
  if (content === undefined) { rmSync(p, { force: true }); return; }
  mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, content);
}

const fm = (c: string) => c.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
function meta(p: Page) {
  let y: any = {}; try { y = Bun.YAML.parse(fm(p.content)) ?? {}; } catch {}
  const body = p.content.replace(/^---[\s\S]*?\n---\n?/, "");
  const tags = [...new Set([...(Array.isArray(y.tags) ? y.tags.map(String) : []), ...p.tags])];
  return { slug: p.slug, title: String(y.title ?? p.slug), type: String(y.type ?? "note"), summary: body.match(/^> (.+)$/m)?.[1] ?? "", tags, created_at: p.created_at, updated_at: p.updated_at };
}
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
function hits(src: Record<string, Page>, q: string, limit: number) {
  const ws = words(q);
  return Object.values(src).map((p) => { const t = p.content.toLowerCase(); const score = ws.filter((w) => t.includes(w)).length; return { p, score }; })
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ p, score }) => ({ ...meta(p), chunk_text: p.content.replace(/^---[\s\S]*?\n---\n?/, "").slice(0, 240), score }));
}

function tool(name: string, a: any) {
  const src = (sources[a.source_id ?? "default"] ??= {});
  const now = new Date().toISOString();
  switch (name) {
    case "whoami": return { client: "qa", source: a.source_id };
    case "put_page": { const old = src[a.slug]; src[a.slug] = { slug: a.slug, content: String(a.content ?? ""), tags: old?.tags ?? [], created_at: old?.created_at ?? now, updated_at: now }; persist(); mirror(a.source_id ?? "default", a.slug, String(a.content ?? "")); return { slug: a.slug, ok: true }; }
    case "get_page": { const p = src[a.slug]; if (!p) throw new Error(`page not found: ${a.slug}`); return { ...meta(p), content: p.content }; }
    case "delete_page": delete src[a.slug]; persist(); mirror(a.source_id ?? "default", a.slug); return { ok: true };
    case "add_tag": { const p = src[a.slug]; if (!p) throw new Error(`page not found: ${a.slug}`); if (!p.tags.includes(a.tag)) p.tags.push(a.tag); persist(); return { ok: true }; }
    case "remove_tag": { const p = src[a.slug]; if (p) p.tags = p.tags.filter((t) => t !== a.tag); persist(); return { ok: true }; }
    case "list_pages": {
      let rows = Object.values(src).map(meta);
      if (a.slug_prefix) rows = rows.filter((r) => r.slug.startsWith(a.slug_prefix));
      if (a.tag) rows = rows.filter((r) => r.tags.includes(a.tag));
      if (a.type) rows = rows.filter((r) => r.type === a.type);
      const key = String(a.sort ?? "updated_desc"); const by = key.startsWith("created") ? "created_at" : "updated_at";
      rows.sort((x, y) => (key.endsWith("asc") ? 1 : -1) * x[by].localeCompare(y[by]));
      return rows.slice(0, a.limit ?? 100);
    }
    case "query": case "search": return hits(src, String(a.query ?? ""), a.limit ?? 10);
    default: throw new Error(`fake brain has no tool ${name}`);
  }
}

Bun.serve({
  port, hostname: "127.0.0.1",
  async fetch(req) {
    const m: any = await req.json().catch(() => ({}));
    try {
      if (m.method !== "tools/call") return Response.json({ jsonrpc: "2.0", id: m.id, result: {} });
      const out = tool(m.params?.name, m.params?.arguments ?? {});
      return Response.json({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(out) }] } });
    } catch (e: any) {
      return Response.json({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: String(e.message ?? e) }] } });
    }
  },
});
console.log(`fake brain on http://127.0.0.1:${port}`);
