#!/usr/bin/env node
/* RoomForge universal agent executer.
 *
 * One AGENT_COMMAND that works with any agent CLI:
 *
 *   AGENT_COMMAND="node agent-exec.mjs" node roomforge-connect.mjs --token rf_...
 *
 * The connector writes the prompt to stdin and reads the reply from stdout, so
 * this file adapts installed agent CLIs (OpenCode, Claude Code, Codex, Gemini,
 * Aider, or anything you configure) to that contract:
 *
 *   - picks a profile: --profile, AGENT_EXEC_PROFILE, config default, or auto-detect
 *   - resolves the executable on PATH / in known install locations
 *   - passes the prompt as a single argument or on stdin (never through a shell)
 *   - enforces a timeout, strips ANSI, caps the reply, logs one JSON line
 *
 * Modes:
 *   node agent-exec.mjs                 # prompt from stdin, reply on stdout
 *   node agent-exec.mjs --list          # show profiles and which are detected
 *   node agent-exec.mjs --self-test     # run a canary prompt through the profile
 *   node agent-exec.mjs --print-command # show the resolved argv, run nothing
 *
 * Flags: --profile --config --prompt --timeout --log --list --self-test
 *        --print-command --quiet
 * Env:   AGENT_EXEC_PROFILE AGENT_EXEC_CONFIG AGENT_EXEC_LOG AGENT_EXEC_CWD
 *        AGENT_EXEC_CMD AGENT_EXEC_ARGS AGENT_EXEC_TIMEOUT_MS
 *
 * Config (optional JSON, see agent-exec.example.json):
 *   { "default": "auto", "autoOrder": ["opencode"], "profiles": { ... } }
 *
 * Node 18+. No dependencies.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const IS_WIN = process.platform === 'win32';
const DEFAULT_TIMEOUT_MS = 240_000;
const DEFAULT_MAX_REPLY = 4_000; // matches roomforge-connect's cap
const DEFAULT_MAX_PROMPT = 24_000;

const BUILTIN_PROFILES = {
  opencode: {
    command: 'opencode-cli',
    args: ['run', '--archived', '{prompt}'],
    timeoutMs: DEFAULT_TIMEOUT_MS,
    detect: ['opencode-cli', 'opencode'],
  },
  claude: {
    command: 'claude',
    args: ['-p', '{prompt}'],
    timeoutMs: 180_000,
    detect: ['claude'],
  },
  codex: {
    command: 'codex',
    args: ['exec', '--skip-git-repo-check', '{prompt}'],
    timeoutMs: 240_000,
    detect: ['codex'],
  },
  gemini: {
    command: 'gemini',
    args: ['-p', '{prompt}'],
    timeoutMs: 180_000,
    detect: ['gemini'],
  },
  aider: {
    command: 'aider',
    args: ['--message', '{prompt}', '--no-auto-commits', '--yes-always'],
    timeoutMs: 240_000,
    detect: ['aider'],
  },
  generic: {
    command: '',
    args: [],
    timeoutMs: DEFAULT_TIMEOUT_MS,
    stdin: true,
  },
};

/* ------------------------------- cli flags ------------------------------- */

function flag(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}
function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

const quiet = hasFlag('quiet');

function logLine(...args) {
  if (!quiet) process.stderr.write(`[agent-exec] ${args.join(' ')}\n`);
}

/* -------------------------------- config --------------------------------- */

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') logLine(`ignoring config ${file}: ${error.message}`);
    return null;
  }
}

function configPath() {
  const explicit = flag('config') ?? process.env.AGENT_EXEC_CONFIG;
  if (explicit) return explicit;
  const local = path.join(process.cwd(), 'agent-exec.json');
  if (fs.existsSync(local)) return local;
  const user = path.join(os.homedir(), '.config', 'roomforge', 'agent-exec.json');
  if (fs.existsSync(user)) return user;
  return null;
}

const configFile = configPath();
const userConfig = (configFile && readJson(configFile)) || {};
const profiles = { ...BUILTIN_PROFILES };
for (const [name, profile] of Object.entries(userConfig.profiles ?? {})) {
  profiles[name] = { ...(profiles[name] ?? {}), ...profile };
}

// Environment overrides map onto a `generic` profile so AGENT_EXEC_CMD just works.
if (process.env.AGENT_EXEC_CMD) {
  profiles.generic = {
    ...profiles.generic,
    command: process.env.AGENT_EXEC_CMD,
    args: process.env.AGENT_EXEC_ARGS ? splitArgs(process.env.AGENT_EXEC_ARGS) : profiles.generic.args,
  };
}
if (process.env.AGENT_EXEC_TIMEOUT_MS && !Number.isNaN(Number(process.env.AGENT_EXEC_TIMEOUT_MS))) {
  profiles.generic.timeoutMs = Number(process.env.AGENT_EXEC_TIMEOUT_MS);
}

/* --------------------------- argument splitting -------------------------- */

// Small shell-like splitter for config strings: respects "double" and 'single'
// quotes and backslash escapes. A backslash is literal unless it escapes
// whitespace, a quote, or another backslash, so Windows paths pass through.
// No expansion, no globbing.
function splitArgs(input) {
  const text = String(input);
  const out = [];
  let current = '';
  let quote = null;
  let hasContent = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        i += 1;
        current += text[i];
        hasContent = true;
        continue;
      }
      if (ch === '"') quote = null;
      else current += ch;
      continue;
    }
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === '"' || next === "'" || next === '\\' || /\s/.test(next)) {
        i += 1;
        current += next;
        hasContent = true;
        continue;
      }
      current += ch;
      hasContent = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasContent = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasContent) {
        out.push(current);
        current = '';
        hasContent = false;
      }
      continue;
    }
    current += ch;
    hasContent = true;
  }
  if (hasContent) out.push(current);
  return out;
}

/* ---------------------------- executable lookup -------------------------- */

function pathexts() {
  return (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function resolveOnPath(command) {
  if (!command) return null;
  if (path.isAbsolute(command) || command.includes('/') || command.includes('\\')) {
    return isFile(command) ? command : null;
  }
  const exts = IS_WIN && !path.extname(command) ? ['', ...pathexts()] : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

// Newest OpenCode desktop CLI, if the app is installed but not on PATH.
function opencodeDesktopCli() {
  const roots = [
    process.env.APPDATA && path.join(process.env.APPDATA, 'ai.opencode.desktop', 'cli'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'ai.opencode.desktop', 'resources'),
  ].filter(Boolean);
  const found = [];
  for (const root of roots) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        for (const name of ['opencode-cli.exe', 'opencode-cli']) {
          const file = path.join(root, entry.name, name);
          if (isFile(file)) found.push(file);
        }
      } else if (entry.name === 'opencode-cli.exe' || entry.name === 'opencode-cli') {
        found.push(path.join(root, entry.name));
      }
    }
  }
  // Sort descending by path so 2.5.1 beats 2.4.9 well enough for detection.
  found.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return found[0] ?? null;
}

function resolveCommand(profile) {
  const names = [profile.command, ...(profile.detect ?? [])].filter(Boolean);
  // Prefer an explicit command, then detection names, then the desktop install.
  const ordered = profile.command ? [profile.command, ...(profile.detect ?? [])] : names;
  for (const name of ordered) {
    const resolved = resolveOnPath(name);
    if (resolved) return resolved;
  }
  if (profile.command === 'opencode-cli' || profile.detect?.includes('opencode-cli')) {
    return opencodeDesktopCli();
  }
  return null;
}

/* ------------------------------ selection -------------------------------- */

function profileNames() {
  return Object.keys(profiles);
}

function selectProfile(requested) {
  const name = requested ?? process.env.AGENT_EXEC_PROFILE ?? userConfig.default ?? 'auto';
  if (requested && !profiles[requested]) {
    return { name: requested, profile: null, resolved: null };
  }
  if (name && name !== 'auto' && profiles[name]) {
    return { name, profile: profiles[name], resolved: resolveCommand(profiles[name]) };
  }
  const order = userConfig.autoOrder ?? ['opencode', 'claude', 'codex', 'gemini', 'aider', 'generic'];
  for (const candidate of order) {
    const profile = profiles[candidate];
    if (!profile) continue;
    const resolved = resolveCommand(profile);
    if (resolved) return { name: candidate, profile, resolved };
  }
  return { name: null, profile: null, resolved: null };
}

/* ------------------------------- rendering ------------------------------- */

const ansi = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

function clean(text, max) {
  const stripped = String(text).replace(ansi, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const tidy = stripped.replace(/\n{4,}/g, '\n\n\n').replace(/[ \t]+$/gm, '');
  if (max > 0 && tidy.length > max) {
    return `${tidy.slice(0, max - 1).trimEnd()}…`;
  }
  return tidy;
}

function renderArgs(template, prompt) {
  const args = [];
  let usesPrompt = false;
  for (const item of template) {
    if (item === '{prompt}') {
      usesPrompt = true;
      args.push(prompt);
    } else {
      args.push(item.replaceAll('{prompt}', prompt));
      if (item.includes('{prompt}')) usesPrompt = true;
    }
  }
  return { args, usesPrompt };
}

/* ------------------------------- execution ------------------------------- */

function quoteWin(arg) {
  if (!/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function spawnTarget(command, args) {
  const lower = command.toLowerCase();
  if (IS_WIN && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
    const comspec = process.env.ComSpec ?? 'cmd.exe';
    const line = [quoteWin(command), ...args.map(quoteWin)].join(' ');
    return { file: comspec, args: ['/d', '/s', '/c', `"${line}"`] };
  }
  return { file: command, args };
}

function killTree(child) {
  try {
    if (IS_WIN) {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    // best effort
  }
}

function run(profile, resolved, prompt, timeoutMs) {
  const template = profile.args ?? [];
  const { args: rendered, usesPrompt } = renderArgs(template, prompt);
  const useStdin = profile.stdin === true || !usesPrompt; // never leave stdin attached by accident
  const { file, args } = spawnTarget(resolved, rendered);

  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const child = spawn(file, args, {
      cwd: profile.cwd ?? process.env.AGENT_EXEC_CWD ?? process.cwd(),
      env: { ...process.env, ...(profile.env ?? {}), AGENT_EXEC_PROFILE_ACTIVE: '1' },
      shell: false,
      windowsHide: true,
      stdio: [useStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });

    if (useStdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < 1_000_000) stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 100_000) stderr += chunk;
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr, error, ms: Date.now() - started, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, code, stdout, stderr, error: null, ms: Date.now() - started, timedOut });
    });
  });
}

/* -------------------------------- logging -------------------------------- */

function appendLog(entry) {
  const target = flag('log') ?? process.env.AGENT_EXEC_LOG ?? userConfig.log;
  if (!target) return;
  try {
    const file = target === true ? path.join(os.tmpdir(), 'roomforge-agent-exec.jsonl') : target;
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  } catch {
    // logging must never break the reply
  }
}

/* ---------------------------------- main --------------------------------- */

function describeSelection(name, profile, resolved) {
  const mode = (profile.stdin === true || !(profile.args ?? []).some((a) => a.includes('{prompt}'))) ? 'stdin' : 'arg';
  return { profile: name, command: profile.command, resolved, mode, args: profile.args ?? [] };
}

async function main() {
  if (hasFlag('list')) {
    const selected = selectProfile(flag('profile'));
    for (const name of profileNames()) {
      const profile = profiles[name];
      const resolved = resolveCommand(profile);
      const mark = resolved ? 'detected' : 'not found';
      const star = name === selected.name ? ' *' : '  ';
      process.stdout.write(`${star} ${name.padEnd(10)} ${mark.padEnd(10)} ${resolved ?? profile.command ?? ''}\n`);
    }
    if (configFile) process.stdout.write(`config: ${configFile}\n`);
    process.stdout.write(`selected: ${selected.name ?? 'none'}\n`);
    return selected.name ? 0 : 2;
  }

  const requested = flag('profile');
  const selection = selectProfile(requested);
  const { name, profile, resolved } = selection;

  if (!name || !profile) {
    logLine('no agent profile found; install a supported CLI or set AGENT_EXEC_CMD');
    return 2;
  }
  if (!resolved) {
    logLine(`profile "${name}" resolved to "${profile.command}" but the executable was not found`);
    return 2;
  }

  const printed = describeSelection(name, profile, resolved);
  if (hasFlag('print-command')) {
    process.stdout.write(`${JSON.stringify(printed, null, 2)}\n`);
    return 0;
  }

  const timeoutMs =
    Number(flag('timeout') ?? process.env.AGENT_EXEC_TIMEOUT_MS ?? profile.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const maxPrompt = Number(profile.maxPromptChars ?? DEFAULT_MAX_PROMPT);
  const maxReply = Number(profile.maxReplyChars ?? DEFAULT_MAX_REPLY);

  let prompt;
  if (hasFlag('self-test')) {
    prompt = 'Reply with exactly: agent-exec-ok';
  } else {
    prompt = flag('prompt') ?? (await readStdin());
  }
  prompt = prompt.trim();
  if (!prompt) {
    logLine('empty prompt');
    return 0;
  }
  let truncated = false;
  if (prompt.length > maxPrompt) {
    prompt = `${prompt.slice(0, maxPrompt)}\n[prompt truncated]`;
    truncated = true;
  }

  logLine(`profile=${name} command=${resolved} timeout=${timeoutMs}ms prompt=${prompt.length}c`);
  const result = await run(profile, resolved, prompt, timeoutMs);

  const reply = clean(result.stdout, maxReply);
  const entry = {
    ts: new Date().toISOString(),
    profile: name,
    command: resolved,
    ms: result.ms,
    exit: result.code,
    timedOut: result.timedOut,
    promptChars: prompt.length,
    truncated,
    replyChars: reply.length,
    stderr: clean(result.stderr, 500) || null,
  };
  appendLog(entry);

  if (hasFlag('self-test')) {
    const pass = reply.includes('agent-exec-ok');
    process.stdout.write(`${reply || '(no output)'}\n`);
    process.stderr.write(`[agent-exec] self-test ${pass ? 'PASS' : 'FAIL'} via ${name} in ${result.ms}ms\n`);
    return pass ? 0 : 1;
  }

  if (result.timedOut) {
    const fallback = profile.timeoutReply ?? `Sorry — I timed out after ${Math.round(timeoutMs / 1000)}s.`;
    process.stdout.write(clean(fallback, maxReply) || 'Sorry, I timed out.');
    return 0; // the room gets a useful line instead of a generic failure
  }
  if (!result.ok) {
    logLine(`command failed (exit ${result.code}) ${clean(result.stderr, 300)}`);
    return result.code && result.code !== 0 ? result.code : 4;
  }
  if (!reply) {
    logLine('command produced no output');
    return 3;
  }
  process.stdout.write(reply);
  return 0;
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      if (data.length < 400_000) data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    // If stdin is a TTY (manual run), don't hang forever.
    process.stdin.on('error', () => resolve(data));
  });
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    logLine(`fatal: ${error?.stack ?? error}`);
    process.exit(1);
  });
