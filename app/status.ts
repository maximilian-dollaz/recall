// GET /status on the public address: is this Recall healthy? For checks that run away from the server, with no key.
// It answers with yes/no and ages only. Never a name, a title, a count of anyone's saves, or an error's text,
// so there is nothing here that needs a key.
import { existsSync, readdirSync, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { CODE, DATA } from "./paths.ts";

const HOUR = 3600_000;
export type Status = { ok: boolean; version: string; library: boolean; disk: boolean; saves_moving: boolean; backup: "fresh" | "old" | "none"; checked: string };

// The version this process started with, not what a pull may have put on disk since.
const VERSION = (() => { try { return Bun.spawnSync(["git", "rev-parse", "--short=7", "HEAD"], { cwd: CODE }).stdout.toString().trim() || "unknown"; } catch { return "unknown"; } })();

/** A save that has waited over 6 hours to be filed: the sorting has stopped (no credit, a stuck job), not just busy. */
export function savesMoving(dirs: string[], now = Date.now()): boolean {
  return !dirs.some((d) => { try { return readdirSync(join(d, "inbox")).some((f) => f.endsWith(".json") && now - statSync(join(d, "inbox", f)).mtimeMs > 6 * HOUR); } catch { return false; } });
}
/** The cloud backup touches this file when a run finishes and checks out. */
export function backupAge(file = join(DATA, ".local/cloud-backup-ok"), now = Date.now()): Status["backup"] {
  if (!existsSync(file)) return "none";
  return now - statSync(file).mtimeMs < 36 * HOUR ? "fresh" : "old";
}

let last: { at: number; body: Promise<Status> } | null = null;
/** At most one real check a minute however often it is asked, so strangers can't make the server work. */
export function status(library: () => Promise<unknown>, dirs: () => Promise<string[]>, now = Date.now()): Promise<Status> {
  if (last && now - last.at < 60_000) return last.body;
  const body = (async (): Promise<Status> => {
    const alive = await Promise.race([library().then(() => true, () => false), Bun.sleep(8000).then(() => false)]);
    const disk = (() => { try { const s = statfsSync(DATA); return s.bavail / s.blocks > 0.1; } catch { return false; } })();
    const saves_moving = savesMoving(await dirs().catch(() => []), now);
    return { ok: alive && disk && saves_moving, version: VERSION, library: alive, disk, saves_moving, backup: backupAge(undefined, now), checked: new Date(now).toISOString() };
  })();
  last = { at: now, body };
  return body;
}
