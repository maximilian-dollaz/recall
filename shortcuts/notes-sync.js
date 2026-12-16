// Apple Notes into Recall, from a Mac, with nothing to install (macOS's own osascript runs it; launchd every 15 min).
// iCloud brings the iPhone's and iPad's notes to the Mac, so this covers them too.
//   osascript -l JavaScript notes-sync.js <folder>     <folder> holds config.json {"save": "<save address with key>"}
// The first run sends the past 90 days; every run after sends notes new or edited since. A note is sent once it has
// rested 30 minutes unchanged. A folder named "Private" and Recently Deleted are never read; locked notes are skipped.
// An edited note goes again with the same source ("apple-notes:<id>"), so Recall updates its page instead of adding one.
// State (what was sent, and when it last ran) is kept in <folder>/state.json. At most 25 notes a run.
ObjC.import("Foundation");
const FIRST_DAYS = 90, SETTLE_MIN = 30, CAP = 25, SKIP = ["Private", "Recently Deleted"];

function readFile(p) { const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null); return s.isNil() ? null : ObjC.unwrap(s); }
function writeFile(p, text) { $(text).writeToFileAtomicallyEncodingError(p, true, $.NSUTF8StringEncoding, null); }
const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

function htmlToText(html) {
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(html || "")
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<li\b[^>]*>/gi, "\u0001- ").replace(/<\/t[dh]>/gi, "\t")
    .replace(/<\/?(div|p|h[1-6]|li|tr|ul|ol|table|blockquote)\b[^>]*>/gi, "\u0001").replace(/\u0001+/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] || m)
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function run(argv) {
  const dir = argv[0], app = Application.currentApplication(); app.includeStandardAdditions = true;
  const cfg = JSON.parse(readFile(dir + "/config.json") || "{}");
  if (!cfg.save) return "No save address in " + dir + "/config.json";
  const statePath = dir + "/state.json", state = JSON.parse(readFile(statePath) || '{"sent":{}}'); state.sent = state.sent || {};
  const now = Date.now(), settled = now - (cfg.settle_min ?? SETTLE_MIN) * 60000;
  const from = Date.parse(state.last_sync || new Date(now - FIRST_DAYS * 864e5).toISOString());

  const N = Application("Notes"), all = N.notes;
  const ids = all.id(), names = all.name(), mods = all.modificationDate(), locks = all.passwordProtected();
  const skip = {}; for (const nm of SKIP) for (const f of N.folders.whose({ name: nm })()) for (const x of f.notes.id()) skip[x] = true;
  const due = [];
  for (let i = 0; i < ids.length; i++) {
    const t = mods[i].getTime();
    if (skip[ids[i]] || locks[i] || t < from || t > settled) continue;
    const m = mods[i].toISOString(); if (state.sent[ids[i]] && state.sent[ids[i]] >= m) continue;
    due.push({ id: ids[i], title: names[i] || "", modified: m });
  }
  due.sort((a, b) => a.modified < b.modified ? -1 : 1);
  const todo = due.slice(0, CAP), more = due.length > CAP;
  let sent = 0, error = "";
  for (const n of todo) {
    try {
      const text = htmlToText(N.notes.byId(n.id).body());
      if (text) {
        const title = n.title.trim() || text.split("\n")[0].slice(0, 80) || "Untitled note";
        const tmp = dir + "/sending.txt"; writeFile(tmp, "From Apple Notes: " + title + "\n\n" + text);
        const out = app.doShellScript("/usr/bin/curl -sS -m 60 -o /dev/null -w '%{http_code}' -F " + q("notes=<" + tmp) + " -F intake=1 -F " + q("source=apple-notes:" + n.id) + (cfg.who ? " -F " + q("who=" + cfg.who) : "") + " " + q(cfg.save));
        if (out.trim() !== "200") throw new Error("Recall answered " + out.trim());
        sent++;
      }
      state.sent[n.id] = n.modified;
      if (more) state.last_sync = n.modified; // the cap cut the list: carry on from here next time
      writeFile(statePath, JSON.stringify(state));
    } catch (e) { error = String(e.message || e).slice(0, 200); break; }
  }
  // The clock moves only to the settle line, so a note still being written is picked up once it rests.
  if (!more && !error) { state.last_sync = new Date(settled).toISOString(); writeFile(statePath, JSON.stringify(state)); }
  return new Date().toISOString() + " " + sent + " note(s) saved to Recall" + (more ? ", more next run" : "") + (error ? ". Stopped: " + error : "");
}
