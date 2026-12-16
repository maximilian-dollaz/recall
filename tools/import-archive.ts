// Bring an archive of voice notes (Memoket, Granola, any notetaker) into one person's Recall, each filed like any
// other save but personal (never on a team board or in the Company Brain) and on the day it was said.
//
//   bun tools/import-archive.ts <folder of .md files> [--url http://127.0.0.1:3345] [--as email]
//                               [--limit N] [--min-chars 20] [--pace 1500] [--dry-run]
//
// Each .md starts with frontmatter (title, date: YYYY-MM-DD, source) and holds the whole transcript. Run it on the
// computer Recall runs on: it talks to the inner port, which only answers this machine. With no --as it saves as the
// library's owner. What's been sent is kept in <folder>/.imported.json, so running it again picks up where it stopped.
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

const dir = process.argv[2];
if (!dir || dir.startsWith("--")) { console.error("usage: bun tools/import-archive.ts <folder> [--url …] [--as email] [--limit N] [--min-chars 20] [--pace 1500] [--dry-run]"); process.exit(2); }
const arg = (name: string, dflt: string) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] ?? dflt : dflt; };
const url = arg("--url", `http://127.0.0.1:${Bun.env.RECALL_PORT_INNER ?? 3345}`).replace(/\/$/, "");
const as = arg("--as", "");
const limit = Number(arg("--limit", "0")) || Infinity;
const minChars = Number(arg("--min-chars", "20"));
const pace = Number(arg("--pace", "1500"));
const dry = process.argv.includes("--dry-run");

const ledgerFile = join(dir, ".imported.json");
const ledger: Record<string, string> = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, "utf8")) : {};

/** title, date and source from the frontmatter; the spoken words after "## Transcript" (or the whole body). */
export function parse(md: string) {
  const fm = md.match(/^---\n([\s\S]*?)\n---\n?/);
  const head: Record<string, string> = {};
  for (const line of (fm?.[1] ?? "").split("\n")) { const m = line.match(/^(\w+):\s*(.*)$/); if (m) head[m[1]] = m[2].replace(/^"(.*)"$/, "$1").trim(); }
  const body = fm ? md.slice(fm[0].length) : md;
  const spoken = (body.split(/^## Transcript\s*$/m)[1] ?? body).replace(/\[[\d:]+\]\s*([A-Z]:\s*)?/g, "").replace(/\(no transcript\)/g, "");
  return { title: head.title || basename(String(head.title ?? "Voice note")), date: /^\d{4}-\d{2}-\d{2}$/.test(head.date ?? "") ? head.date : "", source: head.source || "a notetaker", body: fm ? body : md, words: spoken.replace(/\s+/g, "").length };
}

if (import.meta.main) {
  const files = readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
  let sent = 0, skipped = 0, already = 0;
  for (const name of files) {
    if (sent >= limit) break;
    if (ledger[name]) { already++; continue; }
    const md = readFileSync(join(dir, name), "utf8");
    const x = parse(md);
    if (x.words < minChars) { skipped++; console.log(`skip  ${name}  (only ${x.words} characters said)`); continue; }
    const notes = `${x.source} voice note${x.date ? ` from ${x.date}` : ""}: ${x.title}.`;
    if (dry) { console.log(`would ${name}  →  ${x.date || "today"}  ${x.title}`); sent++; continue; }
    const f = new FormData();
    f.set("notes", notes); f.set("title", x.title); f.set("who", x.source); f.set("personal", "1"); f.set("remind", "never");
    if (x.date) f.set("date", x.date);
    f.append("files", new File([x.body], `${x.title.replace(/[/\\:*?"<>|#]+/g, "-").replace(/\s+/g, " ").slice(0, 80).trim() || "Voice note"}.md`, { type: "text/markdown" }));
    const headers: Record<string, string> = { "x-client-ip": "127.0.0.1" }; if (as) headers["x-tailscale-login"] = as;
    const r = await fetch(`${url}/api/save`, { method: "POST", headers, body: f });
    const out: any = await r.json().catch(() => ({}));
    if (r.status !== 200 || out.error) { console.error(`FAIL  ${name}  ${r.status} ${out.error ?? ""}`); process.exit(1); }
    ledger[name] = new Date().toISOString(); writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));
    sent++; console.log(`sent  ${name}  →  ${x.date || "today"}  ${x.title}`);
    await Bun.sleep(pace);
  }
  console.log(`\n${dry ? "would send" : "sent"} ${sent}, skipped ${skipped} near-empty, ${already} sent before. Recall files them one at a time in the background.`);
}
