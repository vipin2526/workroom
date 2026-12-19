#!/usr/bin/env node
/**
 * Multi-avatar + click verification for RoomForge 3D Real Mode.
 *
 * Launches TWO isolated headless Chrome profiles (distinct cookies/localStorage):
 *   page 1 — seeded QA admin in room pfb2a, 3D renderer
 *   page 2 — freshly registered viewer in the same room, 2D renderer
 * Proves: 2 capsules, 2 distinct labels (no AI badge for humans), labels follow
 * movement, avatar click opens the person card, prop click opens the inspector
 * and walks the self avatar toward the prop.
 *
 * Verification-only. No app source is imported or modified.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function findFreePort(start) {
  for (let port = start; port < start + 60; port += 1) {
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

/** One isolated browser page (own profile, own debug port). */
class BrowserPage {
  constructor(label, artifactsDir, portStart) {
    this.label = label;
    this.artifactsDir = artifactsDir;
    this.portStart = portStart;
    this.cdp = null;
    this.chrome = null;
    this.profileDir = null;
    this.port = null;
    this.exceptions = [];
    this.consoleErrors = [];
  }

  log(message) {
    console.log(`[${this.label}] ${message}`);
  }

  async launch(renderer) {
    this.profileDir = await mkdtemp(path.join(tmpdir(), `roomforge-${this.label}-profile-`));
    this.port = await findFreePort(this.portStart);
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
    if (!target) throw new Error(`${this.label}: Chrome did not expose a debuggable page target`);

    this.cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    this.cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails ?? {};
      this.exceptions.push(details.exception?.description ?? details.text ?? 'Unknown exception');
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
    await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try {
        localStorage.setItem('rf_workspace_mode', 'real');
        localStorage.setItem('rf_real_renderer', ${JSON.stringify(renderer)});
      } catch (error) { /* opaque origin */ }`,
    });
  }

  async evaluate(expression) {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const description = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`${this.label} evaluation failed: ${description}`);
    }
    return result.result?.value;
  }

  async poll(expression, timeoutMs, description, intervalMs = 250) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        const value = await this.evaluate(
          `(() => {
            try {
              const value = (${expression});
              if (value && typeof value === 'object' && value.nodeType === 1) return true;
              return value === undefined || value === null ? false : value;
            } catch (error) { return false; }
          })()`,
        );
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(intervalMs);
    }
    throw new Error(`Timed out waiting for ${description}${lastError ? ` (${lastError.message})` : ''}`);
  }

  async navigate(url) {
    await this.cdp.send('Page.navigate', { url });
    await sleep(600);
  }

  async screenshot(name) {
    await this.evaluate(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120))))',
    );
    const result = await this.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(this.artifactsDir, `${name}.png`);
    await writeFile(file, Buffer.from(result.data, 'base64'));
    return file;
  }

  async blurActive() {
    await this.evaluate('document.activeElement instanceof HTMLElement && document.activeElement.blur()');
  }

  async clickAt(x, y) {
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
      pointerType: 'mouse',
    });
    await sleep(40);
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      pointerType: 'mouse',
    });
    await sleep(70);
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      pointerType: 'mouse',
    });
    await sleep(320);
  }

  async holdKey(key, code, virtualKeyCode, durationMs) {
    await this.blurActive();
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
    await sleep(350);
  }

  async tapEscape() {
    await this.blurActive();
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      modifiers: 0,
      code: 'Escape',
      key: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      modifiers: 0,
      code: 'Escape',
      key: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await sleep(250);
  }

  async close() {
    this.cdp?.close();
    if (this.chrome && this.chrome.exitCode === null) {
      const exited = new Promise((resolve) => this.chrome.once('exit', resolve));
      this.chrome.kill();
      await Promise.race([exited, sleep(3000)]);
    }
    if (this.profileDir) {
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

/* ------------------------------ page probes ------------------------------ */

const CAPSULE_COUNT_EXPR = `(() => {
  const scene = window.__rfScene;
  if (!scene) return 0;
  let count = 0;
  scene.traverse((object) => {
    if (object.isMesh && object.geometry && object.geometry.type === 'CapsuleGeometry') count += 1;
  });
  return count;
})()`;

const SNAPSHOT_EXPR = `(() => {
  const scene = window.__rfScene;
  const layer = document.querySelector('.rm-3d-labels');
  if (!scene || !layer) return null;
  const capsules = [];
  scene.traverse((object) => {
    if (object.isMesh && object.geometry && object.geometry.type === 'CapsuleGeometry') {
      object.updateWorldMatrix(true, false);
      const m = object.matrixWorld.elements;
      capsules.push({ x: m[12], y: m[13], z: m[14] });
    }
  });
  const labels = Array.from(layer.children).map((el) => {
    const match = /translate3d\\((-?[\\d.]+)px,\\s*(-?[\\d.]+)px/.exec(el.style.transform || '');
    const spans = Array.from(el.querySelectorAll('span'));
    const ai = spans.some((span) => span.textContent.trim() === 'AI');
    const nameSpan = spans.find((span) => span.textContent.trim() && span.textContent.trim() !== 'AI');
    return {
      text: (el.textContent || '').trim(),
      name: nameSpan ? nameSpan.textContent.trim() : '',
      ai,
      x: match ? Number(match[1]) : null,
      y: match ? Number(match[2]) : null,
      hidden: el.style.display === 'none',
    };
  });
  return { capsules, labels };
})()`;

const ROOM_STATE_EXPR = `(async () => {
  const status = await fetch('/api/join/${ROOM_CODE}/status').then((response) => response.json());
  const state = await fetch('/api/rooms/' + status.room.id).then((response) => response.json());
  return {
    roomId: status.room.id,
    real: (state.realPositions || []).map((position) => ({
      type: position.type,
      id: position.id,
      x: position.x,
      y: position.y,
    })),
    me: state.me ? { type: state.me.type, id: state.me.id } : null,
  };
})()`;

const STAGE_GEOMETRY_EXPR = `(() => {
  const layer = document.querySelector('.rm-3d-labels');
  const canvas = document.querySelector('.rm-canvas-3d canvas');
  if (!layer || !canvas) return null;
  const stage = layer.getBoundingClientRect();
  const rect = canvas.getBoundingClientRect();
  // The app owns the zoom factor (RealModeView state, shown as a percentage).
  const zoomButton = document.querySelector('.rm-zoom-group button[title="Reset zoom"]');
  const zoomPercent = zoomButton ? Number.parseFloat(zoomButton.textContent || '') : 100;
  return {
    stage: { left: stage.left, top: stage.top, width: stage.width, height: stage.height },
    canvas: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    zoomProp: Number.isFinite(zoomPercent) ? zoomPercent / 100 : 1,
  };
})()`;

/* ------------------------ app camera model (derived) ---------------------- */

// Every constant the projection depends on is read out of the app source at
// startup, so this harness cannot drift from Real3DScene.tsx / Avatar3D.tsx /
// realMap.ts. If a value is renamed or removed, loadAppModel throws loudly
// instead of silently projecting with a stale guess.
const APP_SRC = new URL('../src/', import.meta.url);

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize3 = (v) => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return v.map((value) => value / length);
};

function pickNumbers(source, pattern, label, expected) {
  const match = pattern.exec(source);
  if (!match) throw new Error(`harness: could not read ${label} (${pattern}) from app source`);
  const values = match
    .slice(1)
    .flatMap((group) => group.split(','))
    .map((value) => Number.parseFloat(value));
  if (values.length !== expected || values.some((value) => !Number.isFinite(value))) {
    throw new Error(`harness: unreadable ${label}: ${JSON.stringify(match.slice(1))}`);
  }
  return values;
}

const pickNumber = (source, pattern, label) => pickNumbers(source, pattern, label, 1)[0];

async function loadAppModel() {
  const [scene, avatar, map] = await Promise.all([
    readFile(new URL('components/real3d/Real3DScene.tsx', APP_SRC), 'utf8'),
    readFile(new URL('components/real3d/Avatar3D.tsx', APP_SRC), 'utf8'),
    readFile(new URL('lib/realMap.ts', APP_SRC), 'utf8'),
  ]);

  // Real3DScene.tsx: CameraRig — position, lookAt target and ortho frustum.
  const viewDir = pickNumbers(scene, /const VIEW_DIR = new THREE\.Vector3\(([^)]*)\)/, 'VIEW_DIR', 3);
  const [fitWidth, fitHeight] = pickNumbers(
    scene,
    /Math\.min\(size\.width \/ ([\d.]+), size\.height \/ ([\d.]+)\)/,
    'orthographic fit divisor',
    2,
  );
  const minZoom = pickNumber(scene, /Math\.max\((\d+(?:\.\d+)?), fit \* zoom\)/, 'orthographic min zoom');
  const cameraDistance = pickNumber(scene, /VIEW_DIR\.x \* (\d+(?:\.\d+)?)/, 'camera distance');
  const clickPlaneY = pickNumber(
    scene,
    /position=\{\[CENTER_X, (\d+(?:\.\d+)?), CENTER_Z\]\}/,
    'ClickPlane height',
  );

  const mapCols = pickNumber(map, /export const MAP_COLS = (\d+);/, 'MAP_COLS');
  const mapRows = pickNumber(map, /export const MAP_ROWS = (\d+);/, 'MAP_ROWS');
  // First mission board in the file belongs to the Main HQ lobby used below.
  const [boardX, boardY, boardW, boardH] = pickNumbers(
    map,
    /kind: 'mission-board', x: (\d+), y: (\d+), w: (\d+), h: (\d+)/,
    'Main HQ mission board',
    4,
  );

  // Avatar3D.tsx: body/label proportions inside the scaled avatar group.
  const floorY = pickNumber(avatar, /const FLOOR_Y = (\d+(?:\.\d+)?);/, 'FLOOR_Y');
  const avatarScale = pickNumber(avatar, /const AVATAR_SCALE = (\d+(?:\.\d+)?);/, 'AVATAR_SCALE');
  const torsoY = pickNumber(avatar, /const TORSO_Y = (\d+(?:\.\d+)?);/, 'TORSO_Y');
  const headY = pickNumber(avatar, /const HEAD_Y = (\d+(?:\.\d+)?);/, 'HEAD_Y');
  const labelY = pickNumber(avatar, /const LABEL_Y = (\d+(?:\.\d+)?);/, 'LABEL_Y');

  return {
    viewDir,
    fitWidth,
    fitHeight,
    minZoom,
    cameraDistance,
    clickPlaneY,
    center: [mapCols / 2, 0, mapRows / 2],
    map: { cols: mapCols, rows: mapRows },
    missionBoard: { x: boardX, y: boardY, w: boardW, h: boardH },
    floorY,
    avatarScale,
    torsoY,
    headY,
    labelY,
  };
}

const APP = await loadAppModel();

/** Orthographic camera frame: basis, zoom and eye position, exactly as CameraRig sets it. */
function buildGeometry(probe) {
  if (!probe) throw new Error('harness: 3D label layer / canvas probe returned null');
  const { stage, canvas, zoomProp } = probe;
  const dir = normalize3(APP.viewDir);
  const forward = dir.map((value) => -value);
  // three.js lookAt with world up (0,1,0): x = normalize(up × z), y = z × x.
  const right = normalize3(cross3(forward, [0, 1, 0]));
  const up = cross3(right, forward);
  const fit = Math.min(canvas.width / APP.fitWidth, canvas.height / APP.fitHeight);
  const zoom = Math.max(APP.minZoom, fit * zoomProp);
  const camPos = [
    APP.center[0] + dir[0] * APP.cameraDistance,
    dir[1] * APP.cameraDistance,
    APP.center[2] + dir[2] * APP.cameraDistance,
  ];
  return { stage, canvas, zoom, zoomProp, right, up, camPos };
}

async function probeGeometry(page) {
  return buildGeometry(await page.evaluate(STAGE_GEOMETRY_EXPR));
}

/** World point -> viewport CSS pixel (R3F's ortho frustum is sized in CSS pixels). */
function projectPoint(geometry, point) {
  const { canvas, zoom, right, up, camPos } = geometry;
  const delta = [point[0] - camPos[0], point[1] - camPos[1], point[2] - camPos[2]];
  const viewX = dot3(delta, right);
  const viewY = dot3(delta, up);
  return {
    x: canvas.left + (viewX * zoom / canvas.width + 0.5) * canvas.width,
    y: canvas.top + (0.5 - (viewY * zoom) / canvas.height) * canvas.height,
  };
}

/** <Html position={[0, LABEL_Y, 0]}> inside the avatar group (scaled, floor offset). */
function labelAnchor(capsule) {
  return [capsule.x, APP.floorY + APP.labelY * APP.avatarScale, capsule.z];
}

function torsoPoint(capsule) {
  return [capsule.x, APP.floorY + APP.torsoY * APP.avatarScale, capsule.z];
}

function headPoint(capsule) {
  return [capsule.x, APP.floorY + APP.headY * APP.avatarScale, capsule.z];
}

/** Polls an expression until truthy; keeps the last value so callers can report it. */
async function waitForValue(page, expression, timeoutMs = 2000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(expression);
    if (last) return last;
    await sleep(intervalMs);
  }
  return last;
}

/* -------------------------------- harness -------------------------------- */

const checks = [];
function check(name, ok, detail = '', evidence = '') {
  checks.push({ name, ok, detail, evidence });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (evidence) console.log(`      evidence: ${evidence}`);
}

async function loginQA(page) {
  await page.navigate(`${WEB_ORIGIN}/login?next=${encodeURIComponent(`/room/${ROOM_CODE}`)}`);
  await page.poll("document.querySelector('input[type=\"email\"]')", 20000, 'login form');
  await page.evaluate("document.querySelector('input[type=\"email\"]').focus()");
  await page.cdp.send('Input.insertText', { text: QA_EMAIL });
  await page.evaluate("document.querySelector('input[type=\"password\"]').focus()");
  await page.cdp.send('Input.insertText', { text: QA_PASSWORD });
  await page.evaluate("document.querySelector('form button[type=\"submit\"]').click()");
  await page.poll("location.pathname.startsWith('/room/')", 25000, 'room route after QA sign-in');
}

async function registerSecondUser(page) {
  await page.navigate(`${WEB_ORIGIN}/login`);
  await page.poll('document.readyState === "complete"', 20000, 'origin loaded');
  const suffix = String(Date.now()).slice(-6);
  const payload = await page.evaluate(`(async () => {
    const email = 'verify.multi.avatar+' + ${JSON.stringify(suffix)} + '@example.com';
    const name = 'Nova Guest ' + ${JSON.stringify(suffix)};
    const response = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password: 'VerifyPass!2026' }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('register HTTP ' + response.status + ': ' + (body.error || body.message || ''));
    localStorage.setItem('roomforge.session', JSON.stringify({ user: body.user }));
    return { user: body.user, email };
  })()`);
  return payload;
}

async function enterRoom(page) {
  await page.navigate(`${WEB_ORIGIN}/room/${ROOM_CODE}`);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const state = await page.evaluate(`(() => {
      if (document.querySelector('.rm-stage')) return 'ready';
      const button = Array.from(document.querySelectorAll('button'))
        .find((candidate) => /enter room/i.test(candidate.textContent || ''));
      if (button) { button.click(); return 'clicked'; }
      return 'waiting';
    })()`);
    if (state === 'ready') return;
    await sleep(500);
  }
  throw new Error(`${page.label}: room UI never mounted at /room/${ROOM_CODE}`);
}

function nameMatch(labels, name) {
  return labels.find((label) => label.name === name || label.text.includes(name)) ?? null;
}

/**
 * Pair each label transform with the capsule whose projected label anchor
 * matches it. Assignment is global and exclusive (closest pair first), so two
 * labels can never be matched to the same capsule.
 */
function pairLabels(labels, capsules, geometry) {
  const candidates = [];
  labels.forEach((label, labelIndex) => {
    if (label.x === null || label.y === null) return;
    const target = { x: geometry.stage.left + label.x, y: geometry.stage.top + label.y };
    capsules.forEach((capsule, capsuleIndex) => {
      const predicted = projectPoint(geometry, labelAnchor(capsule));
      candidates.push({
        labelIndex,
        capsuleIndex,
        distance: Math.hypot(predicted.x - target.x, predicted.y - target.y),
      });
    });
  });
  candidates.sort((a, b) => a.distance - b.distance);

  const matched = new Map();
  const claimedCapsules = new Set();
  for (const candidate of candidates) {
    if (matched.has(candidate.labelIndex) || claimedCapsules.has(candidate.capsuleIndex)) continue;
    matched.set(candidate.labelIndex, candidate);
    claimedCapsules.add(candidate.capsuleIndex);
  }

  return labels.map((label, labelIndex) => {
    const match = matched.get(labelIndex) ?? null;
    return {
      name: label.name,
      label,
      capsule: match ? capsules[match.capsuleIndex] : null,
      distance: match ? match.distance : Infinity,
    };
  });
}

/**
 * Reads the scene once per poll until both labels are non-empty, both expected
 * names are present and a second read 700ms later agrees. drei's <Html> mounts
 * its content in an async React root, so a single read can catch an empty pill.
 */
async function readSettled(page, expectedNames, geometry, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    let snapshot = null;
    try {
      snapshot = await page.evaluate(SNAPSHOT_EXPR);
    } catch {
      await sleep(300);
      continue;
    }
    last = snapshot;
    // Other humans may be online at the same time, so only the two avatars
    // under test must be present; extra pills are ignored by the checks.
    const usable = (candidate) =>
      candidate &&
      candidate.capsules.length >= 2 &&
      candidate.labels.length >= 2 &&
      candidate.labels.every((label) => label.name && label.x !== null && label.y !== null) &&
      expectedNames.every((name) => candidate.labels.some((label) => label.name === name));
    if (usable(snapshot)) {
      await sleep(700);
      const confirm = await page.evaluate(SNAPSHOT_EXPR);
      const stable =
        usable(confirm) &&
        expectedNames.every((name) => {
          const before = snapshot.labels.find((label) => label.name === name);
          const after = confirm.labels.find((label) => label.name === name);
          return before && after && Math.hypot(after.x - before.x, after.y - before.y) < 48;
        });
      if (stable) {
        return { ...confirm, pairs: pairLabels(confirm.labels, confirm.capsules, geometry), stable: true };
      }
      last = confirm ?? snapshot;
    }
    await sleep(300);
  }
  if (!last) return null;
  return { ...last, pairs: pairLabels(last.labels, last.capsules, geometry), stable: false };
}

async function readRoom(page) {
  try {
    return await page.evaluate(ROOM_STATE_EXPR);
  } catch {
    return null;
  }
}

function ownPosition(room) {
  if (!room || !room.me) return null;
  return room.real.find((position) => position.type === room.me.type && position.id === room.me.id) ?? null;
}

async function closeVisiblePanels(page) {
  await page.tapEscape();
}

/* --------------------------------- main ---------------------------------- */

async function main() {
  const artifactsDir = path.join(tmpdir(), `roomforge-multiavatar-${stamp()}`);
  await mkdir(artifactsDir, { recursive: true });
  console.log(`Artifacts: ${artifactsDir}`);
  console.log('');

  const page1 = new BrowserPage('page1', artifactsDir, 9340);
  const page2 = new BrowserPage('page2', artifactsDir, 9400);
  let qaName = 'Real Mode QA';
  let secondUser = null;

  try {
    await page1.launch('3d');
    await loginQA(page1);
    qaName = await page1.evaluate(`(() => {
      try { return JSON.parse(localStorage.getItem('roomforge.session')).user.name; }
      catch (error) { return 'Real Mode QA'; }
    })()`);
    page1.log(`signed in as ${qaName}`);
    await page1.poll("document.querySelector('.rm-canvas-3d canvas')", 30000, '3D canvas');
    await page1.poll('Boolean(window.__rfScene)', 20000, '__rfScene');
    await page1.screenshot('01-page1-3d-before-join');

    await page2.launch('2d');
    secondUser = await registerSecondUser(page2);
    page2.log(`registered viewer ${secondUser.user.name} (${secondUser.user.email})`);
    await enterRoom(page2);
    await page2.poll("document.querySelector('.rm-root') && document.querySelector('.rm-stage canvas')", 25000, 'Real Mode UI on page 2');
    const page2Is2d = await page2.evaluate("Boolean(document.querySelector('.rm-stage canvas.rm-canvas')) && !document.querySelector('.rm-canvas-3d')");
    page2.log(`Real Mode mounted (2D renderer: ${page2Is2d})`);
    await page2.blurActive();

    // ---- Check 1: two capsules
    let geometry = await probeGeometry(page1);
    page1.log(
      `camera: dir (${APP.viewDir.map((value) => value.toFixed(2)).join(', ')}), ` +
        `zoom ${geometry.zoom.toFixed(2)} for canvas ${geometry.canvas.width}x${geometry.canvas.height} ` +
        `(fit ${APP.fitWidth}/${APP.fitHeight}, app zoom ${geometry.zoomProp})`,
    );
    const expectedNames = [qaName, secondUser.user.name];
    let capsuleCount = 0;
    try {
      capsuleCount = await page1.poll(
        `${CAPSULE_COUNT_EXPR} >= 2 ? ${CAPSULE_COUNT_EXPR} : false`,
        40000,
        'two avatar capsules',
      );
    } catch {
      capsuleCount = (await page1.evaluate(CAPSULE_COUNT_EXPR)) ?? 0;
    }
    let settled = await readSettled(page1, expectedNames, geometry, 40000);
    const capsules = settled?.capsules ?? [];
    const capsuleCountOk = settled ? capsules.length >= 2 : capsuleCount >= 2;
    check(
      'scene renders one avatar capsule per online human (2+)',
      capsuleCountOk,
      `found ${settled ? capsules.length : capsuleCount}`,
      capsules.map((capsule) => `[${capsule.x.toFixed(2)}, ${capsule.z.toFixed(2)}]`).join(' '),
    );

    // ---- Check 2: distinct label pills for both humans, no AI badge
    const labels = settled?.labels ?? [];
    const qaLabel = nameMatch(labels, qaName);
    const secondLabel = nameMatch(labels, secondUser.user.name);
    check(
      'label layer contains both humans with distinct names',
      Boolean(settled?.stable) && labels.length >= 2 && Boolean(qaLabel) && Boolean(secondLabel) && qaLabel.name !== secondLabel.name,
      `${labels.length} pills: ${JSON.stringify(labels.map((label) => label.name))}`,
      JSON.stringify(labels.map((label) => ({ name: label.name, x: label.x, y: label.y, hidden: label.hidden }))),
    );
    const aiBadges = labels.filter((label) => label.ai);
    check(
      'plain users have no AI badge',
      labels.length > 0 && aiBadges.length === 0,
      `AI badges: ${aiBadges.length}`,
    );
    await page1.screenshot('02-page1-two-avatars');

    // Projection sanity for the two idle avatars under test. A third human who
    // is actively walking can trail by a frame or two (labels update inside
    // drei's own useFrame), so extras are reported but not asserted on.
    const projectionPairs = settled?.pairs ?? [];
    const testedPairs = projectionPairs.filter((pair) => expectedNames.includes(pair.name));
    const worstProjection = testedPairs.reduce(
      (worst, pair) => (pair.distance > worst.distance ? { name: pair.name, distance: pair.distance } : worst),
      { name: 'n/a', distance: 0 },
    );
    check(
      'camera projection agrees with label transforms',
      testedPairs.length === 2 && testedPairs.every((pair) => pair.capsule && pair.distance < 14),
      `worst ${worstProjection.distance.toFixed(1)}px (${worstProjection.name})`,
      projectionPairs
        .map((pair) => `${pair.name}: ${pair.capsule ? pair.distance.toFixed(1) : 'n/a'}px${expectedNames.includes(pair.name) ? '' : ' (untested human)'}`)
        .join(' | '),
    );

    // ---- Check 3: labels follow movement
    // Headless SwiftShader renders at a few fps, so holds are long and the
    // server is the ground truth that page 2's avatar actually moved.
    const roomBefore = await readRoom(page2);
    const p2Before = ownPosition(roomBefore);
    const secondBefore = settled?.pairs.find((pair) => pair.name === secondUser.user.name) ?? null;
    page2.log(`server position before move: ${p2Before ? `(${p2Before.x}, ${p2Before.y})` : 'unknown'}`);

    let movedBy = 0;
    let moveAttempt = 'none';
    for (const attempt of [
      { label: 'KeyD hold 5s', key: 'd', code: 'KeyD', vk: 68 },
      { label: 'ArrowRight hold 5s', key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
    ]) {
      await page2.holdKey(attempt.key, attempt.code, attempt.vk, 5000);
      await sleep(1200);
      const position = ownPosition(await readRoom(page2));
      if (position && p2Before) movedBy = Math.hypot(position.x - p2Before.x, position.y - p2Before.y);
      if (movedBy > 0.6) {
        moveAttempt = attempt.label;
        break;
      }
    }
    if (movedBy <= 0.6) {
      // Fallback: click-to-walk inside the 2D canvas (still a real user move).
      const rect = await page2.evaluate(`(() => {
        const canvas = document.querySelector('.rm-stage canvas.rm-canvas');
        if (!canvas) return null;
        const box = canvas.getBoundingClientRect();
        return { x: box.left, y: box.top, width: box.width, height: box.height };
      })()`);
      if (rect) {
        await page2.clickAt(rect.x + rect.width * 0.5 + Math.min(140, rect.width * 0.18), rect.y + rect.height * 0.62);
        moveAttempt = '2D canvas walk click';
        await sleep(3000);
        const position = ownPosition(await readRoom(page2));
        if (position && p2Before) movedBy = Math.hypot(position.x - p2Before.x, position.y - p2Before.y);
      }
    }
    check(
      'page 2 avatar moves on the server',
      movedBy > 0.6,
      `${movedBy.toFixed(2)} tiles via ${moveAttempt}`,
      p2Before ? `before (${p2Before.x}, ${p2Before.y})` : 'no server position',
    );

    await sleep(2000);
    const afterSnapshot = await readSettled(page1, expectedNames, geometry, 30000);
    if (afterSnapshot) settled = afterSnapshot;
    const secondAfter = settled?.pairs.find((pair) => pair.name === secondUser.user.name) ?? null;
    const labelDelta = secondBefore && secondAfter
      ? Math.hypot(secondAfter.label.x - secondBefore.label.x, secondAfter.label.y - secondBefore.label.y)
      : 0;
    const capsuleDelta = secondBefore?.capsule && secondAfter?.capsule
      ? Math.hypot(secondAfter.capsule.x - secondBefore.capsule.x, secondAfter.capsule.z - secondBefore.capsule.z)
      : 0;
    check(
      'second user label transform follows movement',
      labelDelta > 4,
      `${labelDelta.toFixed(1)}px label delta, capsule moved ${capsuleDelta.toFixed(2)} tiles`,
      `before (${secondBefore?.label.x?.toFixed(0) ?? 'n/a'}, ${secondBefore?.label.y?.toFixed(0) ?? 'n/a'}) after (${secondAfter?.label.x?.toFixed(0) ?? 'n/a'}, ${secondAfter?.label.y?.toFixed(0) ?? 'n/a'})`,
    );
    check(
      'avatar capsule world position moved on page 1',
      capsuleDelta > 0.5,
      capsuleDelta > 0.5 ? `${capsuleDelta.toFixed(2)} tiles` : 'no matched capsule movement',
      `capsule before ${secondBefore?.capsule ? `(${secondBefore.capsule.x.toFixed(2)}, ${secondBefore.capsule.z.toFixed(2)})` : 'n/a'} after ${secondAfter?.capsule ? `(${secondAfter.capsule.x.toFixed(2)}, ${secondAfter.capsule.z.toFixed(2)})` : 'n/a'}`,
    );
    await page1.screenshot('03-page1-after-move');

    // ---- Check 4: click second avatar -> person card
    await closeVisiblePanels(page1);
    await sleep(500);
    // Re-read the stage/canvas frame before hit-testing so a layout change
    // (panel open, resize) can never leave the click maths on a stale camera.
    geometry = await probeGeometry(page1);
    const clickSnapshot = (await readSettled(page1, expectedNames, geometry, 30000)) ?? settled;
    settled = clickSnapshot;
    const secondPair = settled?.pairs.find((pair) => pair.name === secondUser.user.name) ?? null;
    const clickTargets = [];
    if (secondPair?.capsule) {
      const torso = projectPoint(geometry, torsoPoint(secondPair.capsule));
      clickTargets.push(torso);
      clickTargets.push(projectPoint(geometry, headPoint(secondPair.capsule)));
      for (const [dx, dy] of [[0, 0], [7, 0], [-7, 0], [0, 8], [0, -8], [12, 0], [-12, 0], [0, 14], [0, -14]]) {
        clickTargets.push({ x: torso.x + dx, y: torso.y + dy });
      }
    }
    const cardExpr = `(() => {
      const el = document.querySelector('.rm-person-card');
      if (!el) return null;
      const meta = el.querySelector('.rm-person-card-meta strong');
      return { label: el.getAttribute('aria-label'), text: (meta || el).textContent.trim() };
    })()`;
    let personCard = null;
    let wrongCard = null;
    const attempted = [];
    for (const point of clickTargets) {
      await page1.clickAt(point.x, point.y);
      attempted.push([Math.round(point.x), Math.round(point.y)]);
      // The card is React state; wait for it instead of racing a single read.
      const card = await waitForValue(page1, cardExpr, 1500);
      if (card && card.label === secondUser.user.name) {
        personCard = card;
        break;
      }
      if (card) {
        wrongCard = card;
        await page1.tapEscape();
        await sleep(200);
      }
    }
    check(
      'clicking second avatar opens its person card',
      Boolean(personCard),
      personCard
        ? `card aria-label "${personCard.label}"`
        : wrongCard
          ? `wrong card opened first: "${wrongCard.label}"`
          : 'no .rm-person-card after clicks',
      `click points ${JSON.stringify(attempted)}`,
    );
    if (personCard) await page1.screenshot('04-person-card');

    // ---- Check 5: prop click -> inspector + walk toward prop
    await closeVisiblePanels(page1);
    await sleep(400);
    geometry = await probeGeometry(page1);
    const prePropSnapshot = (await readSettled(page1, expectedNames, geometry, 30000)) ?? settled;
    settled = prePropSnapshot;
    const selfPre = settled?.pairs.find((pair) => pair.name === qaName)?.capsule ?? null;

    // Prop clicks resolve through the invisible ClickPlane: the app hit-tests
    // propAt(event.point.x, event.point.z) on the floor plane, so the click
    // target is the prop tile centre *on that plane*, not the rendered surface
    // height of the board (which would land the floor hit one tile behind).
    const boardCenter = [
      APP.missionBoard.x + APP.missionBoard.w / 2,
      APP.clickPlaneY,
      APP.missionBoard.y + APP.missionBoard.h / 2,
    ];
    const boardPoint = projectPoint(geometry, boardCenter);
    let inspector = null;
    const propTried = [];
    for (const [dx, dy] of [[0, 0], [0, 8], [0, -8], [10, 0], [-10, 0], [0, 16], [0, -16], [18, 0], [-18, 0], [0, 24]]) {
      await page1.clickAt(boardPoint.x + dx, boardPoint.y + dy);
      propTried.push([dx, dy]);
      inspector = await waitForValue(
        page1,
        `(() => {
          const el = document.querySelector('.rm-inspector');
          if (!el) return null;
          const heading = el.querySelector('.rm-inspector-head strong');
          return { title: heading ? heading.textContent.trim() : '' };
        })()`,
        1500,
      );
      if (inspector && /mission board/i.test(inspector.title)) break;
      if (inspector) inspector = null;
    }
    check(
      'clicking Mission Board opens its inspector',
      Boolean(inspector) && /mission board/i.test(inspector.title),
      inspector ? `inspector title "${inspector.title}"` : 'inspector never opened with Mission Board',
      `prop click points ${JSON.stringify(propTried.map(([dx, dy]) => [Math.round(boardPoint.x + dx), Math.round(boardPoint.y + dy)]))}`,
    );
    const personCleared = await page1.evaluate("!document.querySelector('.rm-person-card')");
    check('prop click clears the person card', personCleared);
    if (inspector) await page1.screenshot('05-mission-board');

    // handle3DPropClick() walks to (prop.x + floor(w/2), min(rows-2, prop.y+h));
    // an avatar's world position is tile + 0.5 on both axes.
    const standTileX = APP.missionBoard.x + Math.floor(APP.missionBoard.w / 2);
    const standTileZ = Math.min(APP.map.rows - 2, APP.missionBoard.y + APP.missionBoard.h);
    const standX = standTileX + 0.5;
    const standZ = standTileZ + 0.5;

    // Track the self avatar by re-pairing its label every poll so a capsule
    // that changes identity mid-walk cannot fool the distance check.
    let selfAfterProp = selfPre;
    const distBefore = selfPre ? Math.hypot(selfPre.x - standX, selfPre.z - standZ) : Infinity;
    let bestDist = distBefore;
    const walkDeadline = Date.now() + 40000;
    while (Date.now() < walkDeadline) {
      const snapshot = await page1.evaluate(SNAPSHOT_EXPR);
      if (snapshot) {
        const pair = pairLabels(snapshot.labels, snapshot.capsules, geometry).find((entry) => entry.name === qaName);
        if (pair?.capsule) {
          selfAfterProp = pair.capsule;
          bestDist = Math.min(bestDist, Math.hypot(pair.capsule.x - standX, pair.capsule.z - standZ));
          if (bestDist < distBefore - 1.5) break;
        }
      }
      await sleep(600);
    }
    check(
      `avatar walks toward the clicked prop (stand tile ${standTileX},${standTileZ})`,
      bestDist < distBefore - 1.0,
      `distance ${distBefore.toFixed(2)} -> ${bestDist.toFixed(2)} tiles`,
      `self capsule ${selfPre ? `(${selfPre.x.toFixed(2)}, ${selfPre.z.toFixed(2)})` : 'n/a'} latest ${selfAfterProp ? `(${selfAfterProp.x.toFixed(2)}, ${selfAfterProp.z.toFixed(2)})` : 'n/a'}`,
    );
    await page1.screenshot('06-after-walking-to-board');

    // ---- Console noise
    const noisy = [...page1.exceptions, ...page2.exceptions, ...page1.consoleErrors, ...page2.consoleErrors]
      .filter((line) => line && !/deprecated|THREE\./i.test(line));
    check('no uncaught page errors', noisy.length === 0, `${noisy.length} entries`, noisy.slice(0, 3).join(' | '));
  } catch (error) {
    check('harness completed without throwing', false, error instanceof Error ? error.message : String(error));
    try {
      await page1.screenshot('99-page1-failure');
    } catch {
      // browser may already be gone
    }
  } finally {
    console.log('');
    const passed = checks.filter((entry) => entry.ok).length;
    const failed = checks.length - passed;
    console.log(`Summary: ${passed}/${checks.length} passed, ${failed} failed`);
    console.log(`Artifacts: ${artifactsDir}`);
    const report = checks
      .map((entry) => `${entry.ok ? 'PASS' : 'FAIL'}\t${entry.name}\t${entry.detail}\t${entry.evidence}`)
      .join('\n');
    await writeFile(path.join(artifactsDir, 'report.txt'), `${report}\n`).catch(() => {});
    await page1.close();
    await page2.close();
    process.exitCode = failed > 0 ? 1 : 0;
  }
}

await main();
