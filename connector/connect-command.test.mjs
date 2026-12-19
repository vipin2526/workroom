/* Tests for AGENT_COMMAND parsing in the connect and wake connectors.
 *
 * `--print-command` prints the exact argv that would be spawned and exits before
 * any network call, so these run offline and never need a token.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const HERE = dirname(fileURLToPath(import.meta.url));

function printCommand(script, command) {
  const result = spawnSync(process.execPath, [join(HERE, script), '--print-command'], {
    cwd: HERE,
    env: {
      ...process.env,
      ROOMFORGE_TOKEN: 'rf_test_only',
      TRIGGER_SECRET: 'ts_test_only',
      AGENT_COMMAND: command,
    },
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

for (const script of ['roomforge-connect.mjs', 'roomforge-wake.mjs']) {
  test(`${script}: quoted values with spaces stay one argument`, () => {
    const argv = printCommand(script, 'node "C:\\Program Files\\agent\\cli.exe" --flag "a b" --x');
    assert.deepEqual(argv, ['node', 'C:\\Program Files\\agent\\cli.exe', '--flag', 'a b', '--x']);
  });

  test(`${script}: unquoted Windows paths keep their backslashes`, () => {
    const argv = printCommand(script, 'C:\\Users\\me\\bin\\agent.exe --workdir C:\\Users\\me\\work');
    assert.deepEqual(argv, ['C:\\Users\\me\\bin\\agent.exe', '--workdir', 'C:\\Users\\me\\work']);
  });

  test(`${script}: single quotes group too`, () => {
    const argv = printCommand(script, "node 'agent-exec.mjs' --profile 'claude code'");
    assert.deepEqual(argv, ['node', 'agent-exec.mjs', '--profile', 'claude code']);
  });
}
