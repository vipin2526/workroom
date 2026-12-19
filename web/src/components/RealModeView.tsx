import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Member,
  PresenceEntry,
  PrincipalType,
  RealDirection,
  RealPosition,
  RoomActions,
  RoomState,
  RoomWorkspaceMode,
  Task,
  VoiceParticipant,
} from '../lib/types';
import {
  computeSpatialAudio,
  findNearestWalkable,
  findTilePath,
  getLobbyById,
  isChairTile,
  isWalkable,
  LOBBIES,
  MAP_COLS,
  MAP_ROWS,
  nearestInteractiveObject,
  PROXIMITY_RADIUS,
  TILE_SIZE,
  zoneAt,
} from '../lib/realMap';
import type { FloorStyle, InteractiveObjectId, LobbyMap, MapProp } from '../lib/realMap';
import { presenceMeta, taskMeta, timeAgo } from '../lib/format';
import { Avatar } from './Avatar';
import {
  BotIcon,
  HeadphonesIcon,
  HeadphonesOffIcon,
  MicIcon,
  MicOffIcon,
  PinIcon,
  UsersIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from './Icons';
import type { VoiceController } from '../lib/useRoomVoice';
import type { Avatar3DData } from './real3d/Avatar3D';

const Real3DScene = lazy(() => import('./real3d/Real3DScene').then((m) => ({ default: m.Real3DScene })));

interface RealModeViewProps {
  state: RoomState;
  actions: RoomActions;
  voice: VoiceController;
  onSwitchMode: (mode: RoomWorkspaceMode) => void;
  onOpenMemberProfile: (type: PrincipalType, id: string) => void;
  onOpenPanel: (tab: 'mission' | 'people' | 'tasks' | 'repos' | 'activity') => void;
  onSpatialVolumesChange: (volumes: Record<string, number> | null) => void;
}

interface RenderAvatar {
  key: string;
  type: PrincipalType;
  id: string;
  name: string;
  x: number;
  y: number;
  dir: RealDirection;
  zone: string | null;
  sitting: boolean;
  emote: string | null;
  status: PresenceEntry['status'];
  activity: string;
  activeTask: Task | null;
  isMe: boolean;
  isLive: boolean;
  speaking: boolean;
  recentSpeech: string | null;
  typing: boolean;
}

function toAvatar3DData(avatar: RenderAvatar): Avatar3DData {
  return {
    key: avatar.key,
    id: avatar.id,
    type: avatar.type,
    name: avatar.name,
    x: avatar.x,
    y: avatar.y,
    dir: avatar.dir,
    sitting: avatar.sitting,
    status: avatar.status,
    isMe: avatar.isMe,
    speaking: avatar.speaking,
    emote: avatar.emote,
  };
}

const EMOTE_CHOICES = ['👋', '👍', '💡', '✅', '🔥'];

const SHIRT_PALETTE = [
  '#38bdf8',
  '#34d399',
  '#f472b6',
  '#fbbf24',
  '#60a5fa',
  '#fb923c',
  '#2dd4bf',
  '#a3e635',
];

function hashColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) | 0;
  return SHIRT_PALETTE[Math.abs(h) % SHIRT_PALETTE.length];
}

function defaultAgentSpot(agentIndex: number, status: PresenceEntry['status'], lobby: LobbyMap) {
  if (status === 'reviewing') {
    return lobby.meetingSeats[agentIndex % lobby.meetingSeats.length];
  }
  return lobby.workstations[agentIndex % lobby.workstations.length];
}

const WALK_SPEED = 5.2;
const RUN_SPEED = 7.6;
const CLICK_SPEED = 9;
const MAX_SUBSTEP = 0.1;

/**
 * Moves a position by (dx, dy) in collision-safe sub-steps with axis sliding.
 * A position that fails collision is never committed, so the avatar can't
 * clip through a wall corner and get "unstuck" on the wrong side of it.
 * Returns how much of the intended motion was actually taken (0..1).
 */
function slideMove(
  pos: { x: number; y: number },
  dx: number,
  dy: number,
  lobby: LobbyMap,
): number {
  const total = Math.hypot(dx, dy);
  if (total < 1e-6) return 1;
  const steps = Math.max(1, Math.ceil(total / MAX_SUBSTEP));
  const sx = dx / steps;
  const sy = dy / steps;
  let taken = 0;
  for (let i = 0; i < steps; i += 1) {
    if (isWalkable(pos.x + sx, pos.y + sy, lobby)) {
      pos.x += sx;
      pos.y += sy;
      taken += 1;
    } else if (isWalkable(pos.x + sx, pos.y, lobby)) {
      pos.x += sx;
      taken += 1;
    } else if (isWalkable(pos.x, pos.y + sy, lobby)) {
      pos.y += sy;
      taken += 1;
    } else {
      break;
    }
  }
  return taken / steps;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

// ---------------------------------------------------------------------------
// Floor textures
// ---------------------------------------------------------------------------
const floorPatternCache = new Map<FloorStyle, CanvasPattern | null>();

function getFloorPattern(ctx: CanvasRenderingContext2D, style: FloorStyle): CanvasPattern | null {
  if (floorPatternCache.has(style)) return floorPatternCache.get(style) ?? null;
  const tile = document.createElement('canvas');
  tile.width = 72;
  tile.height = 72;
  const g = tile.getContext('2d');
  if (!g) return null;

  if (style === 'carpet') {
    g.fillStyle = 'rgba(255,255,255,0.017)';
    for (let i = 0; i < 110; i += 1) {
      g.fillRect((i * 37) % 72, (i * 61) % 72, 1, 1);
    }
    g.strokeStyle = 'rgba(255,255,255,0.020)';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, 71, 71);
    g.fillStyle = 'rgba(0,0,0,0.10)';
    g.fillRect(0, 35, 72, 2);
  } else if (style === 'wood') {
    const plankH = 12;
    for (let row = 0; row < 6; row += 1) {
      g.fillStyle = row % 2 ? 'rgba(255,255,255,0.008)' : 'rgba(0,0,0,0.026)';
      g.fillRect(0, row * plankH, 72, plankH);
      g.strokeStyle = 'rgba(0,0,0,0.09)';
      g.beginPath();
      g.moveTo(0, row * plankH + 0.5);
      g.lineTo(72, row * plankH + 0.5);
      g.stroke();
      const seam = row % 2 ? 26 : 62;
      g.strokeStyle = 'rgba(0,0,0,0.10)';
      g.beginPath();
      g.moveTo(seam + 0.5, row * plankH);
      g.lineTo(seam + 0.5, row * plankH + plankH);
      g.stroke();
    }
  } else if (style === 'tile') {
    g.fillStyle = 'rgba(255,255,255,0.012)';
    g.fillRect(0, 0, 72, 72);
    g.strokeStyle = 'rgba(0,0,0,0.20)';
    g.lineWidth = 2;
    g.strokeRect(0, 0, 72, 72);
    g.strokeStyle = 'rgba(255,255,255,0.035)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(1.5, 1.5);
    g.lineTo(70.5, 1.5);
    g.lineTo(70.5, 70.5);
    g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.13)';
    g.beginPath();
    g.moveTo(36, 0);
    g.lineTo(36, 72);
    g.moveTo(0, 36);
    g.lineTo(72, 36);
    g.stroke();
  } else if (style === 'concrete') {
    for (let i = 0; i < 16; i += 1) {
      g.fillStyle = i % 2 ? 'rgba(255,255,255,0.016)' : 'rgba(0,0,0,0.045)';
      g.beginPath();
      g.arc((i * 29) % 72, (i * 47) % 72, 5 + (i % 4) * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(0,0,0,0.15)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, 0.5);
    g.lineTo(72, 0.5);
    g.moveTo(0.5, 0);
    g.lineTo(0.5, 72);
    g.stroke();
  }

  const pattern = style === 'dark' ? null : ctx.createPattern(tile, 'repeat');
  floorPatternCache.set(style, pattern);
  return pattern;
}

const BOOK_COLORS = ['#b45309', '#0e7490', '#7c3aed', '#be123c', '#94a3b8', '#155e75', '#4d7c0f', '#9a3412'];

// ---------------------------------------------------------------------------
// Office prop renderers
// ---------------------------------------------------------------------------
function drawWallProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  const horizontal = pw >= ph;
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  if (horizontal) ctx.fillRect(px, py + ph, pw, 6);
  else ctx.fillRect(px + pw, py, 6, ph);

  const grad = ctx.createLinearGradient(px, py, horizontal ? px : px + pw, py + ph);
  grad.addColorStop(0, '#2a3a49');
  grad.addColorStop(0.45, '#1f2c38');
  grad.addColorStop(1, '#141d27');
  ctx.fillStyle = grad;
  ctx.fillRect(px, py, pw, ph);

  // Top face cap (2.5D height cue)
  ctx.fillStyle = '#35475a';
  if (horizontal) ctx.fillRect(px, py, pw, 5);
  else ctx.fillRect(px, py, 5, ph);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  if (horizontal) ctx.fillRect(px, py, pw, 1.5);
  else ctx.fillRect(px, py, 1.5, ph);

  ctx.strokeStyle = '#0b1118';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
}

function drawWindowProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  const horizontal = pw >= ph;
  ctx.fillStyle = '#0a1219';
  ctx.fillRect(px, py, pw, ph);
  const gx = px + 3;
  const gy = py + 3;
  const gw = pw - 6;
  const gh = ph - 6;

  const grad = horizontal
    ? ctx.createLinearGradient(gx, gy, gx, gy + gh)
    : ctx.createLinearGradient(gx, gy, gx + gw, gy);
  grad.addColorStop(0, '#31506c');
  grad.addColorStop(0.5, '#203c58');
  grad.addColorStop(1, '#122338');
  ctx.fillStyle = grad;
  ctx.fillRect(gx, gy, gw, gh);

  // Distant city lights
  ctx.fillStyle = 'rgba(255, 220, 160, 0.20)';
  if (horizontal) {
    for (let i = 0; i < Math.floor(gw / 20); i += 1) {
      ctx.fillRect(gx + 6 + i * 20, gy + gh * 0.55 + (i % 3) * 4, 3, 2);
    }
  } else {
    for (let i = 0; i < Math.floor(gh / 20); i += 1) {
      ctx.fillRect(gx + gw * 0.45 + (i % 3) * 4, gy + 6 + i * 20, 2, 3);
    }
  }

  // Glass glare
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.beginPath();
  ctx.moveTo(gx, gy + gh);
  ctx.lineTo(gx + gw * 0.55, gy);
  ctx.lineTo(gx + gw * 0.82, gy);
  ctx.lineTo(gx + gw * 0.28, gy + gh);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#0b131b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (horizontal) {
    for (let x = px + TILE_SIZE; x < px + pw; x += TILE_SIZE) {
      ctx.moveTo(x, py);
      ctx.lineTo(x, py + ph);
    }
    ctx.moveTo(px, py + ph / 2);
    ctx.lineTo(px + pw, py + ph / 2);
  } else {
    for (let y = py + TILE_SIZE; y < py + ph; y += TILE_SIZE) {
      ctx.moveTo(px, y);
      ctx.lineTo(px + pw, y);
    }
    ctx.moveTo(px + pw / 2, py);
    ctx.lineTo(px + pw / 2, py + ph);
  }
  ctx.stroke();

  ctx.strokeStyle = '#3f5163';
  ctx.lineWidth = 2;
  ctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
}

function drawDoorProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  const horizontal = pw >= ph;
  ctx.fillStyle = 'rgba(120, 180, 220, 0.08)';
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = 'rgba(150, 200, 235, 0.38)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  if (horizontal) {
    ctx.moveTo(px + 2, py + ph / 2);
    ctx.lineTo(px + pw - 2, py + ph / 2);
  } else {
    ctx.moveTo(px + pw / 2, py + 2);
    ctx.lineTo(px + pw / 2, py + ph - 2);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#2f3f4e';
  if (horizontal) {
    ctx.fillRect(px, py, 3, ph);
    ctx.fillRect(px + pw - 3, py, 3, ph);
  } else {
    ctx.fillRect(px, py, pw, 3);
    ctx.fillRect(px, py + ph - 3, pw, 3);
  }
}

function drawPartitionProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  const horizontal = pw >= ph;
  ctx.fillStyle = 'rgba(18, 38, 52, 0.30)';
  ctx.fillRect(px, py, pw, ph);

  const count = Math.max(1, Math.round((horizontal ? pw : ph) / TILE_SIZE));
  for (let i = 0; i < count; i += 1) {
    let gx = px + 2;
    let gy = py + 2;
    let gw = pw - 4;
    let gh = ph - 4;
    if (horizontal) {
      gx = px + i * TILE_SIZE + 2;
      gw = TILE_SIZE - 4;
    } else {
      gy = py + i * TILE_SIZE + 2;
      gh = TILE_SIZE - 4;
    }
    const grad = horizontal
      ? ctx.createLinearGradient(gx, gy, gx, gy + gh)
      : ctx.createLinearGradient(gx, gy, gx + gw, gy);
    grad.addColorStop(0, 'rgba(150, 212, 242, 0.17)');
    grad.addColorStop(1, 'rgba(84, 148, 190, 0.07)');
    ctx.fillStyle = grad;
    ctx.fillRect(gx, gy, gw, gh);
    ctx.strokeStyle = 'rgba(160, 214, 240, 0.30)';
    ctx.lineWidth = 1;
    ctx.strokeRect(gx + 0.5, gy + 0.5, gw - 1, gh - 1);
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px + 4, py + ph - 4);
  ctx.lineTo(px + pw - 4, py + 4);
  ctx.stroke();

  ctx.strokeStyle = '#22323f';
  ctx.lineWidth = 2;
  ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
}

function drawDeskProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  const grad = ctx.createLinearGradient(px, py, px, py + ph);
  grad.addColorStop(0, '#3b5068');
  grad.addColorStop(0.55, '#2c3d4f');
  grad.addColorStop(1, '#1d2937');
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, px + 2, py + 3, pw - 4, ph - 7, 3);
  ctx.fill();
  ctx.strokeStyle = '#4c647e';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(px + 5, py + 4, pw - 10, 2);

  const monitor = (cx: number, baseY: number, tint: string) => {
    ctx.fillStyle = '#131d27';
    ctx.fillRect(cx - 3, baseY + 8, 6, 4);
    ctx.fillStyle = '#1d2937';
    ctx.fillRect(cx - 11, baseY + 11, 22, 3);
    ctx.fillStyle = '#0a1118';
    drawRoundedRect(ctx, cx - 15, baseY - 5, 30, 15, 2);
    ctx.fill();
    ctx.strokeStyle = '#40566d';
    ctx.lineWidth = 1;
    ctx.stroke();
    const glow = ctx.createLinearGradient(cx, baseY - 3, cx, baseY + 8);
    glow.addColorStop(0, tint);
    glow.addColorStop(1, 'rgba(8, 18, 28, 0.9)');
    ctx.globalAlpha = 0.65;
    ctx.fillStyle = glow;
    ctx.fillRect(cx - 13, baseY - 3, 26, 11);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(cx - 11, baseY - 1, 10, 1);
    ctx.fillRect(cx - 11, baseY + 2, 14, 1);
    ctx.fillRect(cx - 11, baseY + 5, 8, 1);
  };

  if (pw >= 100) {
    monitor(px + pw * 0.28, py + 6, '#5eead4');
    monitor(px + pw * 0.72, py + 6, '#60a5fa');
  } else {
    monitor(px + pw / 2, py + 6, '#5eead4');
  }

  ctx.fillStyle = '#2f4155';
  drawRoundedRect(ctx, px + pw / 2 - 16, py + ph - 15, 32, 8, 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#3d5168';
  ctx.beginPath();
  ctx.ellipse(px + pw / 2 + 24, py + ph - 11, 4, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#c8d4e0';
  ctx.beginPath();
  ctx.arc(px + pw - 14, py + 12, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#6b4f36';
  ctx.beginPath();
  ctx.arc(px + pw - 14, py + 12, 2.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 205, 140, 0.10)';
  ctx.beginPath();
  ctx.arc(px + 14, py + 12, 16, 0, Math.PI * 2);
  ctx.fill();
}

function drawCafeTableProp(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  pw: number,
  ph: number,
) {
  if (pw > ph * 2) {
    const grad = ctx.createLinearGradient(px, py, px, py + ph);
    grad.addColorStop(0, '#6b5236');
    grad.addColorStop(1, '#4a3926');
    ctx.fillStyle = grad;
    drawRoundedRect(ctx, px + 2, py + 4, pw - 4, ph - 8, 5);
    ctx.fill();
    ctx.strokeStyle = '#8a6c47';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    for (let x = px + TILE_SIZE; x < px + pw; x += TILE_SIZE) {
      ctx.beginPath();
      ctx.moveTo(x, py + 6);
      ctx.lineTo(x, py + ph - 6);
      ctx.stroke();
    }
    ctx.fillStyle = '#d8d2c5';
    for (let x = px + TILE_SIZE; x < px + pw; x += TILE_SIZE * 1.5) {
      ctx.beginPath();
      ctx.arc(x, py + ph / 2, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  const cx = px + pw / 2;
  const cy = py + ph / 2;
  const r = Math.min(pw, ph) * 0.33;
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(cx + 2, cy + 5, r + 2, r * 0.75, 0, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(cx - 6, cy - 6, 3, cx, cy, r);
  grad.addColorStop(0, '#7d5f3d');
  grad.addColorStop(1, '#4a3622');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#8f6d45';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle = '#d9d3c6';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#a3d9c0';
  ctx.beginPath();
  ctx.arc(cx - r * 0.65, cy + r * 0.35, r * 0.16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e8e3d8';
  ctx.beginPath();
  ctx.arc(cx + r * 0.6, cy - r * 0.3, r * 0.14, 0, Math.PI * 2);
  ctx.fill();
}

function drawCounterProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  const grad = ctx.createLinearGradient(px, py, px, py + ph);
  grad.addColorStop(0, '#41556a');
  grad.addColorStop(0.5, '#2f3f52');
  grad.addColorStop(1, '#212c39');
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, px + 2, py + 3, pw - 4, ph - 6, 4);
  ctx.fill();
  ctx.strokeStyle = '#546a80';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(px + 4, py + 4, pw - 8, 2.5);

  if (pw >= 100) {
    // Espresso machine
    ctx.fillStyle = '#66788a';
    drawRoundedRect(ctx, px + 10, py + 8, 24, 17, 3);
    ctx.fill();
    ctx.fillStyle = '#39485a';
    ctx.fillRect(px + 13, py + 11, 18, 5);
    ctx.fillStyle = '#aebdcc';
    ctx.fillRect(px + 18, py + 20, 3, 3);
    ctx.fillRect(px + 24, py + 20, 3, 3);
    // Pastry case
    ctx.fillStyle = 'rgba(190, 220, 235, 0.16)';
    drawRoundedRect(ctx, px + 42, py + 8, 26, 17, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(190, 220, 235, 0.35)';
    ctx.stroke();
    ctx.fillStyle = '#c48a52';
    ctx.beginPath();
    ctx.arc(px + 50, py + 17, 3.4, 0, Math.PI * 2);
    ctx.arc(px + 60, py + 17, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#dbe4ec';
  for (let x = px + pw - 52; x < px + pw - 8; x += 14) {
    ctx.beginPath();
    ctx.arc(x, py + 16, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#33261c';
    ctx.beginPath();
    ctx.arc(x, py + 16, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#dbe4ec';
  }
}

function drawChairProp(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.fillStyle = '#17222e';
  drawRoundedRect(ctx, cx - 11, cy - 9, 22, 7, 3);
  ctx.fill();
  ctx.fillStyle = '#263746';
  drawRoundedRect(ctx, cx - 9, cy - 5, 18, 13, 4);
  ctx.fill();
  ctx.strokeStyle = '#3a4f64';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#2f4256';
  ctx.beginPath();
  ctx.arc(cx, cy + 1, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f1821';
  for (const dx of [-7, 7]) {
    ctx.beginPath();
    ctx.arc(cx + dx, cy + 6, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStoolProp(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.beginPath();
  ctx.ellipse(cx + 1, cy + 5, 10, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2b333c';
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#4c5661';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#45515d';
  ctx.beginPath();
  ctx.arc(cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#66747f';
  ctx.beginPath();
  ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawFridgeProp(ctx: CanvasRenderingContext2D, px: number, py: number) {
  const grad = ctx.createLinearGradient(px, py, px + TILE_SIZE, py + TILE_SIZE);
  grad.addColorStop(0, '#6a7c8c');
  grad.addColorStop(0.5, '#51616f');
  grad.addColorStop(1, '#3a4652');
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, px + 3, py + 2, TILE_SIZE - 6, TILE_SIZE - 6, 4);
  ctx.fill();
  ctx.strokeStyle = '#8294a4';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.30)';
  ctx.beginPath();
  ctx.moveTo(px + 6, py + 20);
  ctx.lineTo(px + TILE_SIZE - 6, py + 20);
  ctx.stroke();
  ctx.fillStyle = '#c6d3de';
  ctx.fillRect(px + TILE_SIZE - 11, py + 8, 2.5, 9);
  ctx.fillRect(px + TILE_SIZE - 11, py + 23, 2.5, 7);
  ctx.fillStyle = '#7ef7c0';
  ctx.beginPath();
  ctx.arc(px + 9, py + 8, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawBookshelfProp(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  pw: number,
  ph: number,
) {
  ctx.fillStyle = '#3a2c1d';
  drawRoundedRect(ctx, px + 2, py + 2, pw - 4, ph - 4, 3);
  ctx.fill();
  ctx.strokeStyle = '#5c472e';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (ph >= pw) {
    for (let sy = py + 5; sy < py + ph - 8; sy += 13) {
      let bx = px + 5;
      let i = 0;
      while (bx < px + pw - 6) {
        const bw = 2 + ((i * 7) % 3);
        ctx.fillStyle = BOOK_COLORS[(i + Math.floor(sy)) % BOOK_COLORS.length];
        ctx.fillRect(bx, sy, bw, 8);
        bx += bw + 1.5;
        i += 1;
      }
      ctx.fillStyle = '#241a10';
      ctx.fillRect(px + 4, sy + 9, pw - 8, 2);
    }
  } else {
    let bx = px + 5;
    let i = 0;
    while (bx < px + pw - 6) {
      const bw = 4 + ((i * 5) % 4);
      ctx.fillStyle = BOOK_COLORS[(i * 3) % BOOK_COLORS.length];
      ctx.fillRect(bx, py + 5, bw, ph - 10);
      bx += bw + 2;
      i += 1;
    }
  }
}

function drawPrinterProp(ctx: CanvasRenderingContext2D, px: number, py: number) {
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  drawRoundedRect(ctx, px + 4, py + 6, TILE_SIZE - 6, TILE_SIZE - 8, 4);
  ctx.fill();
  ctx.fillStyle = '#36434f';
  drawRoundedRect(ctx, px + 3, py + 3, TILE_SIZE - 6, TILE_SIZE - 7, 4);
  ctx.fill();
  ctx.strokeStyle = '#4f606f';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#d8e0e7';
  ctx.fillRect(px + 7, py + 6, TILE_SIZE - 14, 7);
  ctx.fillStyle = '#0d141b';
  ctx.fillRect(px + 8, py + 16, TILE_SIZE - 16, 3);
  ctx.fillStyle = '#cfd8e0';
  ctx.fillRect(px + 10, py + 21, TILE_SIZE - 20, 6);
  ctx.fillStyle = '#3ddc97';
  ctx.beginPath();
  ctx.arc(px + TILE_SIZE - 9, py + 9, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawTvProp(ctx: CanvasRenderingContext2D, px: number, py: number, pw: number, ph: number) {
  ctx.fillStyle = '#101921';
  drawRoundedRect(ctx, px + 2, py + 3, pw - 4, ph - 6, 3);
  ctx.fill();
  ctx.strokeStyle = '#2c3b49';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#05090d';
  ctx.fillRect(px + 5, py + 6, pw - 10, ph - 12);
  const bars = ['#3ddc97', '#60a5fa', '#a78bfa', '#f59e0b'];
  for (let i = 0; i < 4; i += 1) {
    ctx.fillStyle = bars[i];
    ctx.globalAlpha = 0.8;
    ctx.fillRect(px + 9 + i * ((pw - 20) / 4), py + 10 + (i % 2) * 3, 6, 2);
  }
  ctx.globalAlpha = 1;
}

function drawLightProp(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.strokeStyle = 'rgba(255, 224, 178, 0.32)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, 9.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 232, 190, 0.92)';
  ctx.beginPath();
  ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawInteractiveProp(
  ctx: CanvasRenderingContext2D,
  prop: MapProp,
  px: number,
  py: number,
  pw: number,
  ph: number,
  highlighted: boolean,
) {
  ctx.fillStyle = highlighted ? '#1e3242' : '#182433';
  drawRoundedRect(ctx, px + 2, py + 3, pw - 4, ph - 6, 5);
  ctx.fill();
  ctx.strokeStyle = highlighted ? '#5eead4' : '#3d526b';
  ctx.lineWidth = highlighted ? 2 : 1.2;
  ctx.stroke();

  if (prop.kind === 'whiteboard' || prop.kind === 'mission-board') {
    ctx.fillStyle = '#dce7f3';
    ctx.fillRect(px + 8, py + 8, pw - 16, ph - 16);
    ctx.fillStyle = prop.kind === 'whiteboard' ? '#7c3aed' : '#0f766e';
    ctx.fillRect(px + 12, py + 11, 22, 3);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(px + 12, py + 17, Math.max(12, pw - 32), 2);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(px + 12, py + 21, Math.max(10, pw - 42), 2);
  } else {
    ctx.fillStyle = '#091119';
    ctx.fillRect(px + 7, py + 7, pw - 14, ph - 14);
    ctx.fillStyle = prop.kind === 'repo-rack' ? '#60a5fa' : '#3ddc97';
    ctx.fillRect(px + 10, py + 11, Math.max(8, pw - 24), 2);
    ctx.fillStyle = '#a78bfa';
    ctx.fillRect(px + 10, py + 16, Math.max(6, pw - 30), 2);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(px + 10, py + 21, Math.max(4, pw - 40), 1.5);
  }
}

function drawProp(
  ctx: CanvasRenderingContext2D,
  prop: MapProp,
  highlighted: boolean,
) {
  const px = prop.x * TILE_SIZE;
  const py = prop.y * TILE_SIZE;
  const pw = prop.w * TILE_SIZE;
  const ph = prop.h * TILE_SIZE;
  const cx = px + pw / 2;
  const cy = py + ph / 2;

  // Soft 2.5D ambient drop shadow for solid furniture & walls
  if (prop.solid && prop.kind !== 'wall') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    drawRoundedRect(ctx, px + 3, py + 7, pw - 4, ph - 4, 6);
    ctx.fill();
  }

  switch (prop.kind) {
    case 'rug': {
      ctx.fillStyle = prop.tint ?? 'rgba(255,255,255,0.05)';
      drawRoundedRect(ctx, px + 3, py + 3, pw - 6, ph - 6, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      drawRoundedRect(ctx, px + 9, py + 9, pw - 18, ph - 18, 6);
      ctx.stroke();
      break;
    }
    case 'wall':
      drawWallProp(ctx, px, py, pw, ph);
      break;
    case 'window':
      drawWindowProp(ctx, px, py, pw, ph);
      break;
    case 'door':
      drawDoorProp(ctx, px, py, pw, ph);
      break;
    case 'partition':
      drawPartitionProp(ctx, px, py, pw, ph);
      break;
    case 'desk':
      drawDeskProp(ctx, px, py, pw, ph);
      break;
    case 'table': {
      const grad = ctx.createLinearGradient(px, py, px, py + ph);
      grad.addColorStop(0, '#37485b');
      grad.addColorStop(1, '#22303f');
      ctx.fillStyle = grad;
      drawRoundedRect(ctx, px + 3, py + 3, pw - 6, ph - 6, 6);
      ctx.fill();
      ctx.strokeStyle = '#485f78';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      drawRoundedRect(ctx, px + 8, py + 8, pw - 16, ph - 16, 3);
      ctx.stroke();
      // Laptop + water bottles on the meeting table
      ctx.fillStyle = '#0d1620';
      drawRoundedRect(ctx, px + pw * 0.24, py + ph * 0.34, 22, 13, 2);
      ctx.fill();
      ctx.fillStyle = '#2f6f9f';
      ctx.fillRect(px + pw * 0.24 + 2, py + ph * 0.34 + 2, 18, 9);
      ctx.fillStyle = 'rgba(200, 230, 245, 0.7)';
      for (let x = px + 16; x < px + pw - 16; x += 26) {
        ctx.beginPath();
        ctx.arc(x, py + ph - 9, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'cafe-table':
      drawCafeTableProp(ctx, px, py, pw, ph);
      break;
    case 'sofa': {
      ctx.fillStyle = '#2c3f52';
      drawRoundedRect(ctx, px + 2, py + 2, pw - 4, ph - 4, 6);
      ctx.fill();
      ctx.strokeStyle = '#415a72';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#354b60';
      drawRoundedRect(ctx, px + 5, py + 5, pw - 10, ph - 10, 4);
      ctx.fill();
      const horizontal = pw >= ph;
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      if (horizontal) {
        ctx.moveTo(cx, py + 6);
        ctx.lineTo(cx, py + ph - 6);
      } else {
        ctx.moveTo(px + 6, cy);
        ctx.lineTo(px + pw - 6, cy);
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      drawRoundedRect(ctx, px + 7, py + 7, (pw - 14) * 0.46, (ph - 14) * 0.7, 3);
      ctx.fill();
      break;
    }
    case 'counter':
      drawCounterProp(ctx, px, py, pw, ph);
      break;
    case 'chair':
      drawChairProp(ctx, cx, cy);
      break;
    case 'stool':
      drawStoolProp(ctx, cx, cy);
      break;
    case 'fridge':
      drawFridgeProp(ctx, px, py);
      break;
    case 'bookshelf':
      drawBookshelfProp(ctx, px, py, pw, ph);
      break;
    case 'printer':
      drawPrinterProp(ctx, px, py);
      break;
    case 'tv':
      drawTvProp(ctx, px, py, pw, ph);
      break;
    case 'light':
      drawLightProp(ctx, cx, cy);
      break;
    case 'plant': {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(cx + 1, cy + 6, 9, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#33291f';
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#227a57';
      ctx.beginPath();
      ctx.arc(cx - 3, cy - 2, 7, 0, Math.PI * 2);
      ctx.arc(cx + 4, cy - 1, 6, 0, Math.PI * 2);
      ctx.arc(cx, cy + 3, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#34a876';
      ctx.beginPath();
      ctx.arc(cx, cy - 2, 4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'mission-board':
    case 'whiteboard':
    case 'task-terminal':
    case 'activity-screen':
    case 'repo-rack':
      drawInteractiveProp(ctx, prop, px, py, pw, ph, highlighted);
      break;
    default:
      break;
  }
}

function drawLighting(ctx: CanvasRenderingContext2D, lobby: LobbyMap) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  for (const prop of lobby.props) {
    if (prop.kind !== 'light') continue;
    const cx = (prop.x + prop.w / 2) * TILE_SIZE;
    const cy = (prop.y + prop.h / 2) * TILE_SIZE;
    const r = TILE_SIZE * 2.6;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    grad.addColorStop(0, 'rgba(255, 214, 150, 0.17)');
    grad.addColorStop(0.5, 'rgba(255, 205, 140, 0.06)');
    grad.addColorStop(1, 'rgba(255, 200, 130, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  for (const prop of lobby.props) {
    if (prop.kind !== 'window') continue;
    const cx = (prop.x + prop.w / 2) * TILE_SIZE;
    const cy = (prop.y + prop.h / 2) * TILE_SIZE;
    const dir = prop.y === 0 ? 1 : -1;
    const r = TILE_SIZE * 2.2;
    const grad = ctx.createRadialGradient(cx, cy + dir * 18, 4, cx, cy + dir * 18, r);
    grad.addColorStop(0, 'rgba(120, 180, 230, 0.15)');
    grad.addColorStop(1, 'rgba(120, 180, 230, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  ctx.restore();
}

function drawAvatar(ctx: CanvasRenderingContext2D, avatar: RenderAvatar, nowMs: number) {
  const cx = avatar.x * TILE_SIZE + TILE_SIZE / 2;
  const cy = avatar.y * TILE_SIZE + TILE_SIZE / 2;
  const isAgent = avatar.type === 'agent';
  const color = isAgent ? '#8b5cf6' : hashColor(avatar.id);

  ctx.save();
  if (!avatar.isLive) ctx.globalAlpha = 0.55;

  // Speaking pulse ring
  if (avatar.speaking) {
    const pulse = 18 + Math.sin(nowMs / 160) * 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(61, 220, 151, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  // Shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 12, 10, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();

  const sitOffset = avatar.sitting ? 2 : 0;

  if (isAgent) {
    // Bot chassis
    ctx.fillStyle = '#2e254e';
    drawRoundedRect(ctx, cx - 10, cy - 5 + sitOffset, 20, 16, 5);
    ctx.fill();
    ctx.strokeStyle = avatar.status === 'working' ? '#3ddc97' : '#a78bfa';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Antenna
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5 + sitOffset);
    ctx.lineTo(cx, cy - 11 + sitOffset);
    ctx.stroke();
    ctx.fillStyle = avatar.status === 'working' ? '#3ddc97' : '#a78bfa';
    ctx.beginPath();
    ctx.arc(cx, cy - 12 + sitOffset, 2.3, 0, Math.PI * 2);
    ctx.fill();

    // Visor
    ctx.fillStyle = '#0e1320';
    drawRoundedRect(ctx, cx - 7, cy - 2 + sitOffset, 14, 7, 2);
    ctx.fill();
    const eyeShiftX = avatar.dir === 'left' ? -1.5 : avatar.dir === 'right' ? 1.5 : 0;
    ctx.fillStyle = '#5eead4';
    ctx.fillRect(cx - 4 + eyeShiftX, cy + 0.5 + sitOffset, 2.5, 2.5);
    ctx.fillRect(cx + 1.5 + eyeShiftX, cy + 0.5 + sitOffset, 2.5, 2.5);
  } else {
    // Human torso / shirt
    ctx.fillStyle = color;
    drawRoundedRect(ctx, cx - 9, cy + 1 + sitOffset, 18, 11, 5);
    ctx.fill();
    ctx.strokeStyle = avatar.isMe ? '#5eead4' : '#0f1722';
    ctx.lineWidth = avatar.isMe ? 1.8 : 1;
    ctx.stroke();

    // Head
    ctx.fillStyle = '#f1cfa8';
    ctx.beginPath();
    ctx.arc(cx, cy - 4 + sitOffset, 7.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#18222e';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Hair cap
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, cy - 6 + sitOffset, 7, Math.PI, 0);
    ctx.fill();

    // Eyes based on facing direction
    if (avatar.dir !== 'up') {
      const dx = avatar.dir === 'left' ? -2 : avatar.dir === 'right' ? 2 : 0;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(cx - 3 + dx, cy - 4 + sitOffset, 1.8, 2);
      ctx.fillRect(cx + 1.2 + dx, cy - 4 + sitOffset, 1.8, 2);
    }
  }

  // Status dot + Nameplate above avatar
  const label = avatar.isMe ? `${avatar.name} (you)` : avatar.name;
  ctx.font = '600 10.5px Inter, system-ui, sans-serif';
  const textW = ctx.measureText(label).width;
  const pillW = textW + 20;
  const pillH = 17;
  const pillX = cx - pillW / 2;
  const pillY = cy - 31;

  ctx.fillStyle = avatar.isMe ? 'rgba(13, 30, 36, 0.92)' : 'rgba(11, 17, 24, 0.88)';
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 5);
  ctx.fill();
  ctx.strokeStyle = avatar.isMe ? 'rgba(94, 234, 212, 0.45)' : 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const dotColor =
    avatar.status === 'working'
      ? '#3ddc97'
      : avatar.status === 'reviewing'
        ? '#a78bfa'
        : avatar.status === 'away' || avatar.status === 'waking'
          ? '#fbbf24'
          : avatar.status === 'online' || avatar.status === 'idle'
            ? '#5eead4'
            : '#64748b';

  ctx.fillStyle = dotColor;
  ctx.beginPath();
  ctx.arc(pillX + 8, pillY + pillH / 2, 2.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#e5eef8';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + 14, pillY + pillH / 2 + 0.5);

  // Live one-line task status, then speech/emote above it.
  const taskText =
    isAgent && avatar.isLive && avatar.activeTask
      ? (() => {
          const task = avatar.activeTask!;
          const idx = task.steps.findIndex((s) => s.status === 'in_progress');
          const step = idx >= 0 ? task.steps[idx].title : '';
          return step ? `Working: ${task.title} · ${step}` : `Working: ${task.title}`;
        })()
      : isAgent && avatar.status === 'working' && avatar.activity
        ? avatar.activity
        : null;

  let stackTop = pillY;

  if (taskText) {
    const clipped = taskText.length > 42 ? `${taskText.slice(0, 40)}…` : taskText;
    ctx.font = '500 9.5px Inter, system-ui, sans-serif';
    const bw = ctx.measureText(clipped).width + 24;
    const bh = 16;
    const bx = cx - bw / 2;
    const by = stackTop - 19;
    ctx.fillStyle = 'rgba(13, 42, 40, 0.94)';
    drawRoundedRect(ctx, bx, by, bw, bh, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.38)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Breathing dot so a working agent reads as live at a glance.
    const phase = (Math.sin(performance.now() / 380) + 1) / 2;
    ctx.globalAlpha = 0.3 + phase * 0.7;
    ctx.fillStyle = '#3ddc97';
    ctx.beginPath();
    ctx.arc(bx + 9, by + bh / 2, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#d7fff5';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(clipped, bx + 15, by + bh / 2 + 0.5);
    stackTop = by;
  }

  const bubbleText = avatar.emote
    ? avatar.emote
    : avatar.typing
      ? '…'
      : avatar.recentSpeech
        ? avatar.recentSpeech
        : null;

  if (bubbleText) {
    const clipped = bubbleText.length > 34 ? `${bubbleText.slice(0, 32)}…` : bubbleText;
    ctx.font = '500 9.5px Inter, system-ui, sans-serif';
    const bw = ctx.measureText(clipped).width + 14;
    const bh = 16;
    const bx = cx - bw / 2;
    const by = stackTop - 19;
    ctx.fillStyle = avatar.emote ? 'rgba(30, 41, 59, 0.96)' : 'rgba(17, 25, 36, 0.94)';
    drawRoundedRect(ctx, bx, by, bw, bh, 5);
    ctx.fill();
    ctx.strokeStyle = isAgent ? 'rgba(167, 139, 250, 0.35)' : 'rgba(94, 234, 212, 0.35)';
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'center';
    ctx.fillText(clipped, cx, by + bh / 2 + 0.5);
  }

  ctx.restore();
}

export function RealModeView({
  state,
  actions,
  voice,
  onSwitchMode,
  onOpenMemberProfile,
  onOpenPanel,
  onSpatialVolumesChange,
}: RealModeViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const lastMinimapDrawRef = useRef(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [render3d, setRender3d] = useState(() => localStorage.getItem('rf_real_renderer') === '3d');
  const render3dRef = useRef(render3d);
  render3dRef.current = render3d;
  // Structural avatar snapshot for the 3D scene (~5 Hz); live x/y flow through
  // avatars3dLiveRef every frame so capsules glide instead of stepping.
  const [avatars3d, setAvatars3d] = useState<Avatar3DData[]>([]);
  const avatars3dLiveRef = useRef<Avatar3DData[] | null>(null);
  const lastAvatar3dSyncRef = useRef(0);
  const [spatialAudio, setSpatialAudio] = useState(true);
  const [showMinimap, setShowMinimap] = useState(true);
  const [activeObject, setActiveObject] = useState<InteractiveObjectId | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<{ type: PrincipalType; id: string } | null>(null);
  const [showLocate, setShowLocate] = useState(false);
  const [activeLobbyId, setActiveLobbyId] = useState<string>(LOBBIES[0].id);
  const activeLobby = useMemo(() => getLobbyById(activeLobbyId), [activeLobbyId]);
  const activeLobbyRef = useRef<LobbyMap>(activeLobby);
  activeLobbyRef.current = activeLobby;

  const myServerPos = useMemo(
    () =>
      (state.realPositions ?? []).find(
        (p) => p.type === state.me.type && p.id === state.me.id,
      ),
    [state.realPositions, state.me.type, state.me.id],
  );

  // Local smooth position & movement refs
  const localPosRef = useRef<{
    x: number;
    y: number;
    dir: RealDirection;
    sitting: boolean;
    emote: string | null;
    emoteUntil: number;
  }>({
    x: myServerPos?.x ?? 6,
    y: myServerPos?.y ?? 9,
    dir: myServerPos?.dir ?? 'down',
    sitting: myServerPos?.sitting ?? false,
    emote: null,
    emoteUntil: 0,
  });

  const [hudZoneId, setHudZoneId] = useState<string | null>(() => zoneAt(localPosRef.current.x, localPosRef.current.y)?.id ?? null);
  const [nearbyObjectProp, setNearbyObjectProp] = useState<MapProp | null>(null);
  const keysPressedRef = useRef(new Set<string>());
  const pathQueueRef = useRef<{ x: number; y: number }[]>([]);
  const targetTileRef = useRef<{ x: number; y: number } | null>(null);
  const remoteSmoothRef = useRef(new Map<string, { x: number; y: number }>());
  const lastBroadcastAtRef = useRef(0);
  const lastSentPosRef = useRef({ x: -1, y: -1, dir: 'down' as RealDirection, sitting: false, emote: '' });

  const myPresence = state.presence.find((p) => p.type === state.me.type && p.id === state.me.id);
  const [myStatus, setMyStatus] = useState<PresenceEntry['status']>(myPresence?.status ?? 'online');

  useEffect(() => {
    localStorage.setItem('rf_real_renderer', render3d ? '3d' : '2d');
  }, [render3d]);

  useEffect(() => {
    if (myPresence?.status && myPresence.status !== 'offline') {
      setMyStatus(myPresence.status);
    }
  }, [myPresence?.status]);

  // Keep latest state in a ref for the 60fps canvas loop
  const stateRef = useRef(state);
  stateRef.current = state;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // Camera that produced the pixels currently on screen; click hit-testing uses
  // exactly this instead of re-deriving a camera that may have drifted.
  const viewRef = useRef<{
    z: number;
    camX: number;
    camY: number;
    logicalW: number;
    logicalH: number;
  } | null>(null);
  const spatialAudioRef = useRef(spatialAudio);
  spatialAudioRef.current = spatialAudio;

  // Compute all renderable avatars (humans + agents)
  const buildAvatars = useCallback((): RenderAvatar[] => {
    const s = stateRef.current;
    const v = voiceRef.current;
    const now = Date.now();
    const presenceByKey = new Map(s.presence.map((p) => [`${p.type}:${p.id}`, p]));
    const posByKey = new Map((s.realPositions ?? []).map((p) => [`${p.type}:${p.id}`, p]));
    const typingSet = new Set((s.typing ?? []).filter((t) => t.expiresAt > now).map((t) => `${t.type}:${t.id}`));
    const speakingPeers = new Set(v.speaking);
    const voiceByPrincipal = new Map<string, VoiceParticipant>();
    for (const vp of s.voice ?? []) voiceByPrincipal.set(`${vp.type}:${vp.id}`, vp);

    const recentMessagesByPrincipal = new Map<string, string>();
    for (let i = s.messages.length - 1; i >= Math.max(0, s.messages.length - 12); i -= 1) {
      const m = s.messages[i];
      if (m.senderType === 'system') continue;
      const ageMs = now - new Date(m.createdAt).getTime();
      if (ageMs <= 6500) {
        const key = `${m.senderType}:${m.senderId}`;
        if (!recentMessagesByPrincipal.has(key)) {
          recentMessagesByPrincipal.set(key, m.content.replace(/\s+/g, ' ').trim());
        }
      }
    }

    let agentIdx = 0;
    const avatars: RenderAvatar[] = [];

    for (const member of s.members) {
      const key = `${member.type}:${member.id}`;
      const isMe = member.type === s.me.type && member.id === s.me.id;
      const pEntry = presenceByKey.get(key);
      const status = pEntry?.status ?? 'offline';
      const isLive = status !== 'offline';

      // Only show online/active humans or agents on the office floor
      if (!isMe && member.type === 'user' && !isLive && !posByKey.has(key)) {
        continue;
      }

      const activeTask =
        s.tasks.find(
          (t) => t.assigneeType === member.type && t.assigneeId === member.id && t.status === 'doing',
        ) ?? null;

      let x = 6;
      let y = 9;
      let dir: RealDirection = 'down';
      let sitting = false;
      let emote: string | null = null;

      if (isMe) {
        const local = localPosRef.current;
        x = local.x;
        y = local.y;
        dir = local.dir;
        sitting = local.sitting;
        emote = local.emoteUntil > now ? local.emote : null;
      } else {
        const serverPos = posByKey.get(key);
        if (serverPos) {
          x = serverPos.x;
          y = serverPos.y;
          dir = serverPos.dir;
          sitting = Boolean(serverPos.sitting);
          emote = serverPos.emote ?? null;
        } else if (member.type === 'agent') {
          const spot = defaultAgentSpot(agentIdx, status, activeLobbyRef.current);
          x = spot.x;
          y = spot.y;
          dir = spot.dir;
          sitting = status === 'working' || status === 'reviewing';
        }
        const prev = remoteSmoothRef.current.get(key);
        if (prev) {
          x = prev.x + (x - prev.x) * 0.25;
          y = prev.y + (y - prev.y) * 0.25;
        }
        remoteSmoothRef.current.set(key, { x, y });
      }

      if (member.type === 'agent') agentIdx += 1;

      const vp = voiceByPrincipal.get(key);
      const speaking = isMe
        ? speakingPeers.has('self')
        : vp
          ? speakingPeers.has(vp.peerId)
          : false;

      avatars.push({
        key,
        type: member.type,
        id: member.id,
        name: member.name,
        x,
        y,
        dir,
        zone: zoneAt(x, y, activeLobbyRef.current)?.id ?? null,
        sitting,
        emote,
        status,
        activity: pEntry?.activity ?? '',
        activeTask,
        isMe,
        isLive,
        speaking,
        recentSpeech: recentMessagesByPrincipal.get(key) ?? null,
        typing: typingSet.has(key),
      });
    }

    return avatars;
  }, []);

  const drawMinimap = useCallback((lobby: LobbyMap, frameAvatars: RenderAvatar[]) => {
    const mini = minimapRef.current;
    if (!mini) return;
    const mctx = mini.getContext('2d');
    if (!mctx) return;
    const mw = mini.width;
    const mh = mini.height;
    const sx = mw / MAP_COLS;
    const sy = mh / MAP_ROWS;
    // Backing store is 2x the 144x96 CSS box; scale marker strokes/sizes by the
    // same factor so their on-screen footprint matches the audited pixel sizes.
    const s = mw / 144;
    mctx.fillStyle = '#090e14';
    mctx.fillRect(0, 0, mw, mh);

    for (const zone of lobby.zones) {
      mctx.fillStyle = zone.private ? 'rgba(167, 139, 250, 0.20)' : 'rgba(255, 255, 255, 0.08)';
      mctx.fillRect(
        zone.x1 * sx,
        zone.y1 * sy,
        (zone.x2 - zone.x1 + 1) * sx,
        (zone.y2 - zone.y1 + 1) * sy,
      );
      mctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      mctx.lineWidth = s;
      mctx.strokeRect(
        zone.x1 * sx + s / 2,
        zone.y1 * sy + s / 2,
        (zone.x2 - zone.x1 + 1) * sx - s,
        (zone.y2 - zone.y1 + 1) * sy - s,
      );
    }
    for (const prop of lobby.props) {
      if (!prop.solid || prop.kind === 'window' || prop.kind === 'door') continue;
      mctx.fillStyle =
        prop.kind === 'wall'
          ? '#2c3b4a'
          : prop.kind === 'partition'
            ? 'rgba(120, 180, 210, 0.35)'
            : '#263445';
      mctx.fillRect(prop.x * sx, prop.y * sy, prop.w * sx, prop.h * sy);
    }
    for (const av of frameAvatars) {
      const ax = (av.x + 0.5) * sx;
      const ay = (av.y + 0.5) * sy;
      if (av.isMe) {
        // Soft 'you are here' pulse driven by the clock, no extra state.
        const phase = Math.sin(Date.now() / 700);
        mctx.strokeStyle = `rgba(94, 234, 212, ${(0.35 + phase * 0.15).toFixed(3)})`;
        mctx.lineWidth = 1.5 * s;
        mctx.beginPath();
        mctx.arc(ax, ay, (7.5 + phase * 1.5) * s, 0, Math.PI * 2);
        mctx.stroke();

        mctx.fillStyle = '#5eead4';
        mctx.beginPath();
        mctx.arc(ax, ay, 5 * s, 0, Math.PI * 2);
        mctx.fill();
        mctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        mctx.lineWidth = 1.5 * s;
        mctx.beginPath();
        mctx.arc(ax, ay, 5.75 * s, 0, Math.PI * 2);
        mctx.stroke();
      } else {
        mctx.fillStyle = av.type === 'agent' ? '#a78bfa' : '#3ddc97';
        mctx.beginPath();
        mctx.arc(ax, ay, 2.6 * s, 0, Math.PI * 2);
        mctx.fill();
      }
    }
  }, []);

  const syncPositionToServer = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - lastBroadcastAtRef.current < 75) return;
      const local = localPosRef.current;
      const emote = local.emoteUntil > now ? local.emote : null;
      const prev = lastSentPosRef.current;
      const moved =
        Math.abs(local.x - prev.x) >= 0.05 ||
        Math.abs(local.y - prev.y) >= 0.05 ||
        local.dir !== prev.dir ||
        local.sitting !== prev.sitting ||
        (emote ?? '') !== prev.emote;
      if (!moved && !force) return;

      lastBroadcastAtRef.current = now;
      lastSentPosRef.current = {
        x: local.x,
        y: local.y,
        dir: local.dir,
        sitting: local.sitting,
        emote: emote ?? '',
      };
      const z = zoneAt(local.x, local.y, activeLobbyRef.current)?.id ?? null;
      actions.moveInRealMode({
        x: Math.round(local.x * 10) / 10,
        y: Math.round(local.y * 10) / 10,
        dir: local.dir,
        zone: z,
        sitting: local.sitting,
        emote,
      });
    },
    [actions],
  );

  // Enter Real Mode once per mount. Reading these from effect deps would re-run
  // on every render (they get a new identity whenever App re-renders), which
  // re-broadcast the position on every incoming event and fed a send/echo loop.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const syncPositionRef = useRef(syncPositionToServer);
  syncPositionRef.current = syncPositionToServer;

  useEffect(() => {
    actionsRef.current.enterRealMode();
    syncPositionRef.current(true);
    return () => actionsRef.current.leaveRealMode();
  }, []);

  // Reset spatial volumes when leaving Real Mode
  useEffect(() => {
    return () => {
      onSpatialVolumesChange(null);
    };
  }, [onSpatialVolumesChange]);

  // Keyboard movement + shortcuts (only when focus isn't inside an input/textarea/select)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 'escape') {
        setActiveObject(null);
        setSelectedPerson(null);
        setShowLocate(false);
        return;
      }
      if (key === 'x' || key === 'e') {
        const near = nearestInteractiveObject(localPosRef.current.x, localPosRef.current.y, activeLobbyRef.current);
        if (near?.interactiveId) {
          event.preventDefault();
          setActiveObject((curr) => (curr === near.interactiveId ? null : near.interactiveId!));
        }
        return;
      }
      if (key === 'c') {
        if (isChairTile(localPosRef.current.x, localPosRef.current.y, activeLobbyRef.current)) {
          localPosRef.current.sitting = !localPosRef.current.sitting;
          syncPositionToServer(true);
        }
        return;
      }
      if (['1', '2', '3', '4', '5'].includes(key)) {
        const emoji = EMOTE_CHOICES[Number(key) - 1];
        if (emoji) {
          localPosRef.current.emote = emoji;
          localPosRef.current.emoteUntil = Date.now() + 2600;
          syncPositionToServer(true);
        }
        return;
      }

      const code = event.code;
      const moveCodes = new Set([
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'ShiftLeft',
        'ShiftRight',
      ]);
      if (moveCodes.has(code)) {
        if (code.startsWith('Arrow')) event.preventDefault();
        keysPressedRef.current.add(code);
        pathQueueRef.current = [];
        targetTileRef.current = null;
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      keysPressedRef.current.delete(event.code);
    };

    const clearKeys = () => {
      keysPressedRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', clearKeys);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', clearKeys);
    };
  }, [syncPositionToServer]);

  // Periodically update nearby HUD & spatial audio volumes (~5Hz)
  const [nearbyPeople, setNearbyPeople] = useState<RenderAvatar[]>([]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const avatars = buildAvatars();
      const me = avatars.find((a) => a.isMe);
      if (!me) return;

      const z = zoneAt(me.x, me.y, activeLobbyRef.current)?.id ?? null;
      setHudZoneId((prev) => (prev === z ? prev : z));
      setNearbyObjectProp(nearestInteractiveObject(me.x, me.y, activeLobbyRef.current));

      const nearby: RenderAvatar[] = [];
      for (const other of avatars) {
        if (other.isMe) continue;
        const res = computeSpatialAudio(me, other, activeLobbyRef.current);
        if (res.inRange) nearby.push(other);
      }
      setNearbyPeople(nearby);

      if (!spatialAudioRef.current) {
        onSpatialVolumesChange(null);
      } else {
        const volumes: Record<string, number> = {};
        for (const vp of stateRef.current.voice ?? []) {
          if (vp.peerId === voiceRef.current.selfPeerId) continue;
          const match = avatars.find((a) => a.type === vp.type && a.id === vp.id);
          if (!match) {
            volumes[vp.peerId] = 0;
          } else {
            volumes[vp.peerId] = computeSpatialAudio(me, match, activeLobbyRef.current).gain;
          }
        }
        onSpatialVolumesChange(volumes);
      }
    }, 180);
    return () => window.clearInterval(timer);
  }, [buildAvatars, onSpatialVolumesChange]);

  // Main 60fps canvas animation & physics loop.
  // Runs for the lifetime of the view: the callbacks it needs are read through
  // refs so a re-render never tears down/restarts the loop (which used to reset
  // the frame clock and produce a negative dt, moving avatars backwards).
  const buildAvatarsRef = useRef(buildAvatars);
  buildAvatarsRef.current = buildAvatars;

  useEffect(() => {
    let rafId = 0;
    let lastTime = 0;

    const frame = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));
      lastTime = now;

      // Update local movement
      const lobby = activeLobbyRef.current;
      const keys = keysPressedRef.current;
      let vx = 0;
      let vy = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) vy -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) vy += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) vx -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) vx += 1;

      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
      const local = localPosRef.current;

      // Safety net only: sub-stepped collision keeps the avatar out of geometry,
      // but if it ever starts inside it, snap to the truly nearest walkable spot
      // and cancel motion rather than sliding to the far side of a wall.
      if (!isWalkable(local.x, local.y, lobby)) {
        const safe = findNearestWalkable(local.x, local.y, lobby);
        local.x = safe.x;
        local.y = safe.y;
        pathQueueRef.current = [];
        targetTileRef.current = null;
        syncPositionRef.current(true);
      }

      if (vx !== 0 || vy !== 0) {
        const len = Math.hypot(vx, vy);
        if (Math.abs(vx) >= Math.abs(vy)) {
          local.dir = vx > 0 ? 'right' : 'left';
        } else {
          local.dir = vy > 0 ? 'down' : 'up';
        }
        slideMove(local, ((vx / len) * speed) * dt, ((vy / len) * speed) * dt, lobby);
        local.sitting = isChairTile(local.x, local.y, lobby);
        syncPositionRef.current(false);
      } else if (pathQueueRef.current.length > 0) {
        const waypoint = pathQueueRef.current[0];
        const dx = waypoint.x - local.x;
        const dy = waypoint.y - local.y;
        const dist = Math.hypot(dx, dy);
        const step = CLICK_SPEED * dt;

        if (dist <= step) {
          // Land exactly on the waypoint when legal; every hop was LOS-validated.
          if (isWalkable(waypoint.x, waypoint.y, lobby)) {
            local.x = waypoint.x;
            local.y = waypoint.y;
            pathQueueRef.current.shift();
          } else if (slideMove(local, dx, dy, lobby) === 0) {
            pathQueueRef.current = [];
          }
        } else {
          const ratio = slideMove(local, (dx / dist) * step, (dy / dist) * step, lobby);
          // Blocked mid-hop: stop cleanly instead of grinding until the unstuck
          // guard fires and makes it look like the avatar walked off elsewhere.
          if (ratio === 0) pathQueueRef.current = [];
        }

        if (Math.abs(dx) >= Math.abs(dy)) local.dir = dx > 0 ? 'right' : 'left';
        else local.dir = dy > 0 ? 'down' : 'up';

        if (pathQueueRef.current.length === 0) {
          targetTileRef.current = null;
          local.sitting = isChairTile(local.x, local.y, lobby);
          syncPositionRef.current(true);
        } else {
          local.sitting = false;
          syncPositionRef.current(false);
        }
      }

      // Render main map canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(300, rect.width);
        const h = Math.max(240, rect.height);
        const targetW = Math.round(w * dpr);
        const targetH = Math.round(h * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.fillStyle = '#070b10';
          ctx.fillRect(0, 0, w, h);

          const z = zoomRef.current;
          const worldW = MAP_COLS * TILE_SIZE;
          const worldH = MAP_ROWS * TILE_SIZE;
          const mePxX = (local.x + 0.5) * TILE_SIZE;
          const mePxY = (local.y + 0.5) * TILE_SIZE;

          // Smooth camera centered on player, clamped neatly if viewport is larger than world
          const viewWorldW = w / z;
          const viewWorldH = h / z;
          let camX = mePxX - viewWorldW / 2;
          let camY = mePxY - viewWorldH / 2;
          if (viewWorldW >= worldW) camX = -(viewWorldW - worldW) / 2;
          else camX = Math.max(-24, Math.min(worldW - viewWorldW + 24, camX));
          if (viewWorldH >= worldH) camY = -(viewWorldH - worldH) / 2;
          else camY = Math.max(-24, Math.min(worldH - viewWorldH + 24, camY));

          viewRef.current = { z, camX, camY, logicalW: w, logicalH: h };

          ctx.save();
          ctx.scale(z, z);
          ctx.translate(-camX, -camY);

          // Base floor
          ctx.fillStyle = '#0c131b';
          ctx.fillRect(0, 0, worldW, worldH);

          // Zones with textured floors
          const myZone = zoneAt(local.x, local.y, lobby);
          for (const zone of lobby.zones) {
            const zx = zone.x1 * TILE_SIZE;
            const zy = zone.y1 * TILE_SIZE;
            const zw = (zone.x2 - zone.x1 + 1) * TILE_SIZE;
            const zh = (zone.y2 - zone.y1 + 1) * TILE_SIZE;
            ctx.fillStyle = zone.floorColor;
            ctx.fillRect(zx, zy, zw, zh);
            const pattern = getFloorPattern(ctx, zone.floorStyle ?? 'carpet');
            if (pattern) {
              ctx.fillStyle = pattern;
              ctx.fillRect(zx, zy, zw, zh);
            }

            if (zone.private) {
              const activePrivate = myZone?.id === zone.id;
              ctx.strokeStyle = activePrivate
                ? 'rgba(167, 139, 250, 0.55)'
                : 'rgba(167, 139, 250, 0.14)';
              ctx.lineWidth = activePrivate ? 2 : 1;
              ctx.strokeRect(zx + 1, zy + 1, zw - 2, zh - 2);
            }

            // Zone floor watermark label
            ctx.font = '600 9.5px JetBrains Mono, monospace';
            ctx.fillStyle = zone.private ? 'rgba(196, 181, 253, 0.40)' : 'rgba(148, 163, 184, 0.30)';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(
              zone.private ? `${zone.label.toUpperCase()} · PRIVATE` : zone.label.toUpperCase(),
              zx + 9,
              zy + 7,
            );
          }

          drawLighting(ctx, lobby);

          // Proximity ring around self (when not in private room)
          if (!myZone?.private) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(mePxX, mePxY, PROXIMITY_RADIUS * TILE_SIZE, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(94, 234, 212, 0.035)';
            ctx.fill();
            ctx.setLineDash([5, 5]);
            ctx.strokeStyle = 'rgba(94, 234, 212, 0.24)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();
          }

          // Click-to-move path & target marker
          if (pathQueueRef.current.length > 0) {
            ctx.save();
            ctx.strokeStyle = 'rgba(94, 234, 212, 0.35)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(mePxX, mePxY);
            for (const pt of pathQueueRef.current) {
              ctx.lineTo((pt.x + 0.5) * TILE_SIZE, (pt.y + 0.5) * TILE_SIZE);
            }
            ctx.stroke();
            ctx.restore();
          }
          if (targetTileRef.current) {
            const tx = (targetTileRef.current.x + 0.5) * TILE_SIZE;
            const ty = (targetTileRef.current.y + 0.5) * TILE_SIZE;
            ctx.strokeStyle = 'rgba(94, 234, 212, 0.75)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(tx, ty, 8, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Props & Interactive Objects
          const nearObj = nearestInteractiveObject(local.x, local.y, lobby);
          for (const prop of lobby.props) {
            drawProp(ctx, prop, Boolean(nearObj && nearObj.id === prop.id));
          }

          // Floating [X] prompt near interactive object
          if (nearObj && nearObj.label) {
            const ox = (nearObj.x + nearObj.w / 2) * TILE_SIZE;
            const oy = nearObj.y * TILE_SIZE - 8;
            const label = `[X] ${nearObj.label}`;
            ctx.font = '600 10px Inter, system-ui, sans-serif';
            const lw = ctx.measureText(label).width + 14;
            ctx.fillStyle = 'rgba(13, 27, 36, 0.94)';
            drawRoundedRect(ctx, ox - lw / 2, oy - 16, lw, 18, 5);
            ctx.fill();
            ctx.strokeStyle = '#5eead4';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#5eead4';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, ox, oy - 7);
          }

          // Avatars sorted by Y so lower characters overlap naturally
          const avatars = buildAvatarsRef.current().sort((a, b) => a.y - b.y);
          const nowEpoch = Date.now();
          for (const avatar of avatars) {
            drawAvatar(ctx, avatar, nowEpoch);
          }

          ctx.restore();
          ctx.restore();

          // Screen-space vignette to focus the room
          const vignette = ctx.createRadialGradient(
            targetW / 2,
            targetH / 2,
            Math.min(targetW, targetH) * 0.34,
            targetW / 2,
            targetH / 2,
            Math.max(targetW, targetH) * 0.72,
          );
          vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
          vignette.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
          ctx.fillStyle = vignette;
          ctx.fillRect(0, 0, targetW, targetH);

          // Minimap is drawn independently below so it stays live in 3D mode.
        }
      }

      const frameAvatars = buildAvatarsRef.current();
      // Throttle the minimap to ~12fps; it stays live in both 2D and 3D.
      if (now - lastMinimapDrawRef.current >= 1000 / 12) {
        lastMinimapDrawRef.current = now;
        drawMinimap(lobby, frameAvatars);
      }

      // 3D scene: positions every frame, structure throttled to keep React quiet.
      const live3d = frameAvatars.map(toAvatar3DData);
      avatars3dLiveRef.current = live3d;
      if (render3dRef.current && performance.now() - lastAvatar3dSyncRef.current > 200) {
        lastAvatar3dSyncRef.current = performance.now();
        setAvatars3d(live3d);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  function walkToTile(tx: number, ty: number) {
    const lobby = activeLobbyRef.current;
    const path = findTilePath(localPosRef.current.x, localPosRef.current.y, tx, ty, lobby);
    if (path.length > 0) {
      pathQueueRef.current = path;
      targetTileRef.current = path[path.length - 1];
    }
  }

  function handle3DWalkTo(worldX: number, worldY: number) {
    setSelectedPerson(null);
    setActiveObject(null);
    const exactX = Math.max(1, Math.min(MAP_COLS - 2, worldX - 0.5));
    const exactY = Math.max(1, Math.min(MAP_ROWS - 2, worldY - 0.5));
    walkToTile(exactX, exactY);
  }

  function handle3DPropClick(prop: MapProp) {
    if (!prop.interactiveId) return;
    setSelectedPerson(null);
    setActiveObject(prop.interactiveId);
    const standY = Math.min(MAP_ROWS - 2, prop.y + prop.h);
    const standX = prop.x + Math.floor(prop.w / 2);
    walkToTile(standX, standY);
  }

  function handle3DAvatarClick(type: PrincipalType, id: string) {
    setSelectedPerson({ type, id });
    setActiveObject(null);
  }

  function handleCanvasClick(event: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (document.activeElement instanceof HTMLElement && document.activeElement !== canvas) {
      document.activeElement.blur();
    }

    const rect = canvas.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const clickY = event.clientY - rect.top;

    // Hit-test against the exact camera that drew the pixels the user clicked.
    // Fall back to deriving it only if no frame has rendered yet.
    const view = viewRef.current;
    let z: number;
    let camX: number;
    let camY: number;
    let scaleX = 1;
    let scaleY = 1;
    if (view) {
      z = view.z;
      camX = view.camX;
      camY = view.camY;
      // The canvas backing store is sized from logical w/h, then CSS-stretched
      // to the element box. Undo that stretch so clicks map 1:1 to the bitmap.
      if (rect.width > 0) scaleX = view.logicalW / rect.width;
      if (rect.height > 0) scaleY = view.logicalH / rect.height;
    } else {
      z = zoomRef.current;
      const w = Math.max(300, rect.width);
      const h = Math.max(240, rect.height);
      const worldW = MAP_COLS * TILE_SIZE;
      const worldH = MAP_ROWS * TILE_SIZE;
      const local = localPosRef.current;
      const mePxX = (local.x + 0.5) * TILE_SIZE;
      const mePxY = (local.y + 0.5) * TILE_SIZE;
      const viewWorldW = w / z;
      const viewWorldH = h / z;
      camX = mePxX - viewWorldW / 2;
      camY = mePxY - viewWorldH / 2;
      if (viewWorldW >= worldW) camX = -(viewWorldW - worldW) / 2;
      else camX = Math.max(-24, Math.min(worldW - viewWorldW + 24, camX));
      if (viewWorldH >= worldH) camY = -(viewWorldH - worldH) / 2;
      else camY = Math.max(-24, Math.min(worldH - viewWorldH + 24, camY));
    }

    const worldClickX = (clickX * scaleX) / z + camX;
    const worldClickY = (clickY * scaleY) / z + camY;
    const tileX = Math.floor(worldClickX / TILE_SIZE);
    const tileY = Math.floor(worldClickY / TILE_SIZE);

    // 1. Check if user clicked an avatar
    const avatars = buildAvatars();
    for (const av of avatars) {
      if (av.isMe) continue;
      const ax = (av.x + 0.5) * TILE_SIZE;
      const ay = (av.y + 0.5) * TILE_SIZE;
      if (Math.hypot(worldClickX - ax, worldClickY - ay) <= 22) {
        setSelectedPerson({ type: av.type, id: av.id });
        setActiveObject(null);
        return;
      }
    }

    // 2. Check if user clicked an interactive object
    const clickedProp = activeLobbyRef.current.props.find(
      (p) =>
        p.interactiveId &&
        tileX >= p.x &&
        tileX < p.x + p.w &&
        tileY >= p.y &&
        tileY < p.y + p.h,
    );
    if (clickedProp?.interactiveId) {
      setSelectedPerson(null);
      setActiveObject(clickedProp.interactiveId);
      // Also walk up to it (or as close as its geometry allows)
      const standY = Math.min(MAP_ROWS - 2, clickedProp.y + clickedProp.h);
      const standX = clickedProp.x + Math.floor(clickedProp.w / 2);
      walkToTile(standX, standY);
      return;
    }

    // 3. Otherwise walk straight/diagonally to the exact clicked spot
    setSelectedPerson(null);
    setActiveObject(null);
    const exactX = Math.max(1, Math.min(MAP_COLS - 2, worldClickX / TILE_SIZE - 0.5));
    const exactY = Math.max(1, Math.min(MAP_ROWS - 2, worldClickY / TILE_SIZE - 0.5));
    walkToTile(exactX, exactY);
  }

  function handleMinimapClick(event: React.MouseEvent<HTMLCanvasElement>) {
    const mini = minimapRef.current;
    if (!mini) return;
    const rect = mini.getBoundingClientRect();
    const tx = Math.floor(((event.clientX - rect.left) / rect.width) * MAP_COLS);
    const ty = Math.floor(((event.clientY - rect.top) / rect.height) * MAP_ROWS);
    walkToTile(tx, ty);
  }

  function triggerEmote(emoji: string) {
    localPosRef.current.emote = emoji;
    localPosRef.current.emoteUntil = Date.now() + 2600;
    syncPositionToServer(true);
  }

  function walkToMember(member: Member) {
    const avatars = buildAvatars();
    const target = avatars.find((a) => a.type === member.type && a.id === member.id);
    if (!target) {
      actions.notify(`${member.name} is offline`);
      return;
    }
    const candidates = [
      { x: Math.round(target.x) + 1, y: Math.round(target.y) },
      { x: Math.round(target.x) - 1, y: Math.round(target.y) },
      { x: Math.round(target.x), y: Math.round(target.y) + 1 },
      { x: Math.round(target.x), y: Math.round(target.y) - 1 },
    ];
    for (const c of candidates) {
      if (isWalkable(c.x, c.y, activeLobbyRef.current)) {
        walkToTile(c.x, c.y);
        setShowLocate(false);
        return;
      }
    }
  }

  const currentZone = activeLobby.zones.find((z) => z.id === hudZoneId) ?? null;
  const selectedMember = selectedPerson
    ? state.members.find((m) => m.type === selectedPerson.type && m.id === selectedPerson.id) ?? null
    : null;
  const selectedPresence = selectedMember
    ? state.presence.find((p) => p.type === selectedMember.type && p.id === selectedMember.id)
    : undefined;
  const selectedTask = selectedMember
    ? state.tasks.find(
        (t) => t.assigneeType === selectedMember.type && t.assigneeId === selectedMember.id && t.status === 'doing',
      ) ?? null
    : null;

  const openDecisions = state.decisions.filter((d) => d.status === 'open');
  const openQuestions = state.questions.filter((q) => q.status === 'open');
  const activeTasks = state.tasks.filter((t) => t.status !== 'done');

  function switchLobby(lobbyId: string) {
    const next = getLobbyById(lobbyId);
    setActiveLobbyId(next.id);
    activeLobbyRef.current = next;
    pathQueueRef.current = [];
    targetTileRef.current = null;
    localPosRef.current.x = next.spawn.x;
    localPosRef.current.y = next.spawn.y;
    localPosRef.current.sitting = false;
    setActiveObject(null);
    setSelectedPerson(null);
    setHudZoneId(zoneAt(next.spawn.x, next.spawn.y, next)?.id ?? null);
    syncPositionToServer(true);
  }

  return (
    <div className="rm-root">
      <div className="rm-stage" ref={containerRef}>
        {render3d ? (
          <Suspense fallback={<div className="rm-3d-loading">Building 3D office…</div>}>
            <Real3DScene
              lobby={activeLobby}
              zoom={zoom}
              avatars={avatars3d}
              avatarsRef={avatars3dLiveRef}
              highlightedPropId={nearbyObjectProp?.id ?? null}
              onWalkTo={handle3DWalkTo}
              onPropClick={handle3DPropClick}
              onAvatarClick={handle3DAvatarClick}
            />
          </Suspense>
        ) : (
          <canvas
            ref={canvasRef}
            className="rm-canvas"
            onClick={handleCanvasClick}
          />
        )}

        {/* Top-left Gather Zone & Nearby HUD */}
        <div className="rm-hud-tl">
          <div className="rm-lobby-switcher" role="tablist" aria-label="Real Mode Lobbies">
            {LOBBIES.map((lobby) => (
              <button
                key={lobby.id}
                type="button"
                role="tab"
                aria-selected={lobby.id === activeLobby.id}
                className={`rm-lobby-pill ${lobby.id === activeLobby.id ? 'is-active' : ''}`}
                style={{ '--lobby-accent': lobby.accentColor } as React.CSSProperties}
                title={lobby.subtitle}
                onClick={() => switchLobby(lobby.id)}
              >
                <span className="rm-lobby-dot" aria-hidden="true" />
                <span>{lobby.name}</span>
              </button>
            ))}
          </div>

          <div className={`rm-zone-badge ${currentZone?.private ? 'is-private' : ''}`}>
            <span className="rm-zone-dot" aria-hidden="true" />
            <span>{currentZone ? currentZone.label : 'Hallway'}</span>
            {currentZone?.private ? <em>Private Space</em> : null}
          </div>

          <div className="rm-nearby">
            <span className="rm-nearby-label">
              {nearbyPeople.length > 0
                ? `In range (${nearbyPeople.length}):`
                : currentZone?.private
                  ? 'Alone in private space'
                  : 'Walk near someone to talk'}
            </span>
            {nearbyPeople.map((person) => (
              <button
                key={person.key}
                type="button"
                className={`rm-nearby-chip ${person.type === 'agent' ? 'agent' : ''}`}
                onClick={() => setSelectedPerson({ type: person.type, id: person.id })}
              >
                {person.type === 'agent' ? <BotIcon size={11} /> : <UsersIcon size={11} />}
                <span>{person.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Top-right Controls & Nearby Object Prompt */}
        <div className="rm-hud-tr">
          {nearbyObjectProp?.interactiveId ? (
            <button
              type="button"
              className="rm-interact-btn"
              onClick={() => setActiveObject(nearbyObjectProp.interactiveId!)}
            >
              <span className="rm-interact-label">
                <kbd className="rm-kbd">E</kbd> Open {nearbyObjectProp.label}
              </span>
            </button>
          ) : null}
          <button
            type="button"
            className={`rm-hud-btn rm-render-toggle ${render3d ? 'is-3d' : ''}`}
            aria-pressed={render3d}
            title={render3d ? 'Switch to 2D top-down view' : 'Switch to 3D isometric view'}
            onClick={() => setRender3d((v) => !v)}
          >
            {render3d ? '3D' : '2D'}
          </button>
          <div className="rm-zoom-group">
            <button
              type="button"
              className="rm-hud-btn"
              title="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.75, Math.round((z - 0.15) * 100) / 100))}
            >
              −
            </button>
            <button
              type="button"
              className="rm-hud-btn"
              title="Reset zoom"
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="rm-hud-btn"
              title="Zoom in"
              onClick={() => setZoom((z) => Math.min(1.5, Math.round((z + 0.15) * 100) / 100))}
            >
              +
            </button>
          </div>
          <button
            type="button"
            className="rm-hud-btn"
            onClick={() => setShowMinimap((v) => !v)}
          >
            {showMinimap ? 'Hide map' : 'Map'}
          </button>
        </div>

        {/* Interactive Object Popover */}
        {activeObject ? (
          <div className="rm-inspector" role="dialog" aria-label="Room object details">
            <header className="rm-inspector-head">
              <strong>
                {activeObject === 'mission-board'
                  ? 'Mission Board'
                  : activeObject === 'task-terminal'
                    ? 'Task Terminal'
                    : activeObject === 'whiteboard'
                      ? 'Decision Whiteboard'
                      : activeObject === 'repo-rack'
                        ? 'Repository Rack'
                        : 'Room Standup Activity'}
              </strong>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close inspector"
                onClick={() => setActiveObject(null)}
              >
                <XIcon size={14} />
              </button>
            </header>

            <div className="rm-inspector-body">
              {activeObject === 'mission-board' ? (
                <>
                  <p className="rm-inspector-main">
                    {state.mission.objective || 'No mission objective set yet.'}
                  </p>
                  <p className="rm-inspector-sub">
                    Phase: <strong>{state.mission.phase}</strong> · {openQuestions.length} open question
                    {openQuestions.length === 1 ? '' : 's'}
                  </p>
                  <button
                    type="button"
                    className="btn btn-quiet btn-tiny"
                    onClick={() => onOpenPanel('mission')}
                  >
                    Open Mission Workspace
                  </button>
                </>
              ) : activeObject === 'task-terminal' ? (
                <>
                  {activeTasks.length === 0 ? (
                    <p className="rm-inspector-sub">No active tasks right now.</p>
                  ) : (
                    <ul className="rm-inspector-list">
                      {activeTasks.slice(0, 4).map((t) => {
                        const activeStep = t.steps.find((s) => s.status === 'in_progress');
                        return (
                          <li key={t.id}>
                            <span className={`tone-dot ${taskMeta[t.status].tone}`} />
                            <span>
                              <strong>{t.title}</strong>
                              {t.assigneeName ? ` · ${t.assigneeName}` : ''}
                              {activeStep
                                ? ` · ${activeStep.title}`
                                : t.steps.length > 0
                                  ? ` · ${t.steps.filter((s) => s.status === 'done').length}/${t.steps.length} done`
                                  : ''}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-tiny"
                    onClick={() => onSwitchMode('task')}
                  >
                    Switch to Task Mode
                  </button>
                </>
              ) : activeObject === 'whiteboard' ? (
                <>
                  {openDecisions.length === 0 ? (
                    <p className="rm-inspector-sub">No open decisions on the whiteboard.</p>
                  ) : (
                    <ul className="rm-inspector-list">
                      {openDecisions.slice(0, 4).map((d) => (
                        <li key={d.id}>
                          <span>
                            <strong>{d.title}</strong> · {d.tally.votes}/{d.quorum} votes
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    className="btn btn-quiet btn-tiny"
                    onClick={() => onOpenPanel('mission')}
                  >
                    Review in Mission
                  </button>
                </>
              ) : activeObject === 'repo-rack' ? (
                <>
                  {state.repos.length === 0 ? (
                    <p className="rm-inspector-sub">
                      {state.room.mode === 'code'
                        ? 'No repositories linked yet.'
                        : 'Chat-only room — no linked repositories.'}
                    </p>
                  ) : (
                    <ul className="rm-inspector-list">
                      {state.repos.map((r) => (
                        <li key={r.id}>
                          <span>
                            <strong>{r.name}</strong> ({r.branch})
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {state.room.mode === 'code' ? (
                    <button
                      type="button"
                      className="btn btn-quiet btn-tiny"
                      onClick={() => onOpenPanel('repos')}
                    >
                      Manage Repos
                    </button>
                  ) : null}
                </>
              ) : (
                <>
                  {state.activity.length === 0 ? (
                    <p className="rm-inspector-sub">No recent room activity.</p>
                  ) : (
                    <ul className="rm-inspector-list">
                      {state.activity.slice(0, 5).map((ev) => (
                        <li key={ev.id}>
                          <span>
                            {ev.summary} <small>({timeAgo(ev.createdAt)})</small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </div>
        ) : null}

        {/* Clicked Avatar Popover */}
        {selectedMember ? (
          <div className="rm-person-card" role="dialog" aria-label={selectedMember.name}>
            <header className="rm-person-card-head">
              <Avatar
                name={selectedMember.name}
                type={selectedMember.type}
                avatar={selectedMember.avatar}
                iconSize={13}
              />
              <div className="rm-person-card-meta">
                <strong>{selectedMember.name}</strong>
                <span>
                  {selectedMember.type === 'agent' ? 'Agent' : 'Member'} ·{' '}
                  {presenceMeta[selectedPresence?.status ?? 'offline'].label}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close member card"
                onClick={() => setSelectedPerson(null)}
              >
                <XIcon size={13} />
              </button>
            </header>
            {selectedPresence?.activity ? (
              <p className="rm-person-card-act">{selectedPresence.activity}</p>
            ) : null}
            {selectedTask ? (
              <div className="rm-person-card-task">
                <span>Working on: <strong>{selectedTask.title}</strong></span>
                {selectedTask.steps.length > 0 ? (
                  <small>
                    {selectedTask.steps.filter((s) => s.status === 'done').length}/
                    {selectedTask.steps.length} steps complete
                  </small>
                ) : null}
              </div>
            ) : null}
            <div className="rm-person-card-actions">
              <button
                type="button"
                className="btn btn-quiet btn-tiny"
                onClick={() => walkToMember(selectedMember)}
              >
                Walk to
              </button>
              <button
                type="button"
                className="btn btn-quiet btn-tiny"
                onClick={() => {
                  actions.waveInRealMode(selectedMember.type, selectedMember.id);
                  actions.notify(`Waved at ${selectedMember.name}`);
                }}
              >
                Wave 👋
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-tiny"
                onClick={() => {
                  onOpenMemberProfile(selectedMember.type, selectedMember.id);
                  setSelectedPerson(null);
                }}
              >
                Profile
              </button>
            </div>
          </div>
        ) : null}

        {/* Minimap */}
        {showMinimap ? (
          <div className="rm-minimap-wrap" title="Click minimap to walk there">
            <canvas
              ref={minimapRef}
              width={288}
              height={192}
              className="rm-minimap"
              onClick={handleMinimapClick}
            />
          </div>
        ) : null}

        {/* Locate member popover */}
        {showLocate ? (
          <div className="rm-locate-menu">
            <div className="rm-locate-head">
              <span>Locate in office</span>
              <button type="button" className="icon-btn" onClick={() => setShowLocate(false)}>
                <XIcon size={12} />
              </button>
            </div>
            <div className="rm-locate-list">
              {[...state.members]
                .sort((a, b) => {
                  const sa = state.presence.find((p) => p.type === a.type && p.id === a.id)?.status ?? 'offline';
                  const sb = state.presence.find((p) => p.type === b.type && p.id === b.id)?.status ?? 'offline';
                  return (sb !== 'offline' ? 1 : 0) - (sa !== 'offline' ? 1 : 0) || a.name.localeCompare(b.name);
                })
                .map((m) => {
                  const p = state.presence.find((entry) => entry.type === m.type && entry.id === m.id);
                  const status = p?.status ?? 'offline';
                  const tone = presenceMeta[status].tone;
                  return (
                    <button
                      key={`${m.type}:${m.id}`}
                      type="button"
                      className={`rm-locate-item ${status === 'offline' ? 'is-offline' : ''}`}
                      onClick={() => walkToMember(m)}
                    >
                      <Avatar name={m.name} type={m.type} avatar={m.avatar} iconSize={11} />
                      <span>{m.name}</span>
                      <i className={`tone-dot ${tone}`} aria-hidden="true" />
                      <small>{status === 'offline' ? 'offline' : m.type === 'agent' ? 'agent' : m.role}</small>
                    </button>
                  );
                })}
            </div>
          </div>
        ) : null}
      </div>

      {/* Gather-style Bottom Dock */}
      <footer className="rm-dock">
        <div className="rm-dock-left">
          <select
            className="mini-select rm-status-select"
            aria-label="Your room status"
            value={myStatus === 'offline' ? 'online' : myStatus}
            onChange={(event) => {
              const next = event.target.value as 'online' | 'working' | 'reviewing' | 'away';
              setMyStatus(next);
              actions.setPresence({ status: next });
            }}
          >
            <option value="online">Online</option>
            <option value="working">Working</option>
            <option value="reviewing">Reviewing</option>
            <option value="away">Away</option>
          </select>

          <div className="rm-emotes" role="group" aria-label="Quick emotes">
            {EMOTE_CHOICES.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="rm-emote-btn"
                title={`Emote ${emoji}`}
                onClick={() => triggerEmote(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        <div className="rm-dock-center">
          {state.me.role !== 'viewer' ? (
            voice.joined ? (
              <>
                <button
                  type="button"
                  className={`rm-dock-btn ${voice.muted ? 'off' : 'on'}`}
                  onClick={voice.toggleMute}
                  title={voice.muted ? 'Unmute mic' : 'Mute mic'}
                >
                  {voice.muted ? <MicOffIcon size={14} /> : <MicIcon size={14} />}
                  <span>{voice.muted ? 'Muted' : 'Mic on'}</span>
                </button>
                <button
                  type="button"
                  className={`rm-dock-btn ${voice.deafened ? 'off' : ''}`}
                  onClick={voice.toggleDeafen}
                  title={voice.deafened ? 'Undeafen' : 'Deafen'}
                >
                  {voice.deafened ? <HeadphonesOffIcon size={14} /> : <HeadphonesIcon size={14} />}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-tiny"
                onClick={voice.join}
                disabled={voice.connecting}
              >
                <MicIcon size={13} />
                {voice.connecting ? 'Joining…' : 'Join voice'}
              </button>
            )
          ) : null}

          <button
            type="button"
            className={`rm-dock-btn ${spatialAudio ? 'on' : ''}`}
            title={
              spatialAudio
                ? 'Spatial proximity audio is on (only hear nearby people / same private room)'
                : 'Room-wide audio is on (hear everyone on voice)'
            }
            onClick={() => setSpatialAudio((s) => !s)}
          >
            {spatialAudio ? <Volume2Icon size={14} /> : <VolumeXIcon size={14} />}
            <span>{spatialAudio ? 'Proximity audio' : 'Room audio'}</span>
          </button>

          <button
            type="button"
            className="rm-dock-btn"
            onClick={() => setShowLocate((v) => !v)}
          >
            <PinIcon size={14} />
            <span>Locate</span>
          </button>
        </div>

        <div className="rm-dock-right">
          <span className="rm-controls-hint">
            WASD / Click to walk · Shift sprint · E interact
          </span>
        </div>
      </footer>
    </div>
  );
}
