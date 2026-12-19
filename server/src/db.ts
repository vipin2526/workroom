import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { handleFromName } from './handles.js';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(here, '../data');
mkdirSync(dataDir, { recursive: true });

export const dbFile = process.env.DB_PATH ?? resolve(dataDir, 'roomforge.db');
export const db = new DatabaseSync(dbFile);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    handle TEXT,
    headline TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    show_rooms INTEGER NOT NULL DEFAULT 1,
    avatar TEXT,
    session_version INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL CHECK (mode IN ('chat', 'code')),
    code TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0,
    visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted')),
    parent_room_id TEXT
  );

  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_by_type TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    handle TEXT,
    headline TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    capabilities TEXT NOT NULL DEFAULT '',
    avatar TEXT,
    delivery_mode TEXT NOT NULL DEFAULT 'socket',
    trigger_url TEXT,
    trigger_secret_enc TEXT,
    last_socket_at TEXT,
    wake_state TEXT,
    waking_since TEXT
  );

  CREATE TABLE IF NOT EXISTS room_members (
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    principal_type TEXT NOT NULL CHECK (principal_type IN ('user', 'agent')),
    principal_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
    joined_at TEXT NOT NULL,
    PRIMARY KEY (room_id, principal_type, principal_id)
  );

  CREATE TABLE IF NOT EXISTS room_reads (
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_seq INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (room_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS room_repos (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    branch TEXT NOT NULL DEFAULT 'main',
    added_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    sender_type TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('chat', 'instruction', 'suggestion')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    seq INTEGER,
    mentions TEXT,
    client_message_id TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    repo_id TEXT REFERENCES room_repos(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    paths TEXT NOT NULL DEFAULT '',
    branch TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'review', 'done')),
    assignee_type TEXT,
    assignee_id TEXT,
    created_by_type TEXT NOT NULL,
    created_by_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    client_task_id TEXT,
    steps_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    summary TEXT NOT NULL,
    actor_type TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    data TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS missions (
    room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    objective TEXT NOT NULL DEFAULT '',
    success_criteria TEXT NOT NULL DEFAULT '',
    constraints TEXT NOT NULL DEFAULT '',
    phase TEXT NOT NULL DEFAULT 'frame'
      CHECK (phase IN ('frame', 'explore', 'decide', 'build', 'review', 'shipped')),
    decision_mode TEXT NOT NULL DEFAULT 'consent'
      CHECK (decision_mode IN ('admin', 'consent', 'majority', 'quorum')),
    quorum INTEGER NOT NULL DEFAULT 2,
    created_by_type TEXT NOT NULL DEFAULT 'user',
    created_by_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mission_questions (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open'
      CHECK (status IN ('open', 'resolved', 'parked')),
    owner_type TEXT,
    owner_id TEXT,
    owner_name TEXT,
    created_by_type TEXT NOT NULL,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    resolution TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL
      CHECK (method IN ('admin', 'consent', 'majority', 'quorum')),
    quorum INTEGER NOT NULL DEFAULT 2,
    status TEXT NOT NULL DEFAULT 'open'
      CHECK (status IN ('open', 'decided', 'withdrawn')),
    options TEXT NOT NULL,
    due_at TEXT,
    created_by_type TEXT NOT NULL,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    decided_option_id TEXT,
    decided_option_label TEXT,
    rationale TEXT NOT NULL DEFAULT '',
    decided_by_type TEXT,
    decided_by_id TEXT,
    decided_by_name TEXT,
    decided_at TEXT
  );

  CREATE TABLE IF NOT EXISTS decision_votes (
    decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
    voter_type TEXT NOT NULL,
    voter_id TEXT NOT NULL,
    voter_name TEXT NOT NULL,
    choice TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (decision_id, voter_type, voter_id)
  );

  CREATE TABLE IF NOT EXISTS decision_dependencies (
    decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
    depends_on_decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
    depends_on_room_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (decision_id, depends_on_decision_id)
  );

  CREATE TABLE IF NOT EXISTS room_join_requests (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('user', 'agent')),
    request_key TEXT NOT NULL UNIQUE,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
    agent_id TEXT,
    agent_token TEXT,
    decided_by TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    delivery_mode TEXT NOT NULL DEFAULT 'socket',
    trigger_url TEXT,
    trigger_secret_enc TEXT,
    trigger_secret_returned INTEGER NOT NULL DEFAULT 0,
    agent_token_returned INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS trigger_events (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    delivered_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_join_requests_room ON room_join_requests(room_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_join_requests_user ON room_join_requests(room_id, user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_tasks_room ON tasks(room_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_activity_room ON activity(room_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_members_principal ON room_members(principal_type, principal_id);
  CREATE INDEX IF NOT EXISTS idx_trigger_events_due ON trigger_events(status, next_attempt_at);
  CREATE INDEX IF NOT EXISTS idx_trigger_events_agent ON trigger_events(agent_id, room_id, status);
  CREATE INDEX IF NOT EXISTS idx_questions_room ON mission_questions(room_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_decisions_room ON decisions(room_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_decision_votes_decision ON decision_votes(decision_id);
  CREATE INDEX IF NOT EXISTS idx_decision_deps_target ON decision_dependencies(depends_on_decision_id);
`);

/* Additive migrations for databases created before wake/trigger support. */
function hasColumn(table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some((row) => row.name === column);
}

function addColumn(table: string, column: string, definition: string): void {
  if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

addColumn('rooms', 'last_seq', 'INTEGER NOT NULL DEFAULT 0');
addColumn('rooms', 'visibility', "TEXT NOT NULL DEFAULT 'public'");
addColumn('rooms', 'parent_room_id', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_rooms_parent ON rooms(parent_room_id)');
addColumn('agents', 'delivery_mode', "TEXT NOT NULL DEFAULT 'socket'");
addColumn('agents', 'trigger_url', 'TEXT');
addColumn('agents', 'trigger_secret_enc', 'TEXT');
addColumn('agents', 'last_socket_at', 'TEXT');
addColumn('agents', 'wake_state', 'TEXT');
addColumn('agents', 'waking_since', 'TEXT');
addColumn('room_join_requests', 'delivery_mode', "TEXT NOT NULL DEFAULT 'socket'");
addColumn('room_join_requests', 'trigger_url', 'TEXT');
addColumn('room_join_requests', 'trigger_secret_enc', 'TEXT');
addColumn('room_join_requests', 'trigger_secret_returned', 'INTEGER NOT NULL DEFAULT 0');
addColumn('room_join_requests', 'agent_token_returned', 'INTEGER NOT NULL DEFAULT 0');
addColumn('messages', 'seq', 'INTEGER');
addColumn('messages', 'mentions', 'TEXT');
addColumn('messages', 'client_message_id', 'TEXT');
addColumn('messages', 'edited_at', 'TEXT');

addColumn('users', 'handle', 'TEXT');
addColumn('users', 'avatar', 'TEXT');
addColumn('users', 'session_version', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'headline', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'bio', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'location', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'website', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'show_rooms', 'INTEGER NOT NULL DEFAULT 1');
addColumn('agents', 'handle', 'TEXT');
addColumn('agents', 'avatar', 'TEXT');
addColumn('agents', 'headline', "TEXT NOT NULL DEFAULT ''");
addColumn('agents', 'bio', "TEXT NOT NULL DEFAULT ''");
addColumn('agents', 'website', "TEXT NOT NULL DEFAULT ''");
addColumn('agents', 'capabilities', "TEXT NOT NULL DEFAULT ''");
addColumn('agents', 'created_by_type', "TEXT NOT NULL DEFAULT 'user'");
addColumn('tasks', 'client_task_id', 'TEXT');
addColumn('tasks', 'steps_json', "TEXT NOT NULL DEFAULT '[]'");

db.exec(`
  UPDATE agents SET headline = description
  WHERE headline = '' AND description <> '';

  UPDATE users
  SET avatar = printf('avatar-%02d', 1 + abs(random() % 30))
  WHERE avatar IS NULL;

  UPDATE agents
  SET avatar = printf('avatar-%02d', 1 + abs(random() % 30))
  WHERE avatar IS NULL;
`);

/* Handles are public identifiers, so existing accounts and agents get a stable
 * slug before the unique indexes are created. */
function backfillHandles(): void {
  const tables = [
    { table: 'users', fallback: 'user' as const },
    { table: 'agents', fallback: 'agent' as const },
  ];
  const records: { table: string; id: string; name: string; handle: string | null }[] = [];
  for (const { table } of tables) {
    const rows = db.prepare(`SELECT id, name, handle FROM ${table}`).all() as {
      id: string;
      name: string;
      handle: string | null;
    }[];
    for (const row of rows) records.push({ table, ...row });
  }

  const taken = new Set(
    records
      .map((record) => record.handle?.trim().toLowerCase())
      .filter((handle): handle is string => Boolean(handle)),
  );

  const assign = db.prepare('UPDATE users SET handle = ? WHERE id = ?');
  const assignAgent = db.prepare('UPDATE agents SET handle = ? WHERE id = ?');
  for (const record of records) {
    if (record.handle?.trim()) continue;
    const base = handleFromName(record.name, record.table === 'users' ? 'user' : 'agent');
    let candidate = base;
    let suffix = 2;
    while (taken.has(candidate)) {
      const tail = `-${suffix}`;
      candidate = `${base.slice(0, 30 - tail.length)}${tail}`;
      suffix += 1;
    }
    taken.add(candidate);
    (record.table === 'users' ? assign : assignAgent).run(candidate, record.id);
  }
}

backfillHandles();

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client
    ON messages(room_id, sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_messages_room_seq ON messages(room_id, seq);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client
    ON tasks(room_id, created_by_type, created_by_id, client_task_id)
    WHERE client_task_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(room_id, assignee_type, assignee_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_handle ON users(handle COLLATE NOCASE)
    WHERE handle IS NOT NULL AND handle <> '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_handle ON agents(handle COLLATE NOCASE)
    WHERE handle IS NOT NULL AND handle <> '';
`);

/* Full-text search over message content. The FTS index is an external-content
 * table: it stores only terms, while the message text stays in `messages`.
 * Triggers keep it in sync across inserts, edits, and deletes. */
const hadMessageFts = Boolean(
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'").get(),
);
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    content,
    content='messages',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2'
  );

  CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
  END;

  CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  END;

  CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF content ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
  END;
`);

/* First run on an existing database: index everything already stored. */
if (!hadMessageFts) db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')");

/* Every room has a mission from the moment it exists, including rooms created
 * before the mission layer. A blank brief is itself a useful early signal: the
 * room is still framing the problem. */
db.exec(`
  INSERT OR IGNORE INTO missions
    (room_id, objective, success_criteria, constraints, phase, decision_mode, quorum,
     created_by_type, created_by_id, created_at, updated_at)
  SELECT id, '', '', '', 'frame', 'consent', 2, 'user', created_by, created_at, created_at
  FROM rooms
`);

/* Backfill sequence numbers so existing rooms can catch up with after_seq. */
const unsequenced = db
  .prepare(
    'SELECT id, room_id FROM messages WHERE seq IS NULL OR seq = 0 ORDER BY room_id, created_at, rowid',
  )
  .all() as { id: string; room_id: string }[];
if (unsequenced.length) {
  const counters = new Map<string, number>();
  const maxRows = db
    .prepare('SELECT room_id, MAX(seq) AS max_seq FROM messages GROUP BY room_id')
    .all() as { room_id: string; max_seq: number | null }[];
  for (const row of maxRows) counters.set(row.room_id, Number(row.max_seq ?? 0));
  db.exec('BEGIN');
  try {
    const assign = db.prepare('UPDATE messages SET seq = ? WHERE id = ?');
    for (const row of unsequenced) {
      const next = (counters.get(row.room_id) ?? 0) + 1;
      counters.set(row.room_id, next);
      assign.run(next, row.id);
    }
    const setLast = db.prepare('UPDATE rooms SET last_seq = ? WHERE id = ?');
    for (const [roomId, last] of counters) setLast.run(last, roomId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/* Keep last_seq at least as high as the highest seq actually stored. */
db.exec(`
  UPDATE rooms
  SET last_seq = MAX(last_seq, COALESCE((SELECT MAX(seq) FROM messages WHERE messages.room_id = rooms.id), 0))
  WHERE last_seq < COALESCE((SELECT MAX(seq) FROM messages WHERE messages.room_id = rooms.id), 0)
`);

export function isDbHealthy(): boolean {
  try {
    db.prepare('SELECT 1').get();
    return true;
  } catch {
    return false;
  }
}

export function closeDb(): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // checkpoint is best-effort during shutdown
  }
  try {
    db.close();
  } catch {
    // already closed
  }
}
