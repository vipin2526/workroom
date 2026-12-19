/* Tests for the universal agent adapter (agent-exec.mjs).
 *
 * These run the real CLI in a temp directory with stub "agents", so they cover
 * the parts that matter in production: argv splitting, stdin delivery, quoting,
 * ANSI stripping, reply caps, timeouts, exit codes, and profile selection.
 *
 * Run with: node --test agent-exec.test.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const HERE = dirname(fileURLToPath(import.meta.url));
const AGENT_EXEC = join(HERE, 'agent-exec.mjs');

const tempDir = mkdtempSync(join(tmpdir(), 'roomforge-agent-exec-test-'));
test.after(() => rmSync(tempDir, { recursive: true, force: true }));

const noConfig = join(tempDir, 'none.json');

function stub(name, source) {
  const file = join(tempDir, name);
  writeFileSync(file, source, 'utf8');
  return file;
}

const stdinEcho = stub(
  'stdin-echo.mjs',
  "let data='';process.stdin.setEncoding('utf8');" +
    "process.stdin.on('data',(c)=>data+=c);" +
    "process.stdin.on('end',()=>process.stdout.write('echo:'+data.trim()));",
);

const argvEcho = stub('argv-echo.mjs', 'process.stdout.write(process.argv[2] ?? "");');

const ansiReply = stub('ansi.mjs', "process.stdout.write('\\u001b[31mred\\u001b[0m\\n');");

const slowReply = stub('slow.mjs', "setTimeout(()=>process.stdout.write('late'), 10000);");

const failReply = stub('fail.mjs', "process.stderr.write('boom');process.exit(7);");

const okReply = stub('ok.mjs', 'process.stdout.write("agent-exec-ok");');

function run(args, { env = {}, input = '', quiet = true } = {}) {
  return spawnSync(
    process.execPath,
    [AGENT_EXEC, ...(quiet ? ['--quiet'] : []), '--config', noConfig, ...args],
    {
      cwd: tempDir,
      env: { ...process.env, ...env },
      input,
      encoding: 'utf8',
      timeout: 20_000,
    },
  );
}

function configFor(profiles) {
  const file = join(tempDir, `config-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify({ profiles }), 'utf8');
  return file;
}

test('delivers the prompt on stdin and prints stdout', () => {
  const result = run(['--profile', 'generic'], {
    env: { AGENT_EXEC_CMD: process.execPath, AGENT_EXEC_ARGS: `"${stdinEcho}"` },
    input: 'hello room',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'echo:hello room');
});

test('renders {prompt} as one argument and preserves spaces and Windows paths', () => {
  const config = configFor({
    fake: { command: process.execPath, args: [argvEcho, '{prompt}'] },
  });
  const prompt = 'C:\\Program Files\\a b\\file.txt';
  const result = spawnSync(
    process.execPath,
    [AGENT_EXEC, '--quiet', '--config', config, '--profile', 'fake'],
    { cwd: tempDir, input: prompt, encoding: 'utf8', timeout: 20_000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, prompt);
});

test('strips ANSI escape codes from the reply', () => {
  const config = configFor({
    ansi: { command: process.execPath, args: [ansiReply] },
  });
  const result = spawnSync(process.execPath, [AGENT_EXEC, '--quiet', '--config', config, '--profile', 'ansi'], {
    cwd: tempDir,
    input: 'hi',
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'red');
});

test('caps the reply at maxReplyChars with an ellipsis', () => {
  const config = configFor({
    capped: { command: process.execPath, args: [argvEcho, '{prompt}'], maxReplyChars: 10 },
  });
  const result = spawnSync(
    process.execPath,
    [AGENT_EXEC, '--quiet', '--config', config, '--profile', 'capped'],
    { cwd: tempDir, input: 'abcdefghijklmnop', encoding: 'utf8', timeout: 20_000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.length, 10);
  assert.ok(result.stdout.endsWith('…'), result.stdout);
});

test('returns a useful line instead of hanging when the agent times out', () => {
  const config = configFor({
    slow: { command: process.execPath, args: [slowReply], timeoutMs: 250 },
  });
  const result = spawnSync(process.execPath, [AGENT_EXEC, '--quiet', '--config', config, '--profile', 'slow'], {
    cwd: tempDir,
    input: 'hi',
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /timed out/);
});

test('propagates the agent exit code and keeps stdout clean on failure', () => {
  const config = configFor({
    fail: { command: process.execPath, args: [failReply] },
  });
  const result = spawnSync(process.execPath, [AGENT_EXEC, '--quiet', '--config', config, '--profile', 'fail'], {
    cwd: tempDir,
    input: 'hi',
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 7);
  assert.equal(result.stdout, '');
});

test('self-test passes only when the agent echoes the canary', () => {
  const config = configFor({
    ok: { command: process.execPath, args: [okReply] },
  });
  const result = spawnSync(
    process.execPath,
    [AGENT_EXEC, '--quiet', '--config', config, '--profile', 'ok', '--self-test'],
    { cwd: tempDir, encoding: 'utf8', timeout: 20_000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'agent-exec-ok');
});

test('an unknown profile exits with a clear code', () => {
  const result = run(['--profile', 'does-not-exist', '--print-command'], { quiet: false });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no agent profile found/);
});

test('an empty prompt is a no-op success', () => {
  const result = run(['--profile', 'generic'], {
    env: { AGENT_EXEC_CMD: process.execPath, AGENT_EXEC_ARGS: `"${stdinEcho}"` },
    input: '   ',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});
