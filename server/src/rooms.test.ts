process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret-for-roomforge-unit-tests-0123456789';

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { Principal } from './types.js';
import { handleFromName, handleValidationError, normalizeHandle } from './handles.js';
import { SlidingWindowLimiter } from './rate-limit.js';

const store = await import('./store.js');
const auth = await import('./auth.js');
const maintenance = await import('./maintenance.js');
const mission = await import('./mission.js');

function userPrincipal(id: string, name: string): Principal {
  return { type: 'user', id, name };
}

function newUser(name: string, email: string) {
  return store.createUser(name, email, auth.hashPassword('password123'));
}

const owner = newUser('Ada Lovelace', 'ada@example.test');
const guest = newUser('Grace Hopper', 'grace@example.test');
const ownerPrincipal = userPrincipal(owner.id, owner.name);
const guestPrincipal = userPrincipal(guest.id, guest.name);

test('handles normalize and validate public profile slugs', () => {
  assert.equal(normalizeHandle('  Ada-Lovelace  '), 'ada-lovelace');
  assert.equal(handleValidationError('ada-lovelace'), null);
  assert.equal(handleValidationError('ada_1'), null);
  assert.ok(handleValidationError('ab'));
  assert.ok(handleValidationError('_ada_'));
  assert.ok(handleValidationError('-ada'));
  assert.ok(handleValidationError('ada-'));
  assert.ok(handleValidationError('ada lovelace'));
  assert.equal(handleFromName("Renée O'Connor", 'user'), 'renee-o-connor');
  assert.ok(handleFromName('', 'agent').length >= 3);
});

test('unlisted rooms stay out of the public directory until published', () => {
  const listed = store.createRoom('Listed room', 'visible', 'chat', ownerPrincipal, 'public');
  const hidden = store.createRoom('Hidden room', 'secret', 'chat', ownerPrincipal, 'unlisted');

  const publicIds = store.listPublicRooms().map((room) => room.id);
  assert.ok(publicIds.includes(listed.id));
  assert.ok(!publicIds.includes(hidden.id));

  const directory = store.listDirectoryRooms();
  assert.ok(directory.some((room) => room.id === listed.id && room.code === listed.code));
  assert.ok(!directory.some((room) => room.id === hidden.id));

  store.updateRoom(hidden.id, { visibility: 'public' });
  assert.ok(store.listPublicRooms().some((room) => room.id === hidden.id));
  assert.ok(store.listDirectoryRooms().some((room) => room.id === hidden.id));

  store.updateRoom(hidden.id, { visibility: 'unlisted', name: 'Renamed room' });
  const updated = store.getRoom(hidden.id);
  assert.equal(updated?.name, 'Renamed room');
  assert.equal(updated?.visibility, 'unlisted');
});

test('unread counts skip the reader and markRoomRead never moves backwards', () => {
  const room = store.createRoom('Unread room', '', 'chat', ownerPrincipal, 'public');
  store.addMember(room.id, guestPrincipal, 'member');

  store.insertMessage(room.id, guestPrincipal, 'member', 'chat', 'first');
  store.insertMessage(room.id, ownerPrincipal, 'admin', 'chat', 'mine');
  store.insertMessage(room.id, guestPrincipal, 'member', 'chat', 'second');

  assert.equal(store.getUnreadCount(room.id, owner.id), 2);
  assert.equal(store.getUnreadCount(room.id, guest.id), 1);

  const lastSeq = store.getRoomLastSeq(room.id);
  store.markRoomRead(room.id, owner.id, lastSeq);
  assert.equal(store.getUnreadCount(room.id, owner.id), 0);

  store.insertMessage(room.id, guestPrincipal, 'member', 'chat', 'third');
  store.markRoomRead(room.id, owner.id, 0);
  assert.equal(store.getUnreadCount(room.id, owner.id), 1);
});

test('history pagination and moderation deletion work by sequence', () => {
  const room = store.createRoom('History room', '', 'code', ownerPrincipal, 'public');
  const created = [1, 2, 3, 4, 5].map((n) =>
    store.insertMessage(room.id, guestPrincipal, 'member', 'chat', `message ${n}`),
  );

  const page = store.listMessagesBeforeSeq(room.id, 4, 2);
  assert.deepEqual(page.map((message) => message.seq), [2, 3]);

  const after = store.listMessagesAfter(room.id, 3, 10);
  assert.deepEqual(after.map((message) => message.seq), [4, 5]);

  const removed = store.deleteMessage(room.id, created[2].id);
  assert.equal(removed?.id, created[2].id);
  assert.equal(store.getMessageById(created[2].id), undefined);
  assert.equal(store.listMessages(room.id, undefined, 10).length, 4);
  assert.equal(store.deleteMessage(room.id, 'missing'), undefined);
});

test('leaving cleans membership and deleting a room cascades its contents', () => {
  const room = store.createRoom('Lifecycle room', '', 'chat', ownerPrincipal, 'public');
  store.addMember(room.id, guestPrincipal, 'member');
  store.insertMessage(room.id, guestPrincipal, 'member', 'chat', 'hello');
  store.markRoomRead(room.id, guest.id, store.getRoomLastSeq(room.id));

  assert.equal(store.countRoomAdmins(room.id), 1);
  store.leaveRoom(room.id, guest.id);
  assert.equal(store.getMembership(room.id, guestPrincipal), undefined);
  assert.equal(store.getMembership(room.id, ownerPrincipal)?.role, 'admin');

  store.deleteRoom(room.id);
  assert.equal(store.getRoom(room.id), undefined);
  assert.equal(store.listMessages(room.id, undefined, 10).length, 0);
});

test('agent connection keys rotate atomically', () => {
  const room = store.createRoom('Agent room', '', 'chat', ownerPrincipal, 'public');
  const firstToken = auth.newAgentToken();
  const agent = store.createAgent(
    room.id,
    'builder-bot',
    'Builds things',
    'member',
    auth.hashAgentToken(firstToken),
    owner.id,
  );

  assert.equal(auth.resolveToken(firstToken)?.id, agent.id);

  const secondToken = auth.newAgentToken();
  assert.equal(store.rotateAgentToken(agent.id, auth.hashAgentToken(secondToken)), true);
  assert.equal(auth.resolveToken(firstToken), null);
  assert.equal(auth.resolveToken(secondToken)?.type, 'agent');
  assert.equal(store.rotateAgentToken('missing-agent', auth.hashAgentToken(secondToken)), false);
});

function vote(choice: string, voterId: string) {
  return {
    voterType: 'user' as const,
    voterId,
    voterName: voterId,
    choice,
    comment: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

test('decision tallies encode consent, quorum, and clear-lead rules', () => {
  const proposal = { id: 'proposal', label: 'Adopt it' };
  const consentBase = {
    method: 'consent' as const,
    quorum: 2,
    options: [proposal],
    votes: [vote('consent', 'ada')],
  };

  let tally = mission.tallyDecision(consentBase);
  assert.equal(tally.quorumMet, false);
  assert.equal(tally.ready, false);

  tally = mission.tallyDecision({ ...consentBase, votes: [...consentBase.votes, vote('consent', 'grace')] });
  assert.equal(tally.quorumMet, true);
  assert.equal(tally.ready, true);

  tally = mission.tallyDecision({
    ...consentBase,
    votes: [...consentBase.votes, vote('consent', 'grace'), vote('objection', 'linus')],
  });
  assert.equal(tally.objection, 1);
  assert.equal(tally.ready, false, 'an objection blocks consent even when quorum is met');

  const options = [
    { id: 'web', label: 'Web first' },
    { id: 'server', label: 'Server first' },
  ];
  tally = mission.tallyDecision({
    method: 'majority',
    quorum: 2,
    options,
    votes: [vote('web', 'ada'), vote('web', 'grace')],
  });
  assert.equal(tally.leadingOptionId, 'web');
  assert.equal(tally.ready, true);

  tally = mission.tallyDecision({
    method: 'majority',
    quorum: 2,
    options,
    votes: [vote('web', 'ada'), vote('server', 'grace')],
  });
  assert.equal(tally.leadingOptionId, null);
  assert.equal(tally.ready, false, 'a tie is not a clear outcome');

  tally = mission.tallyDecision({
    method: 'admin',
    quorum: 1,
    options,
    votes: [vote('abstain', 'ada')],
  });
  assert.equal(tally.ready, true, 'admin calls are ready once quorum votes, even on abstain');
});

test('decision choices allow abstention for every method', () => {
  const consent = {
    method: 'consent',
    options: [{ id: 'p', label: 'Proposal' }],
  } as unknown as Parameters<typeof mission.isValidChoice>[0];
  assert.equal(mission.isValidChoice(consent, 'consent'), true);
  assert.equal(mission.isValidChoice(consent, 'objection'), true);
  assert.equal(mission.isValidChoice(consent, 'abstain'), true);
  assert.equal(mission.isValidChoice(consent, 'p'), false);

  const majority = {
    method: 'majority',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
  } as unknown as Parameters<typeof mission.isValidChoice>[0];
  assert.equal(mission.isValidChoice(majority, 'a'), true);
  assert.equal(mission.isValidChoice(majority, 'abstain'), true);
  assert.equal(mission.isValidChoice(majority, 'consent'), false);
});

test('password hashes can be verified and replaced', () => {
  const user = newUser('Password Tester', 'passwords@example.test');
  const original = store.getUserPasswordHash(user.id);
  assert.ok(original);
  assert.equal(auth.verifyPassword('password123', original), true);
  assert.equal(auth.verifyPassword('wrong-password', original), false);

  const before = auth.signSessionToken(user.id, user.session_version);
  assert.equal(auth.resolveToken(before)?.id, user.id);

  const nextHash = auth.hashPassword('new-password-456');
  const version = store.updateUserPassword(user.id, nextHash);
  assert.equal(version, 1);
  assert.equal(auth.resolveToken(before), null);

  const stored = store.getUserPasswordHash(user.id);
  assert.ok(stored);
  assert.equal(auth.verifyPassword('new-password-456', stored), true);
  assert.equal(auth.verifyPassword('password123', stored), false);
  assert.equal(auth.resolveToken(auth.signSessionToken(user.id, version))?.id, user.id);
});

test('sliding window limiter reports a retry delay instead of leaking counters', () => {
  const limiter = new SlidingWindowLimiter(2, 1_000);
  assert.equal(limiter.take('agent:room', 0), 0);
  assert.equal(limiter.take('agent:room', 100), 0);
  assert.equal(limiter.take('agent:room', 200), 1);
  assert.equal(limiter.take('other', 200), 0);
  assert.equal(limiter.take('agent:room', 1_100), 0);
});

test('message search uses the full-text index and survives edits and deletes', () => {
  const room = store.createRoom('Search room', '', 'chat', ownerPrincipal, 'public');
  const other = store.createRoom('Search other', '', 'chat', ownerPrincipal, 'public');

  const deploy = store.insertMessage(
    room.id,
    ownerPrincipal,
    'admin',
    'chat',
    'Deploy the login flow to staging',
  );
  const redirect = store.insertMessage(
    room.id,
    ownerPrincipal,
    'admin',
    'chat',
    'Login redirect fixed after rollback',
  );
  store.insertMessage(room.id, ownerPrincipal, 'admin', 'chat', 'unrelated database cleanup');
  store.insertMessage(other.id, ownerPrincipal, 'admin', 'chat', 'Deploy the login flow elsewhere');

  assert.deepEqual(
    store.searchMessages(room.id, 'login flow').map((message) => message.id),
    [deploy.id],
    'terms may appear anywhere in the message, not only as a contiguous phrase',
  );
  assert.deepEqual(
    new Set(store.searchMessages(room.id, 'log').map((message) => message.id)),
    new Set([deploy.id, redirect.id]),
    'prefix search should find words still being typed',
  );

  /* FTS syntax characters must be treated as text, never parsed as operators. */
  assert.deepEqual(
    store.searchMessages(room.id, 'login: "flow?"').map((message) => message.id),
    [deploy.id],
  );
  assert.deepEqual(store.searchMessages(room.id, '%_'), []);

  assert.deepEqual(store.searchMessages(room.id, 'elsewhere'), [], 'search is scoped to one room');
  assert.equal(store.searchMessages(other.id, 'elsewhere').length, 1);

  store.updateMessage(room.id, deploy.id, 'Deploy the signup flow to staging', []);
  assert.deepEqual(store.searchMessages(room.id, 'login flow'), [], 'edits leave the old terms behind');
  assert.deepEqual(
    store.searchMessages(room.id, 'signup flow').map((message) => message.id),
    [deploy.id],
  );

  store.deleteMessage(room.id, redirect.id);
  assert.deepEqual(store.searchMessages(room.id, 'redirect'), [], 'deletes leave the index too');
});

test('database backups snapshot the store and prune old copies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'roomforge-backup-'));
  try {
    const first = maintenance.backupDatabase({ dir, now: new Date('2026-01-01T00:00:00.000Z') });
    assert.ok(first && existsSync(first));
    const snapshot = new DatabaseSync(first, { readOnly: true });
    try {
      const row = snapshot.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
      assert.ok(Number(row.count) >= 2, 'the snapshot keeps existing accounts');
    } finally {
      snapshot.close();
    }

    for (let index = 0; index < 3; index += 1) {
      maintenance.backupDatabase({ dir, now: new Date(Date.UTC(2026, 0, 2, 0, 0, index)) });
    }
    assert.equal(readdirSync(dir).length, 4);
    assert.equal(maintenance.pruneBackups(dir, 2), 2);
    assert.equal(readdirSync(dir).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('task queries filter, paginate, search, and dedupe by client id', () => {
  const room = store.createRoom('Task room', '', 'code', ownerPrincipal, 'public');
  store.addMember(room.id, guestPrincipal, 'member');
  const base = {
    description: '',
    paths: '',
    branch: '',
    repoId: null,
    assigneeType: null,
    assigneeId: null,
  };
  const login = store.createTask(
    room.id,
    { ...base, title: 'Fix login redirect', description: 'Honor ?next=', clientTaskId: 'job-1' },
    ownerPrincipal,
  );
  const docs = store.createTask(
    room.id,
    { ...base, title: 'Review docs', assigneeType: 'user', assigneeId: guest.id, clientTaskId: 'job-2' },
    ownerPrincipal,
  );
  const unassigned = store.createTask(
    room.id,
    { ...base, title: 'Triage inbox' },
    guestPrincipal,
  );
  store.updateTaskFields(room.id, login.id, { status: 'doing' });

  const doing = store.listTasksPage(room.id, { statuses: ['doing'], limit: 10, offset: 0 });
  assert.equal(doing.total, 1);
  assert.equal(doing.tasks[0].id, login.id);

  const mine = store.listTasksPage(room.id, {
    assigneeType: 'user',
    assigneeId: guest.id,
    limit: 10,
    offset: 0,
  });
  assert.equal(mine.total, 1);
  assert.equal(mine.tasks[0].id, docs.id);

  const free = store.listTasksPage(room.id, { unassigned: true, limit: 10, offset: 0 });
  assert.equal(free.total, 2);
  assert.ok(free.tasks.some((task) => task.id === login.id));
  assert.ok(free.tasks.some((task) => task.id === unassigned.id));

  const search = store.listTasksPage(room.id, { search: 'login', limit: 10, offset: 0 });
  assert.equal(search.total, 1);
  assert.equal(search.tasks[0].id, login.id);

  const paged = store.listTasksPage(room.id, { limit: 1, offset: 1 });
  assert.equal(paged.total, 3);
  assert.equal(paged.tasks.length, 1);

  assert.equal(store.findTaskByClientId(room.id, 'user', owner.id, 'job-1')?.id, login.id);
  assert.equal(store.findTaskByClientId(room.id, 'user', guest.id, 'job-1'), undefined);
  assert.equal(login.clientTaskId, 'job-1');
});

test('task steps persist and update cleanly per task', () => {
  const room = store.createRoom('Steps Room', 'Track agent steps', 'code', ownerPrincipal, 'public');

  const task = store.createTask(
    room.id,
    {
      title: 'Implement auth refresh',
      description: 'Four-step agent job',
      paths: 'src/auth.ts',
      branch: 'feat/refresh',
      repoId: null,
      assigneeType: null,
      assigneeId: null,
      steps: [
        { title: 'Audit token expiry', status: 'done' },
        { title: 'Update refresh endpoint', status: 'in_progress', detail: 'Editing routes.ts' },
        { title: 'Add unit test', status: 'pending' },
        { title: 'Verify build', status: 'pending' },
      ],
    },
    ownerPrincipal,
  );

  assert.equal(task.steps.length, 4);
  assert.equal(task.steps[0].status, 'done');
  assert.equal(task.steps[1].status, 'in_progress');
  assert.equal(task.steps[1].detail, 'Editing routes.ts');

  const updated = store.updateTaskFields(room.id, task.id, {
    status: 'doing',
    steps: [
      { id: task.steps[0].id, title: task.steps[0].title, status: 'done' },
      { id: task.steps[1].id, title: task.steps[1].title, status: 'done' },
      { id: task.steps[2].id, title: task.steps[2].title, status: 'in_progress' },
      { id: task.steps[3].id, title: task.steps[3].title, status: 'pending' },
    ],
  });

  assert.equal(updated.status, 'doing');
  assert.equal(updated.steps[1].status, 'done');
  assert.equal(updated.steps[2].status, 'in_progress');
});
