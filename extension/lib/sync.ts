/**
 * Optional cloud sync (off by default).
 *
 * Protocol (see backend/app/routers/sync.py):
 *   POST {syncUrl}/api/v1/sync   Authorization: Bearer <token>
 *   body     { cursor: number | null, changes: SavedWord[] }
 *   response { cursor: number, changes: SavedWord[], has_more: boolean }
 *
 * Conflicts resolve last-write-wins on `updated_at`, keyed by word (two devices
 * can save the same word independently with different ids). Deletions travel
 * as tombstones (`deleted_at`).
 */
import { db, getMeta, setMeta, type VocabDB } from "./db";
import type { ExtensionSettings, SavedWord } from "./types";

const META_CURSOR = "sync.cursor";
const META_LAST_PUSHED = "sync.lastPushedAt";
const META_LAST_RESULT = "sync.lastResult";
const PUSH_BATCH = 500; // must be <= backend MAX_CHANGES_PER_REQUEST
const MAX_ROUNDS = 50; // safety valve against a misbehaving server

export interface SyncResult {
  ok: boolean;
  pushed: number;
  pulled: number;
  error?: string;
  at: string;
}

/** Apply remote rows locally with last-write-wins. Returns how many rows changed. */
export async function mergeRemote(remote: SavedWord[], database: VocabDB = db): Promise<number> {
  let changed = 0;
  await database.transaction("rw", database.words, async () => {
    for (const r of remote) {
      const local = await database.words.where("word").equals(r.word).first();
      // Skip if local is newer, or it's the echo of our own write (same id + time).
      // On an exact tie with a different id, adopt the server's id so devices converge.
      if (local && (local.updated_at > r.updated_at || (local.updated_at === r.updated_at && local.id === r.id))) {
        continue;
      }
      if (local && local.id !== r.id) await database.words.delete(local.id);
      await database.words.put(r);
      changed++;
    }
  });
  return changed;
}

export async function syncNow(
  settings: Pick<ExtensionSettings, "syncEnabled" | "syncUrl" | "syncToken">,
  opts: { database?: VocabDB; fetchImpl?: typeof fetch } = {}
): Promise<SyncResult> {
  const database = opts.database ?? db;
  const doFetch = opts.fetchImpl ?? fetch;
  const at = new Date().toISOString();

  if (!settings.syncEnabled) return { ok: false, pushed: 0, pulled: 0, error: "Sync is disabled", at };
  if (!settings.syncToken) return { ok: false, pushed: 0, pulled: 0, error: "Missing sync token", at };

  let url: URL;
  try {
    url = new URL("/api/v1/sync", settings.syncUrl);
  } catch {
    return { ok: false, pushed: 0, pulled: 0, error: "Invalid sync URL", at };
  }

  // Record the start time *before* reading changes, so edits made during the
  // request are picked up by the next sync rather than lost.
  const startedAt = at;
  const lastPushed = (await getMeta(META_LAST_PUSHED, database)) ?? "";
  const cursorRaw = await getMeta(META_CURSOR, database);
  const changes = await database.words.where("updated_at").above(lastPushed).toArray();

  let result: SyncResult;
  try {
    let cursor: number | null = cursorRaw ? Number(cursorRaw) : null;
    let pending = changes;
    let pushed = 0;
    let pulled = 0;
    let error: string | undefined;

    // Push in batches and keep pulling while the server reports more pages.
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const batch = pending.slice(0, PUSH_BATCH);
      pending = pending.slice(PUSH_BATCH);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const resp = await doFetch(url.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.syncToken}`
        },
        body: JSON.stringify({ cursor, changes: batch }),
        signal: controller.signal
      }).finally(() => clearTimeout(timer));

      if (!resp.ok) {
        error = resp.status === 401 ? "Sync token rejected" : `Sync server HTTP ${resp.status}`;
        break;
      }
      const body = (await resp.json()) as { cursor: number; changes: SavedWord[]; has_more?: boolean };
      pulled += await mergeRemote(body.changes ?? [], database);
      pushed += batch.length;
      cursor = body.cursor;
      await setMeta(META_CURSOR, String(cursor), database);
      if (pending.length === 0 && !body.has_more) break;
    }

    if (!error && pending.length === 0) {
      await setMeta(META_LAST_PUSHED, startedAt, database);
    }
    result = { ok: !error, pushed, pulled, error, at };
  } catch (err) {
    result = {
      ok: false,
      pushed: 0,
      pulled: 0,
      error: err instanceof Error ? err.message : "Sync failed",
      at
    };
  }

  await setMeta(META_LAST_RESULT, JSON.stringify(result), database);
  return result;
}

export async function getLastSyncResult(database: VocabDB = db): Promise<SyncResult | null> {
  const raw = await getMeta(META_LAST_RESULT, database);
  return raw ? (JSON.parse(raw) as SyncResult) : null;
}

/** Forget sync state, e.g. after switching servers/accounts. */
export async function resetSyncState(database: VocabDB = db): Promise<void> {
  await database.meta.bulkDelete([META_CURSOR, META_LAST_PUSHED, META_LAST_RESULT]);
}
