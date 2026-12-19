import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, dbFile } from './db.js';
import * as store from './store.js';

const here = dirname(fileURLToPath(import.meta.url));
const DAY_MS = 24 * 60 * 60 * 1000;

function positiveNumber(raw: string | undefined, fallback: number, minimum: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= minimum ? value : fallback;
}

const intervalMs = positiveNumber(process.env.MAINTENANCE_INTERVAL_MS, DAY_MS, 250);
const triggerRetentionDays = positiveNumber(process.env.TRIGGER_EVENT_RETENTION_DAYS, 7, 1);
const joinRequestTtlDays = positiveNumber(process.env.JOIN_REQUEST_TTL_DAYS, 7, 1);

/* Backups are on by default for file-backed databases. Set BACKUP_INTERVAL_MS=0
 * to disable them, BACKUP_KEEP to change retention, BACKUP_DIR to move them. */
const backupIntervalMs =
  process.env.BACKUP_INTERVAL_MS === '0'
    ? Number.POSITIVE_INFINITY
    : positiveNumber(process.env.BACKUP_INTERVAL_MS, DAY_MS, 60_000);
const backupKeep = positiveNumber(process.env.BACKUP_KEEP, 7, 1);
const defaultBackupDir = resolve(process.env.BACKUP_DIR ?? resolve(here, '../backups'));
let lastBackupAt = Date.now();

export interface BackupOptions {
  dir?: string;
  now?: Date;
}

/* VACUUM INTO produces a consistent snapshot even while the server is writing;
 * it never mutates the live database. */
export function backupDatabase(options: BackupOptions = {}): string | null {
  const dir = options.dir ?? defaultBackupDir;
  if (dbFile === ':memory:' && !options.dir) return null;

  mkdirSync(dir, { recursive: true });
  const stamp = (options.now ?? new Date()).toISOString().replace(/[:.]/g, '-');
  let target = join(dir, `roomforge-${stamp}.db`);
  for (let suffix = 2; existsSync(target); suffix += 1) {
    target = join(dir, `roomforge-${stamp}-${suffix}.db`);
  }
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  return target;
}

export function pruneBackups(dir = defaultBackupDir, keep = backupKeep): number {
  if (!existsSync(dir)) return 0;
  const files = readdirSync(dir)
    .filter((name) => /^roomforge-.*\.db$/.test(name))
    .map((name) => ({ name, modified: statSync(join(dir, name)).mtimeMs }))
    .sort((left, right) => right.modified - left.modified);

  let removed = 0;
  for (const file of files.slice(keep)) {
    try {
      unlinkSync(join(dir, file.name));
      removed += 1;
    } catch {
      /* another process may have pruned the file first */
    }
  }
  return removed;
}

function runBackup(): void {
  if (Date.now() - lastBackupAt < backupIntervalMs) return;
  lastBackupAt = Date.now();
  try {
    const target = backupDatabase();
    if (!target) return;
    const pruned = pruneBackups();
    console.log(JSON.stringify({ level: 'info', msg: 'backup.created', target, pruned }));
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'backup.failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

function runMaintenance(): void {
  const now = Date.now();
  try {
    const triggerEventsPruned = store.pruneTriggerEvents(
      new Date(now - triggerRetentionDays * DAY_MS).toISOString(),
    );
    const joinRequestsExpired = store.expireStaleJoinRequests(
      new Date(now - joinRequestTtlDays * DAY_MS).toISOString(),
    );
    if (triggerEventsPruned || joinRequestsExpired) {
      console.log(
        JSON.stringify({
          level: 'info',
          msg: 'maintenance',
          triggerEventsPruned,
          joinRequestsExpired,
        }),
      );
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'maintenance.failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  runBackup();
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startMaintenance(): void {
  if (timer) return;
  runMaintenance();
  timer = setInterval(runMaintenance, intervalMs);
  timer.unref();
}

export function stopMaintenance(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
