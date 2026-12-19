#!/usr/bin/env node
/**
 * Independent browser verification harness for RoomForge's 3D Real Mode.
 *
 * Launches headless Chrome, drives it over CDP (no Playwright), signs in,
 * enters Real Mode with the isometric 3D renderer, captures every lobby,
 * measures FPS, proves keyboard movement, and falls back to the 2D renderer.
 *
 * Usage (dev servers already running):
 *   node web/scripts/verify-real3d.mjs
 *
 * Exit code 0 = pass, 1 = failure. Artifacts land in os.tmpdir().
 * This file is verification-only and must not be imported by app code.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';

const WebSocket = (await import('file:///C:/Users/balra/Desktop/roomforge/node_modules/ws/index.js')).default;

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const QA_EMAIL = 'qa.realmode+3011@example.com';
const QA_PASSWORD = 'QaPassword!2026';
const ROOM_CODE = 'pfb2a';

const VIEWPORT = { width: 1500, height: 940 };
const LOBBIES = ['Main HQ', 'Engineering Studio', 'Skyline Lounge', 'Focus Sanctuary'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function findFreePort(start) {
  for (let port = start; port < start + 50; port += 1) {
    const free = await new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.once('listening', () => server.close(() => resolve(true)));
      server.listen(port, '127.0.0.1');
    });
    if (free) return port;
  }
  throw new Error('No free debugging port found');
}

async function fetchJson(url, timeoutMs = 8000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return response.json();
}

/** Minimal CDP client over the repo's ws package. */
class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
        else resolve(message.result ?? {});
        return;
      }
      if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) {
          try {
            listener(message.params ?? {});
          } catch {
            // listener errors must not break the protocol
          }
        }
      }
    });
  }

  static connect(url) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { perMessageDeflate: false });
      socket.once('open', () => resolve(new CdpClient(socket)));
      socket.once('error', reject);
    });
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(listener);
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }), (error) => {
        if (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // already closed
    }
  }
}

class Harness {
  constructor(artifactsDir) {
    this.artifactsDir = artifactsDir;
    this.cdp = null;
    this.chrome = null;
    this.profileDir = null;
    this.port = null;
    this.exceptions = [];
    this.consoleErrors = [];
    this.screenshots = [];
    this.fps = null;
    this.movement = null;
    this.checks = [];
  }

  /** Record a check and print it immediately. */
  check(name, ok, detail = '') {
    this.checks.push({ name, ok, detail });
    const suffix = detail ? ` — ${detail}` : '';
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${suffix}`);
  }

  async launchChrome() {
    this.profileDir = await mkdtemp(path.join(tmpdir(), 'roomforge-real3d-profile-'));
    this.port = await findFreePort(9340);
    const args = [
      '--headless=new',
      `--user-data-dir=${this.profileDir}`,
      `--remote-debugging-port=${this.port}`,
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      'about:blank',
    ];
    this.chrome = spawn(CHROME_PATH, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    this.chrome.stderr.on('data', () => {});

    let target = null;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && !target) {
      await sleep(250);
      try {
        const list = await fetchJson(`http://127.0.0.1:${this.port}/json/list`, 2000);
        target = list.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl) ?? null;
      } catch {
        // Chrome is still booting
      }
    }
    if (!target) throw new Error('Chrome did not expose a debuggable page target');

    this.cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    this.cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails ?? {};
      const text =
        details.exception?.description ??
        details.text ??
        'Unknown exception';
      this.exceptions.push(text);
    });
    this.cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error') return;
      const text = (params.args ?? [])
        .map((arg) => arg.value ?? arg.description ?? arg.unserializableValue ?? arg.type)
        .join(' ');
      this.consoleErrors.push(text);
    });

    await this.cdp.send('Page.enable');
    await this.cdp.send('Runtime.enable');
    await this.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Real Mode + 3D must be on before the React app reads localStorage.
    await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try {
        localStorage.setItem('rf_workspace_mode', 'real');
        localStorage.setItem('rf_real_renderer', '3d');
      } catch (error) { /* opaque origin */ }`,
    });
  }

  async evaluate(expression, options = {}) {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
      ...options,
    });
    if (result.exceptionDetails) {
      const description =
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`Page evaluation failed: ${description}`);
    }
    return result.result?.value;
  }

  async waitFor(label, expression, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(`(() => { try { return !!(${expression}); } catch (error) { return false; } })()`)) {
          return;
        }
      } catch (error) {
        lastError = error;
      }
      await sleep(150);
    }
    throw new Error(`Timed out waiting for ${label}${lastError ? ` (last error: ${lastError.message})` : ''}`);
  }

  async settleFrames() {
    await this.evaluate(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120))))',
    );
  }

  async screenshot(name) {
    await this.settleFrames();
    const result = await this.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(this.artifactsDir, `${name}.png`);
    await writeFile(file, Buffer.from(result.data, 'base64'));
    this.screenshots.push(file);
    return file;
  }

  async signIn() {
    await this.cdp.send('Page.navigate', {
      url: `${WEB_ORIGIN}/login?next=${encodeURIComponent(`/room/${ROOM_CODE}`)}`,
    });
    await this.waitFor('login form', "document.querySelector('input[type=\"email\"]')", 20000);

    await this.evaluate("document.querySelector('input[type=\"email\"]').focus()");
    await this.cdp.send('Input.insertText', { text: QA_EMAIL });
    await this.evaluate("document.querySelector('input[type=\"password\"]').focus()");
    await this.cdp.send('Input.insertText', { text: QA_PASSWORD });
    await this.evaluate("document.querySelector('form button[type=\"submit\"]').click()");

    try {
      await this.waitFor('room route after sign-in', "location.pathname.startsWith('/room/')", 20000);
      return 'seeded QA account';
    } catch {
      // Fallback: register a fresh user and room through the same-origin API.
      const code = await this.evaluate(`(async () => {
        const email = 'verify.real3d+' + Date.now() + '@example.com';
        const register = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Real3D Verifier', email, password: 'VerifyPass!2026' }),
        });
        if (!register.ok) throw new Error('register failed: ' + register.status);
        const session = await register.json();
        localStorage.setItem('roomforge.session', JSON.stringify(session));
        const created = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Real3D Verify Room', topic: 'automated verification', mode: 'chat' }),
        });
        if (!created.ok) throw new Error('room create failed: ' + created.status);
        const payload = await created.json();
        return payload.room.code;
      })()`);
      await this.cdp.send('Page.navigate', { url: `${WEB_ORIGIN}/room/${code}` });
      await this.waitFor('room route after fallback sign-up', "location.pathname.startsWith('/room/')", 20000);
      return `fresh account (room ${code})`;
    }
  }

  async enterRealMode() {
    await this.waitFor('2D/3D HUD toggle', "document.querySelector('[title=\"Switch to 2D top-down view\"]')", 30000);
    await this.waitFor('3D canvas wrapper', "document.querySelector('.rm-canvas-3d canvas')", 30000);
    await this.waitFor('window.__rfScene', 'window.__rfScene', 20000);
  }

  async clickLobby(name) {
    const clicked = await this.evaluate(`(() => {
      const pill = Array.from(document.querySelectorAll('.rm-lobby-pill'))
        .find((candidate) => candidate.textContent.trim() === ${JSON.stringify(name)});
      if (!pill) return false;
      pill.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`Lobby pill not found: ${name}`);
    await this.waitFor(
      `active lobby ${name}`,
      `Array.from(document.querySelectorAll('.rm-lobby-pill.is-active')).some((pill) => pill.textContent.trim() === ${JSON.stringify(name)})`,
      10000,
    );
    await sleep(450);
    await this.waitFor('3D canvas after lobby switch', "document.querySelector('.rm-canvas-3d canvas')", 10000);
  }

  async measureFps(durationMs = 3000) {
    const result = await this.evaluate(`new Promise((resolve) => {
      let frames = 0;
      let started = 0;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        const elapsed = performance.now() - started;
        resolve({ frames, elapsedMs: elapsed, fps: elapsed > 0 ? (frames / elapsed) * 1000 : 0 });
      };
      const tick = (now) => {
        if (!started) started = now;
        frames += 1;
        if (now - started >= ${durationMs}) finish();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      setTimeout(finish, ${durationMs + 3000});
    })`);
    if (!result || !Number.isFinite(result.fps)) throw new Error('FPS probe returned no result');
    return result;
  }

  /** Avatar torsos are capsule meshes; with a real avatar layer there can be many. */
  capsulePositions() {
    return this.evaluate(`(() => {
      const scene = window.__rfScene;
      if (!scene) return [];
      const positions = [];
      scene.traverse((object) => {
        if (object.isMesh && object.geometry && object.geometry.type === 'CapsuleGeometry') {
          object.updateWorldMatrix(true, false);
          const matrix = object.matrixWorld.elements;
          positions.push({ x: matrix[12], y: matrix[13], z: matrix[14] });
        }
      });
      return positions;
    })()`);
  }

  async holdKey(code, key, virtualKeyCode, durationMs) {
    await this.evaluate('document.activeElement && document.activeElement.blur()');
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      modifiers: 0,
      code,
      key,
      windowsVirtualKeyCode: virtualKeyCode,
      nativeVirtualKeyCode: virtualKeyCode,
    });
    await sleep(durationMs);
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      modifiers: 0,
      code,
      key,
      windowsVirtualKeyCode: virtualKeyCode,
      nativeVirtualKeyCode: virtualKeyCode,
    });
    await sleep(250);
  }

  async switchTo2D() {
    const clicked = await this.evaluate(`(() => {
      const toggle = document.querySelector('[title="Switch to 2D top-down view"]');
      if (!toggle) return false;
      toggle.click();
      return true;
    })()`);
    if (!clicked) throw new Error('2D toggle button not found');
    await this.waitFor('2D canvas', "document.querySelector('canvas.rm-canvas') && !document.querySelector('.rm-canvas-3d')", 15000);
  }

  async dumpConsole() {
    const file = path.join(this.artifactsDir, 'console.log');
    const lines = [
      'RoomForge Real Mode 3D verification console capture',
      `exceptions (${this.exceptions.length}):`,
      ...this.exceptions.map((entry) => `  ${entry}`),
      `console.error (${this.consoleErrors.length}):`,
      ...this.consoleErrors.map((entry) => `  ${entry}`),
    ];
    await writeFile(file, lines.join('\n'));
    return file;
  }

  async close() {
    this.cdp?.close();
    if (this.chrome && this.chrome.exitCode === null) {
      const exited = new Promise((resolve) => this.chrome.once('exit', resolve));
      this.chrome.kill();
      await Promise.race([exited, sleep(3000)]);
    }
    if (this.profileDir) {
      // Chrome can still hold the profile briefly after exit on Windows.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await rm(this.profileDir, { recursive: true, force: true });
          break;
        } catch {
          await sleep(300);
        }
      }
    }
  }
}

function isIgnoredNoise(text) {
  return /deprecated/i.test(text) || /THREE\./i.test(text);
}

async function runAttempt(attempt) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const artifactsDir = path.join(tmpdir(), `roomforge-real3d-${stamp}${attempt > 1 ? '-retry' : ''}`);
  await mkdir(artifactsDir, { recursive: true });

  const harness = new Harness(artifactsDir);
  console.log(`Attempt ${attempt} — artifacts: ${artifactsDir}`);
  console.log('');

  let failure = null;
  try {
    await harness.launchChrome();
    harness.check('headless Chrome launched over CDP', true, `port ${harness.port}`);

    const sessionLabel = await harness.signIn();
    harness.check('signed in', true, sessionLabel);

    await harness.enterRealMode();
    harness.check('Real Mode entered with 3D renderer', true, '.rm-canvas-3d canvas mounted');

    await sleep(4000);
    const sceneStats = await harness.evaluate(`(() => {
      let meshes = 0;
      window.__rfScene.traverse((object) => {
        if (object.isMesh) meshes += 1;
      });
      const renderer = window.__rfRenderer;
      return {
        meshes,
        calls: renderer ? renderer.info.render.calls : -1,
        triangles: renderer ? renderer.info.render.triangles : -1,
      };
    })()`);
    harness.meshCount = sceneStats.meshes;
    harness.drawCalls = sceneStats.calls;
    // Static scenery is baked into merged meshes, so the scene stays small
    // while still containing the whole lobby.
    harness.check(
      'baked 3D scene stays batched',
      sceneStats.meshes > 0 && sceneStats.meshes <= 160,
      `${sceneStats.meshes} meshes`,
    );
    harness.check(
      'draw calls under budget',
      sceneStats.calls > 0 && sceneStats.calls <= 250,
      `${sceneStats.calls} draw calls, ${sceneStats.triangles} triangles`,
    );

    const labelInfo = await harness.evaluate(`(() => {
      const layer = document.querySelector('.rm-canvas-3d ~ .rm-3d-labels')
        || document.querySelector('.rm-3d-labels');
      if (!layer) return { exists: false, labels: [] };
      const labels = Array.from(layer.querySelectorAll('div'))
        .map((node) => node.textContent.trim())
        .filter(Boolean);
      return { exists: true, labels: Array.from(new Set(labels)) };
    })()`);
    harness.labelInfo = labelInfo;
    harness.check(
      'avatar label layer',
      labelInfo.exists && labelInfo.labels.length > 0,
      labelInfo.exists
        ? `${labelInfo.labels.length} label(s): ${labelInfo.labels.join(' | ')}`
        : 'layer missing',
    );

    for (const [index, lobby] of LOBBIES.entries()) {
      await harness.clickLobby(lobby);
      const file = await harness.screenshot(`${String(index + 1).padStart(2, '0')}-${slug(lobby)}`);
      harness.check(`lobby capture: ${lobby}`, true, path.basename(file));
    }

    // Return to Main HQ for stable FPS and movement measurements.
    await harness.clickLobby('Main HQ');
    await sleep(500);

    harness.fps = await harness.measureFps(3000);
    harness.check(
      'FPS measured (~3s)',
      harness.fps.fps > 0,
      `${harness.fps.fps.toFixed(1)} fps (${harness.fps.frames} frames in ${Math.round(harness.fps.elapsedMs)} ms)`,
    );

    const before = await harness.capsulePositions();
    if (before.length === 0) throw new Error('No avatar capsule (CapsuleGeometry) found in window.__rfScene');
    await harness.holdKey('KeyD', 'd', 68, 1000);
    const after = await harness.capsulePositions();
    if (after.length === 0) throw new Error('Avatar capsules disappeared after keyboard movement');
    // Only the local avatar moves; pick the capsule with the largest x delta.
    let bestIndex = 0;
    let bestDelta = -Infinity;
    for (let index = 0; index < before.length; index += 1) {
      const delta = (after[index]?.x ?? before[index].x) - before[index].x;
      if (delta > bestDelta) {
        bestDelta = delta;
        bestIndex = index;
      }
    }
    harness.movement = {
      before: before[bestIndex],
      after: after[bestIndex],
      deltaX: bestDelta,
      capsuleCount: before.length,
    };
    harness.check(
      'keyboard movement (KeyD held ~1s)',
      harness.movement.deltaX > 1,
      `${before.length} capsule(s); x ${before[bestIndex].x.toFixed(2)} -> ${after[bestIndex].x.toFixed(2)} (+${bestDelta.toFixed(2)})`,
    );

    await harness.switchTo2D();
    const fallback = await harness.screenshot('05-2d-fallback');
    harness.check('2D renderer fallback', true, path.basename(fallback));

    const exceptions = harness.exceptions;
    const consoleErrors = harness.consoleErrors.filter((entry) => !isIgnoredNoise(entry));
    harness.check(
      'no uncaught console exceptions',
      exceptions.length === 0,
      exceptions.length === 0 ? '0 exceptions' : `${exceptions.length} exception(s)`,
    );
    harness.check(
      'no unexpected console.error output',
      consoleErrors.length === 0,
      consoleErrors.length === 0 ? '0 errors' : `${consoleErrors.length} error(s)`,
    );
  } catch (error) {
    failure = error;
    harness.check(`harness step failed: ${error.message}`, false);
    try {
      await harness.screenshot('failure');
    } catch {
      // screenshot may be impossible if the page is gone
    }
  }

  const consoleFile = await harness.dumpConsole().catch(() => null);
  await harness.close();
  return { harness, failure, artifactsDir, consoleFile, attempt };
}

/** HMR reloads and browser races are worth one clean retry; product failures are not. */
function isTransientFailure(error) {
  if (!error) return false;
  return /Timed out|WebSocket|Target closed|navigat|Execution context|detached|ERR_|HMR|reload|socket hang up|ECONNRESET/i.test(
    error.message,
  );
}

function printSummary(outcome) {
  const { harness, failure, artifactsDir, consoleFile } = outcome;
  const passed = !failure && harness.checks.every((entry) => entry.ok);
  console.log('');
  console.log('----------------------------------------');
  console.log(`RESULT: ${passed ? 'PASS' : 'FAIL'}`);
  if (harness.fps) {
    console.log(`FPS: ${harness.fps.fps.toFixed(1)} (${harness.fps.frames} frames / ${Math.round(harness.fps.elapsedMs)} ms)`);
  }
  if (harness.meshCount != null) console.log(`Mesh count: ${harness.meshCount}`);
  if (harness.drawCalls != null) console.log(`Draw calls: ${harness.drawCalls}`);
  if (harness.labelInfo) {
    const labelText = harness.labelInfo.exists
      ? harness.labelInfo.labels.join(' | ') || '(no non-empty labels)'
      : '(label layer missing)';
    console.log(`Labels: ${labelText}`);
  }
  if (harness.movement) {
    const { before, after, deltaX } = harness.movement;
    console.log(`Movement: x ${before.x.toFixed(2)} -> ${after.x.toFixed(2)} (delta ${deltaX.toFixed(2)})`);
  }
  console.log(`Screenshots (${harness.screenshots.length}):`);
  for (const file of harness.screenshots) console.log(`  - ${file}`);
  console.log(`Artifacts: ${artifactsDir}`);
  if (consoleFile) console.log(`Console capture: ${consoleFile}`);
  if (failure) console.log(`Failure: ${failure.message}`);
  return passed;
}

async function main() {
  console.log('RoomForge Real Mode 3D verification');
  let outcome = await runAttempt(1);
  const firstPassed = !outcome.failure && outcome.harness.checks.every((entry) => entry.ok);
  if (!firstPassed && isTransientFailure(outcome.failure)) {
    console.log('');
    console.log(`Transient failure (${outcome.failure.message}) — retrying once...`);
    console.log('');
    outcome = await runAttempt(2);
  }
  const passed = printSummary(outcome);
  process.exitCode = passed ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
