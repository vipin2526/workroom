export const MAP_COLS = 36;
export const MAP_ROWS = 24;
export const TILE_SIZE = 36;
export const PROXIMITY_RADIUS = 4.5;

export type FloorStyle = 'carpet' | 'wood' | 'tile' | 'concrete' | 'dark';

export interface MapZone {
  id: string;
  label: string;
  private: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  floorColor: string;
  floorStyle?: FloorStyle;
}

export type PropKind =
  | 'wall'
  | 'desk'
  | 'table'
  | 'sofa'
  | 'counter'
  | 'chair'
  | 'plant'
  | 'rug'
  | 'mission-board'
  | 'task-terminal'
  | 'whiteboard'
  | 'repo-rack'
  | 'activity-screen'
  | 'window'
  | 'door'
  | 'partition'
  | 'cafe-table'
  | 'stool'
  | 'fridge'
  | 'bookshelf'
  | 'printer'
  | 'tv'
  | 'light';

export type InteractiveObjectId =
  | 'mission-board'
  | 'task-terminal'
  | 'whiteboard'
  | 'repo-rack'
  | 'activity-screen';

export interface MapProp {
  id: string;
  kind: PropKind;
  x: number;
  y: number;
  w: number;
  h: number;
  solid: boolean;
  sittable?: boolean;
  interactiveId?: InteractiveObjectId;
  label?: string;
  hint?: string;
  tint?: string;
}

export interface SeatPoint {
  x: number;
  y: number;
  dir: 'up' | 'down';
  zone: string;
}

export interface LobbyMap {
  id: string;
  name: string;
  subtitle: string;
  badge: string;
  accentColor: string;
  floorBase: string;
  cols: number;
  rows: number;
  spawn: { x: number; y: number };
  zones: MapZone[];
  props: MapProp[];
  workstations: SeatPoint[];
  meetingSeats: SeatPoint[];
  solidGrid: Uint8Array;
  chairSet: Set<string>;
}

function buildLobby(config: Omit<LobbyMap, 'solidGrid' | 'chairSet'>): LobbyMap {
  const solidGrid = new Uint8Array(config.cols * config.rows);
  const chairSet = new Set<string>();
  for (const prop of config.props) {
    if (prop.solid) {
      for (let py = prop.y; py < prop.y + prop.h; py++) {
        for (let px = prop.x; px < prop.x + prop.w; px++) {
          if (px >= 0 && px < config.cols && py >= 0 && py < config.rows) {
            solidGrid[py * config.cols + px] = 1;
          }
        }
      }
    }
    if (prop.sittable) {
      for (let py = prop.y; py < prop.y + prop.h; py++) {
        for (let px = prop.x; px < prop.x + prop.w; px++) {
          chairSet.add(`${px},${py}`);
        }
      }
    }
  }
  return { ...config, solidGrid, chairSet };
}

function outerWalls(cols = MAP_COLS, rows = MAP_ROWS): MapProp[] {
  return [
    { id: 'w-top', kind: 'wall', x: 0, y: 0, w: cols, h: 1, solid: true },
    { id: 'w-bot', kind: 'wall', x: 0, y: rows - 1, w: cols, h: 1, solid: true },
    { id: 'w-left', kind: 'wall', x: 0, y: 1, w: 1, h: rows - 2, solid: true },
    { id: 'w-right', kind: 'wall', x: cols - 1, y: 1, w: 1, h: rows - 2, solid: true },
  ];
}

// ---------------------------------------------------------------------------
// Lobby 1: Main HQ
// ---------------------------------------------------------------------------
const MAIN_HQ = buildLobby({
  id: 'main-hq',
  name: 'Main HQ',
  subtitle: 'Central office, engineering pods & private meeting rooms',
  badge: 'HQ',
  accentColor: '#38bdf8',
  floorBase: '#0b111a',
  cols: MAP_COLS,
  rows: MAP_ROWS,
  spawn: { x: 7, y: 7 },
  zones: [
    { id: 'lobby', label: 'Main Lobby', private: false, x1: 1, y1: 1, x2: 13, y2: 11, floorColor: '#141b24', floorStyle: 'tile' },
    { id: 'dev-pods', label: 'Engineering Pods', private: false, x1: 14, y1: 1, x2: 24, y2: 11, floorColor: '#101821', floorStyle: 'carpet' },
    { id: 'meeting-room', label: 'Meeting Room', private: true, x1: 25, y1: 1, x2: 34, y2: 11, floorColor: '#191510', floorStyle: 'wood' },
    { id: 'focus-1', label: 'Focus Booth A', private: true, x1: 1, y1: 14, x2: 6, y2: 22, floorColor: '#151b25', floorStyle: 'carpet' },
    { id: 'focus-2', label: 'Focus Booth B', private: true, x1: 8, y1: 14, x2: 13, y2: 22, floorColor: '#151b25', floorStyle: 'carpet' },
    { id: 'cafeteria', label: 'Cafeteria & Kitchen', private: false, x1: 15, y1: 14, x2: 24, y2: 22, floorColor: '#191a1c', floorStyle: 'tile' },
    { id: 'lounge', label: 'Commons Lounge', private: false, x1: 25, y1: 14, x2: 34, y2: 22, floorColor: '#1a1611', floorStyle: 'wood' },
    { id: 'corridor', label: 'Atrium Corridor', private: false, x1: 1, y1: 12, x2: 34, y2: 13, floorColor: '#131922', floorStyle: 'tile' },
  ],
  workstations: [
    { x: 16, y: 4, dir: 'up', zone: 'dev-pods' },
    { x: 21, y: 4, dir: 'up', zone: 'dev-pods' },
    { x: 16, y: 8, dir: 'up', zone: 'dev-pods' },
    { x: 21, y: 8, dir: 'up', zone: 'dev-pods' },
  ],
  meetingSeats: [
    { x: 28, y: 4, dir: 'down', zone: 'meeting-room' },
    { x: 29, y: 4, dir: 'down', zone: 'meeting-room' },
    { x: 30, y: 4, dir: 'down', zone: 'meeting-room' },
    { x: 31, y: 4, dir: 'down', zone: 'meeting-room' },
    { x: 28, y: 7, dir: 'up', zone: 'meeting-room' },
    { x: 29, y: 7, dir: 'up', zone: 'meeting-room' },
  ],
  props: [
    ...outerWalls(),
    // Exterior glazing
    { id: 'win-lobby', kind: 'window', x: 2, y: 0, w: 5, h: 1, solid: false },
    { id: 'win-pods-a', kind: 'window', x: 15, y: 0, w: 4, h: 1, solid: false },
    { id: 'win-pods-b', kind: 'window', x: 21, y: 0, w: 3, h: 1, solid: false },
    { id: 'win-meeting', kind: 'window', x: 26, y: 0, w: 7, h: 1, solid: false },
    { id: 'win-cafe', kind: 'window', x: 16, y: 23, w: 4, h: 1, solid: false },
    { id: 'win-lounge', kind: 'window', x: 29, y: 23, w: 4, h: 1, solid: false },
    // Meeting room walls & double door
    { id: 'mr-w1', kind: 'wall', x: 25, y: 1, w: 1, h: 4, solid: true },
    { id: 'mr-w2', kind: 'wall', x: 25, y: 7, w: 1, h: 5, solid: true },
    { id: 'mr-b1', kind: 'wall', x: 26, y: 11, w: 3, h: 1, solid: true },
    { id: 'mr-b2', kind: 'wall', x: 31, y: 11, w: 4, h: 1, solid: true },
    { id: 'mr-door', kind: 'door', x: 29, y: 11, w: 2, h: 1, solid: false },
    // Focus booths & doors
    { id: 'fb1-t1', kind: 'wall', x: 1, y: 14, w: 3, h: 1, solid: true },
    { id: 'fb1-t2', kind: 'wall', x: 5, y: 14, w: 2, h: 1, solid: true },
    { id: 'fb-mid', kind: 'wall', x: 7, y: 14, w: 1, h: 9, solid: true },
    { id: 'fb2-t1', kind: 'wall', x: 8, y: 14, w: 2, h: 1, solid: true },
    { id: 'fb2-t2', kind: 'wall', x: 11, y: 14, w: 3, h: 1, solid: true },
    { id: 'fb-right', kind: 'wall', x: 14, y: 14, w: 1, h: 9, solid: true },
    { id: 'fb1-door', kind: 'door', x: 4, y: 14, w: 1, h: 1, solid: false },
    { id: 'fb2-door', kind: 'door', x: 10, y: 14, w: 1, h: 1, solid: false },
    // Cafeteria / lounge divider with a 3-tile opening
    { id: 'div-cafe-n', kind: 'wall', x: 25, y: 14, w: 1, h: 3, solid: true },
    { id: 'div-cafe-s', kind: 'wall', x: 25, y: 20, w: 1, h: 3, solid: true },
    // Glass partition splitting the engineering pods
    { id: 'part-pods', kind: 'partition', x: 18, y: 2, w: 1, h: 8, solid: true },
    // Rugs
    { id: 'rug-lobby', kind: 'rug', x: 4, y: 5, w: 6, h: 4, solid: false, tint: '#1e293b' },
    { id: 'rug-cafe', kind: 'rug', x: 15, y: 15, w: 9, h: 4, solid: false, tint: '#2a2723' },
    { id: 'rug-lounge', kind: 'rug', x: 26, y: 16, w: 7, h: 4, solid: false, tint: '#2a2119' },
    // Interactive Objects
    { id: 'obj-mission', kind: 'mission-board', x: 5, y: 2, w: 3, h: 1, solid: true, interactiveId: 'mission-board', label: 'Mission Board', hint: 'Press E to view room mission & files' },
    { id: 'obj-terminal', kind: 'task-terminal', x: 11, y: 3, w: 2, h: 1, solid: true, interactiveId: 'task-terminal', label: 'Agent Task Terminal', hint: 'Press E to assign or inspect agent tasks' },
    { id: 'obj-whiteboard', kind: 'whiteboard', x: 29, y: 2, w: 3, h: 1, solid: true, interactiveId: 'whiteboard', label: 'Meeting Whiteboard', hint: 'Press E to open shared notes & chat' },
    { id: 'obj-repo', kind: 'repo-rack', x: 23, y: 2, w: 1, h: 2, solid: true, interactiveId: 'repo-rack', label: 'Repo & File Server', hint: 'Press E to browse room files' },
    { id: 'obj-activity', kind: 'activity-screen', x: 26, y: 15, w: 3, h: 1, solid: true, interactiveId: 'activity-screen', label: 'Live Activity Wall', hint: 'Press E to inspect live agent events' },
    // Lobby reception & waiting area
    { id: 'rec-desk', kind: 'counter', x: 4, y: 10, w: 4, h: 1, solid: true, label: 'Welcome Desk' },
    { id: 'lobby-sofa', kind: 'sofa', x: 2, y: 5, w: 1, h: 3, solid: true },
    { id: 'lobby-shelf', kind: 'bookshelf', x: 12, y: 6, w: 1, h: 2, solid: true },
    { id: 'lobby-printer', kind: 'printer', x: 11, y: 9, w: 1, h: 1, solid: true },
    { id: 'light-lobby-1', kind: 'light', x: 6, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-lobby-2', kind: 'light', x: 10, y: 8, w: 1, h: 1, solid: false },
    // Engineering pods
    { id: 'pods-shelf', kind: 'bookshelf', x: 14, y: 2, w: 1, h: 2, solid: true },
    { id: 'pod-desk-1', kind: 'desk', x: 15, y: 3, w: 3, h: 1, solid: true },
    { id: 'pod-chair-1', kind: 'chair', x: 16, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pod-desk-2', kind: 'desk', x: 20, y: 3, w: 3, h: 1, solid: true },
    { id: 'pod-chair-2', kind: 'chair', x: 21, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pod-desk-3', kind: 'desk', x: 15, y: 7, w: 3, h: 1, solid: true },
    { id: 'pod-chair-3', kind: 'chair', x: 16, y: 8, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pod-desk-4', kind: 'desk', x: 20, y: 7, w: 3, h: 1, solid: true },
    { id: 'pod-chair-4', kind: 'chair', x: 21, y: 8, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pods-printer', kind: 'printer', x: 23, y: 9, w: 1, h: 1, solid: true },
    { id: 'light-pods-1', kind: 'light', x: 16, y: 5, w: 1, h: 1, solid: false },
    { id: 'light-pods-2', kind: 'light', x: 21, y: 5, w: 1, h: 1, solid: false },
    { id: 'light-pods-3', kind: 'light', x: 16, y: 9, w: 1, h: 1, solid: false },
    { id: 'light-pods-4', kind: 'light', x: 21, y: 9, w: 1, h: 1, solid: false },
    // Meeting room table, chairs, storage & wall TV
    { id: 'mr-table', kind: 'table', x: 28, y: 5, w: 4, h: 2, solid: true },
    { id: 'mr-c1', kind: 'chair', x: 28, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'mr-c2', kind: 'chair', x: 29, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'mr-c3', kind: 'chair', x: 30, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'mr-c4', kind: 'chair', x: 31, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'mr-c5', kind: 'chair', x: 28, y: 7, w: 1, h: 1, solid: false, sittable: true },
    { id: 'mr-c6', kind: 'chair', x: 29, y: 7, w: 1, h: 1, solid: false, sittable: true },
    { id: 'mr-shelf', kind: 'bookshelf', x: 26, y: 8, w: 1, h: 2, solid: true },
    { id: 'mr-tv', kind: 'tv', x: 32, y: 1, w: 2, h: 1, solid: true },
    { id: 'light-mr-1', kind: 'light', x: 29, y: 4, w: 1, h: 1, solid: false },
    { id: 'light-mr-2', kind: 'light', x: 30, y: 8, w: 1, h: 1, solid: false },
    // Focus booths
    { id: 'fb1-shelf', kind: 'bookshelf', x: 1, y: 16, w: 1, h: 3, solid: true },
    { id: 'fb1-desk', kind: 'desk', x: 2, y: 17, w: 3, h: 1, solid: true },
    { id: 'fb1-chair', kind: 'chair', x: 3, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'fb2-desk', kind: 'desk', x: 9, y: 17, w: 3, h: 1, solid: true },
    { id: 'fb2-chair', kind: 'chair', x: 10, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'fb2-shelf', kind: 'bookshelf', x: 12, y: 16, w: 1, h: 2, solid: true },
    { id: 'light-fb-1', kind: 'light', x: 3, y: 20, w: 1, h: 1, solid: false },
    { id: 'light-fb-2', kind: 'light', x: 10, y: 20, w: 1, h: 1, solid: false },
    // Cafeteria: bistro tables + stools
    { id: 'cafe-table-1', kind: 'cafe-table', x: 16, y: 16, w: 2, h: 2, solid: true },
    { id: 'stool-1a', kind: 'stool', x: 15, y: 16, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-1b', kind: 'stool', x: 15, y: 17, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-1c', kind: 'stool', x: 16, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-1d', kind: 'stool', x: 17, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'cafe-table-2', kind: 'cafe-table', x: 20, y: 16, w: 2, h: 2, solid: true },
    { id: 'stool-2a', kind: 'stool', x: 19, y: 16, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-2b', kind: 'stool', x: 19, y: 17, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-2c', kind: 'stool', x: 20, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-2d', kind: 'stool', x: 21, y: 18, w: 1, h: 1, solid: false, sittable: true },
    // Cafeteria: communal table + kitchen line
    { id: 'cafe-communal', kind: 'cafe-table', x: 16, y: 20, w: 6, h: 1, solid: true },
    { id: 'stool-c1', kind: 'stool', x: 17, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-c2', kind: 'stool', x: 18, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-c3', kind: 'stool', x: 19, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'stool-c4', kind: 'stool', x: 20, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'cafe-kitchen', kind: 'counter', x: 16, y: 21, w: 6, h: 1, solid: true, label: 'Kitchen Line' },
    { id: 'cafe-fridge', kind: 'fridge', x: 22, y: 21, w: 1, h: 1, solid: true },
    { id: 'light-cafe-1', kind: 'light', x: 17, y: 15, w: 1, h: 1, solid: false },
    { id: 'light-cafe-2', kind: 'light', x: 22, y: 15, w: 1, h: 1, solid: false },
    { id: 'light-cafe-3', kind: 'light', x: 22, y: 19, w: 1, h: 1, solid: false },
    { id: 'light-cafe-4', kind: 'light', x: 19, y: 22, w: 1, h: 1, solid: false },
    // Lounge: media, sofas, coffee bar
    { id: 'lng-tv', kind: 'tv', x: 32, y: 14, w: 2, h: 1, solid: true },
    { id: 'lng-shelf', kind: 'bookshelf', x: 33, y: 17, w: 1, h: 3, solid: true },
    { id: 'lng-sofa-1', kind: 'sofa', x: 27, y: 17, w: 4, h: 1, solid: true },
    { id: 'lng-table-1', kind: 'table', x: 28, y: 18, w: 2, h: 1, solid: true },
    { id: 'lng-sofa-2', kind: 'sofa', x: 27, y: 19, w: 4, h: 1, solid: true },
    { id: 'lng-counter', kind: 'counter', x: 29, y: 21, w: 4, h: 1, solid: true, label: 'Coffee Bar' },
    { id: 'light-lng-1', kind: 'light', x: 30, y: 16, w: 1, h: 1, solid: false },
    { id: 'light-lng-2', kind: 'light', x: 31, y: 20, w: 1, h: 1, solid: false },
    // Plants
    { id: 'p1', kind: 'plant', x: 2, y: 2, w: 1, h: 1, solid: true },
    { id: 'p2', kind: 'plant', x: 12, y: 10, w: 1, h: 1, solid: true },
    { id: 'p3', kind: 'plant', x: 26, y: 2, w: 1, h: 1, solid: true },
    { id: 'p4', kind: 'plant', x: 33, y: 10, w: 1, h: 1, solid: true },
    { id: 'p5', kind: 'plant', x: 23, y: 22, w: 1, h: 1, solid: true },
    { id: 'p6', kind: 'plant', x: 15, y: 22, w: 1, h: 1, solid: true },
    { id: 'p7', kind: 'plant', x: 33, y: 22, w: 1, h: 1, solid: true },
  ],
});

// ---------------------------------------------------------------------------
// Lobby 2: Engineering Studio
// ---------------------------------------------------------------------------
const ENG_STUDIO = buildLobby({
  id: 'eng-studio',
  name: 'Engineering Studio',
  subtitle: 'Sprint war room, pair bays & architecture deck',
  badge: 'Studio',
  accentColor: '#34d399',
  floorBase: '#091214',
  cols: MAP_COLS,
  rows: MAP_ROWS,
  spawn: { x: 6, y: 12 },
  zones: [
    { id: 'war-room', label: 'Sprint War Room', private: true, x1: 1, y1: 1, x2: 12, y2: 10, floorColor: '#101d1b', floorStyle: 'carpet' },
    { id: 'pair-bays', label: 'Pair Programming Bays', private: false, x1: 13, y1: 1, x2: 26, y2: 12, floorColor: '#0e1a1c', floorStyle: 'carpet' },
    { id: 'repo-vault', label: 'Server & Repo Vault', private: true, x1: 27, y1: 1, x2: 34, y2: 11, floorColor: '#111a22', floorStyle: 'concrete' },
    { id: 'espresso-bar', label: 'Espresso & Standup', private: false, x1: 1, y1: 13, x2: 16, y2: 22, floorColor: '#161a17', floorStyle: 'tile' },
    { id: 'arch-deck', label: 'Architecture Deck', private: false, x1: 17, y1: 13, x2: 34, y2: 22, floorColor: '#181510', floorStyle: 'wood' },
  ],
  workstations: [
    { x: 16, y: 5, dir: 'up', zone: 'pair-bays' },
    { x: 22, y: 5, dir: 'up', zone: 'pair-bays' },
    { x: 16, y: 9, dir: 'up', zone: 'pair-bays' },
    { x: 22, y: 9, dir: 'up', zone: 'pair-bays' },
  ],
  meetingSeats: [
    { x: 5, y: 4, dir: 'down', zone: 'war-room' },
    { x: 6, y: 4, dir: 'down', zone: 'war-room' },
    { x: 7, y: 4, dir: 'down', zone: 'war-room' },
    { x: 5, y: 7, dir: 'up', zone: 'war-room' },
    { x: 6, y: 7, dir: 'up', zone: 'war-room' },
  ],
  props: [
    ...outerWalls(),
    // Exterior glazing
    { id: 'es-win-a', kind: 'window', x: 2, y: 0, w: 5, h: 1, solid: false },
    { id: 'es-win-b', kind: 'window', x: 15, y: 0, w: 5, h: 1, solid: false },
    { id: 'es-win-c', kind: 'window', x: 31, y: 0, w: 3, h: 1, solid: false },
    { id: 'es-win-d', kind: 'window', x: 3, y: 23, w: 5, h: 1, solid: false },
    { id: 'es-win-e', kind: 'window', x: 21, y: 23, w: 7, h: 1, solid: false },
    // War room walls with a doorway at bottom (x=5..6, y=10)
    { id: 'wr-r1', kind: 'wall', x: 12, y: 1, w: 1, h: 4, solid: true },
    { id: 'wr-r2', kind: 'wall', x: 12, y: 7, w: 1, h: 4, solid: true },
    { id: 'wr-b1', kind: 'wall', x: 1, y: 10, w: 4, h: 1, solid: true },
    { id: 'wr-b2', kind: 'wall', x: 8, y: 10, w: 4, h: 1, solid: true },
    { id: 'wr-door', kind: 'door', x: 5, y: 10, w: 2, h: 1, solid: false },
    // Repo vault walls
    { id: 'rv-l1', kind: 'wall', x: 27, y: 1, w: 1, h: 4, solid: true },
    { id: 'rv-l2', kind: 'wall', x: 27, y: 7, w: 1, h: 5, solid: true },
    { id: 'rv-b1', kind: 'wall', x: 28, y: 11, w: 7, h: 1, solid: true },
    { id: 'rv-door', kind: 'door', x: 27, y: 5, w: 1, h: 2, solid: false },
    // Rugs
    { id: 'es-rug-1', kind: 'rug', x: 4, y: 15, w: 7, h: 4, solid: false, tint: '#162724' },
    { id: 'es-rug-2', kind: 'rug', x: 21, y: 15, w: 8, h: 4, solid: false, tint: '#182232' },
    // Interactive Objects
    { id: 'es-mission', kind: 'mission-board', x: 4, y: 2, w: 3, h: 1, solid: true, interactiveId: 'mission-board', label: 'Sprint Board', hint: 'Press E to view sprint goals & files' },
    { id: 'es-terminal', kind: 'task-terminal', x: 18, y: 2, w: 2, h: 1, solid: true, interactiveId: 'task-terminal', label: 'Build Terminal', hint: 'Press E to assign or inspect agent tasks' },
    { id: 'es-repo', kind: 'repo-rack', x: 30, y: 3, w: 2, h: 2, solid: true, interactiveId: 'repo-rack', label: 'Core Repo Cluster', hint: 'Press E to browse room files' },
    { id: 'es-whiteboard', kind: 'whiteboard', x: 23, y: 14, w: 4, h: 1, solid: true, interactiveId: 'whiteboard', label: 'System Design Board', hint: 'Press E to open shared notes & chat' },
    { id: 'es-activity', kind: 'activity-screen', x: 7, y: 14, w: 3, h: 1, solid: true, interactiveId: 'activity-screen', label: 'CI/CD Telemetry Wall', hint: 'Press E to inspect live agent events' },
    // War room table
    { id: 'wr-table', kind: 'table', x: 4, y: 5, w: 5, h: 2, solid: true },
    { id: 'wr-c1', kind: 'chair', x: 5, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'wr-c2', kind: 'chair', x: 6, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'wr-c3', kind: 'chair', x: 7, y: 4, w: 1, h: 1, solid: false, sittable: true },
    { id: 'wr-c4', kind: 'chair', x: 5, y: 7, w: 1, h: 1, solid: false, sittable: true },
    { id: 'wr-c5', kind: 'chair', x: 6, y: 7, w: 1, h: 1, solid: false, sittable: true },
    // Pair bays
    { id: 'pb-d1', kind: 'desk', x: 15, y: 4, w: 3, h: 1, solid: true },
    { id: 'pb-c1', kind: 'chair', x: 16, y: 5, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pb-d2', kind: 'desk', x: 21, y: 4, w: 3, h: 1, solid: true },
    { id: 'pb-c2', kind: 'chair', x: 22, y: 5, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pb-d3', kind: 'desk', x: 15, y: 8, w: 3, h: 1, solid: true },
    { id: 'pb-c3', kind: 'chair', x: 16, y: 9, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pb-d4', kind: 'desk', x: 21, y: 8, w: 3, h: 1, solid: true },
    { id: 'pb-c4', kind: 'chair', x: 22, y: 9, w: 1, h: 1, solid: false, sittable: true },
    // Espresso bar & Architecture deck
    { id: 'es-bar', kind: 'counter', x: 2, y: 18, w: 4, h: 1, solid: true, label: 'Espresso Bar' },
    { id: 'es-sofa', kind: 'sofa', x: 8, y: 18, w: 3, h: 1, solid: true },
    { id: 'es-cafe-table', kind: 'cafe-table', x: 20, y: 20, w: 2, h: 2, solid: true },
    { id: 'es-stool-1', kind: 'stool', x: 19, y: 20, w: 1, h: 1, solid: false, sittable: true },
    { id: 'es-stool-2', kind: 'stool', x: 22, y: 20, w: 1, h: 1, solid: false, sittable: true },
    { id: 'es-stool-3', kind: 'stool', x: 20, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'es-stool-4', kind: 'stool', x: 21, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'ad-table', kind: 'table', x: 23, y: 17, w: 4, h: 2, solid: true },
    { id: 'ad-sofa', kind: 'sofa', x: 29, y: 17, w: 1, h: 3, solid: true },
    { id: 'es-printer', kind: 'printer', x: 25, y: 9, w: 1, h: 1, solid: true },
    { id: 'es-shelf', kind: 'bookshelf', x: 13, y: 11, w: 2, h: 1, solid: true },
    { id: 'light-es-1', kind: 'light', x: 6, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-es-2', kind: 'light', x: 19, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-es-3', kind: 'light', x: 24, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-es-4', kind: 'light', x: 6, y: 20, w: 1, h: 1, solid: false },
    { id: 'light-es-5', kind: 'light', x: 25, y: 20, w: 1, h: 1, solid: false },
    // Plants
    { id: 'ep1', kind: 'plant', x: 2, y: 2, w: 1, h: 1, solid: true },
    { id: 'ep2', kind: 'plant', x: 25, y: 2, w: 1, h: 1, solid: true },
    { id: 'ep3', kind: 'plant', x: 33, y: 21, w: 1, h: 1, solid: true },
    { id: 'ep4', kind: 'plant', x: 2, y: 21, w: 1, h: 1, solid: true },
  ],
});

// ---------------------------------------------------------------------------
// Lobby 3: Skyline Lounge
// ---------------------------------------------------------------------------
const SKYLINE_LOUNGE = buildLobby({
  id: 'skyline-lounge',
  name: 'Skyline Lounge',
  subtitle: 'Social atrium, fireside stage & panorama deck',
  badge: 'Lounge',
  accentColor: '#a78bfa',
  floorBase: '#0d0b18',
  cols: MAP_COLS,
  rows: MAP_ROWS,
  spawn: { x: 17, y: 12 },
  zones: [
    { id: 'terrace', label: 'Welcome Terrace', private: false, x1: 1, y1: 1, x2: 14, y2: 11, floorColor: '#171428', floorStyle: 'tile' },
    { id: 'fireside', label: 'Fireside Stage', private: false, x1: 15, y1: 1, x2: 34, y2: 11, floorColor: '#19162d', floorStyle: 'wood' },
    { id: 'nook-a', label: 'Quiet Nook A', private: true, x1: 1, y1: 14, x2: 9, y2: 22, floorColor: '#161325', floorStyle: 'carpet' },
    { id: 'panorama', label: 'Panorama Deck', private: false, x1: 11, y1: 14, x2: 34, y2: 22, floorColor: '#151227', floorStyle: 'wood' },
    { id: 'corridor', label: 'Atrium Walkway', private: false, x1: 1, y1: 12, x2: 34, y2: 13, floorColor: '#171427', floorStyle: 'tile' },
  ],
  workstations: [
    { x: 4, y: 18, dir: 'up', zone: 'nook-a' },
    { x: 7, y: 18, dir: 'up', zone: 'nook-a' },
    { x: 15, y: 18, dir: 'up', zone: 'panorama' },
    { x: 20, y: 18, dir: 'up', zone: 'panorama' },
  ],
  meetingSeats: [
    { x: 21, y: 6, dir: 'up', zone: 'fireside' },
    { x: 22, y: 6, dir: 'up', zone: 'fireside' },
    { x: 23, y: 6, dir: 'up', zone: 'fireside' },
    { x: 24, y: 6, dir: 'up', zone: 'fireside' },
  ],
  props: [
    ...outerWalls(),
    // Exterior glazing
    { id: 'sl-win-a', kind: 'window', x: 2, y: 0, w: 5, h: 1, solid: false },
    { id: 'sl-win-b', kind: 'window', x: 17, y: 0, w: 5, h: 1, solid: false },
    { id: 'sl-win-c', kind: 'window', x: 28, y: 0, w: 5, h: 1, solid: false },
    { id: 'sl-win-d', kind: 'window', x: 3, y: 23, w: 5, h: 1, solid: false },
    { id: 'sl-win-e', kind: 'window', x: 16, y: 23, w: 5, h: 1, solid: false },
    { id: 'sl-win-f', kind: 'window', x: 28, y: 23, w: 5, h: 1, solid: false },
    // Quiet Nook A walls with a doorway (x=5..6, y=14)
    { id: 'qn-t1', kind: 'wall', x: 1, y: 14, w: 4, h: 1, solid: true },
    { id: 'qn-t2', kind: 'wall', x: 7, y: 14, w: 3, h: 1, solid: true },
    { id: 'qn-r', kind: 'wall', x: 10, y: 14, w: 1, h: 9, solid: true },
    { id: 'qn-door', kind: 'door', x: 5, y: 14, w: 2, h: 1, solid: false },
    // Rugs
    { id: 'sl-rug-1', kind: 'rug', x: 19, y: 4, w: 9, h: 5, solid: false, tint: '#231c3d' },
    { id: 'sl-rug-2', kind: 'rug', x: 4, y: 4, w: 6, h: 4, solid: false, tint: '#1f1b36' },
    { id: 'sl-rug-3', kind: 'rug', x: 16, y: 16, w: 10, h: 4, solid: false, tint: '#1e1938' },
    // Interactive Objects
    { id: 'sl-mission', kind: 'mission-board', x: 5, y: 2, w: 3, h: 1, solid: true, interactiveId: 'mission-board', label: 'Townhall Agenda', hint: 'Press E to view room mission & files' },
    { id: 'sl-activity', kind: 'activity-screen', x: 22, y: 2, w: 4, h: 1, solid: true, interactiveId: 'activity-screen', label: 'Stage Broadcast', hint: 'Press E to inspect live agent events' },
    { id: 'sl-terminal', kind: 'task-terminal', x: 31, y: 3, w: 2, h: 1, solid: true, interactiveId: 'task-terminal', label: 'DJ & Task Console', hint: 'Press E to assign or inspect agent tasks' },
    { id: 'sl-whiteboard', kind: 'whiteboard', x: 3, y: 16, w: 3, h: 1, solid: true, interactiveId: 'whiteboard', label: 'Idea Wall', hint: 'Press E to open shared notes & chat' },
    // Furniture
    { id: 'sl-bar', kind: 'counter', x: 3, y: 9, w: 5, h: 1, solid: true, label: 'Skyline Bar' },
    { id: 'sl-sofa-1', kind: 'sofa', x: 20, y: 6, w: 5, h: 1, solid: true },
    { id: 'sl-table-1', kind: 'table', x: 21, y: 4, w: 3, h: 1, solid: true },
    { id: 'sl-nook-desk', kind: 'desk', x: 3, y: 19, w: 5, h: 1, solid: true },
    { id: 'sl-nook-c1', kind: 'chair', x: 4, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-nook-c2', kind: 'chair', x: 7, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-pan-table', kind: 'table', x: 15, y: 17, w: 6, h: 1, solid: true },
    { id: 'sl-pan-c1', kind: 'chair', x: 15, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-pan-c2', kind: 'chair', x: 20, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-sofa-2', kind: 'sofa', x: 28, y: 17, w: 1, h: 4, solid: true },
    { id: 'sl-cafe-table', kind: 'cafe-table', x: 24, y: 20, w: 2, h: 2, solid: true },
    { id: 'sl-stool-1', kind: 'stool', x: 23, y: 20, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-stool-2', kind: 'stool', x: 26, y: 20, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-stool-3', kind: 'stool', x: 24, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-stool-4', kind: 'stool', x: 25, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'sl-shelf', kind: 'bookshelf', x: 33, y: 17, w: 1, h: 3, solid: true },
    { id: 'light-sl-1', kind: 'light', x: 10, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-sl-2', kind: 'light', x: 25, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-sl-3', kind: 'light', x: 31, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-sl-4', kind: 'light', x: 5, y: 18, w: 1, h: 1, solid: false },
    { id: 'light-sl-5', kind: 'light', x: 20, y: 20, w: 1, h: 1, solid: false },
    { id: 'light-sl-6', kind: 'light', x: 30, y: 18, w: 1, h: 1, solid: false },
    // Plants
    { id: 'slp1', kind: 'plant', x: 2, y: 2, w: 1, h: 1, solid: true },
    { id: 'slp2', kind: 'plant', x: 13, y: 2, w: 1, h: 1, solid: true },
    { id: 'slp3', kind: 'plant', x: 33, y: 2, w: 1, h: 1, solid: true },
    { id: 'slp4', kind: 'plant', x: 33, y: 21, w: 1, h: 1, solid: true },
  ],
});

// ---------------------------------------------------------------------------
// Lobby 4: Focus Sanctuary
// ---------------------------------------------------------------------------
const FOCUS_SANCTUARY = buildLobby({
  id: 'focus-sanctuary',
  name: 'Focus Sanctuary',
  subtitle: 'Calm deep-work library, 1:1 pods & tea courtyard',
  badge: 'Focus',
  accentColor: '#fbbf24',
  floorBase: '#12100b',
  cols: MAP_COLS,
  rows: MAP_ROWS,
  spawn: { x: 18, y: 12 },
  zones: [
    { id: 'courtyard', label: 'Zen Courtyard', private: false, x1: 1, y1: 1, x2: 14, y2: 11, floorColor: '#1b1912', floorStyle: 'concrete' },
    { id: 'deep-work', label: 'Deep Work Library', private: false, x1: 15, y1: 1, x2: 34, y2: 11, floorColor: '#191610', floorStyle: 'wood' },
    { id: 'pod-alpha', label: '1:1 Pod Alpha', private: true, x1: 1, y1: 14, x2: 8, y2: 22, floorColor: '#1d1a13', floorStyle: 'carpet' },
    { id: 'pod-beta', label: '1:1 Pod Beta', private: true, x1: 10, y1: 14, x2: 17, y2: 22, floorColor: '#1d1a13', floorStyle: 'carpet' },
    { id: 'tea-lounge', label: 'Tea & Reflection', private: false, x1: 19, y1: 14, x2: 34, y2: 22, floorColor: '#191610', floorStyle: 'wood' },
    { id: 'corridor', label: 'Garden Walkway', private: false, x1: 1, y1: 12, x2: 34, y2: 13, floorColor: '#1c1912', floorStyle: 'concrete' },
  ],
  workstations: [
    { x: 19, y: 5, dir: 'up', zone: 'deep-work' },
    { x: 25, y: 5, dir: 'up', zone: 'deep-work' },
    { x: 19, y: 9, dir: 'up', zone: 'deep-work' },
    { x: 25, y: 9, dir: 'up', zone: 'deep-work' },
  ],
  meetingSeats: [
    { x: 4, y: 18, dir: 'up', zone: 'pod-alpha' },
    { x: 5, y: 18, dir: 'up', zone: 'pod-alpha' },
    { x: 13, y: 18, dir: 'up', zone: 'pod-beta' },
    { x: 14, y: 18, dir: 'up', zone: 'pod-beta' },
  ],
  props: [
    ...outerWalls(),
    // Exterior glazing
    { id: 'fs-win-a', kind: 'window', x: 2, y: 0, w: 5, h: 1, solid: false },
    { id: 'fs-win-b', kind: 'window', x: 20, y: 0, w: 5, h: 1, solid: false },
    { id: 'fs-win-c', kind: 'window', x: 29, y: 0, w: 5, h: 1, solid: false },
    { id: 'fs-win-d', kind: 'window', x: 3, y: 23, w: 5, h: 1, solid: false },
    { id: 'fs-win-e', kind: 'window', x: 21, y: 23, w: 6, h: 1, solid: false },
    // Pod Alpha & Beta walls with doorways
    { id: 'pa-t1', kind: 'wall', x: 1, y: 14, w: 3, h: 1, solid: true },
    { id: 'pa-t2', kind: 'wall', x: 6, y: 14, w: 3, h: 1, solid: true },
    { id: 'pa-door', kind: 'door', x: 4, y: 14, w: 2, h: 1, solid: false },
    { id: 'p-mid', kind: 'wall', x: 9, y: 14, w: 1, h: 9, solid: true },
    { id: 'pb-t1', kind: 'wall', x: 10, y: 14, w: 3, h: 1, solid: true },
    { id: 'pb-t2', kind: 'wall', x: 15, y: 14, w: 3, h: 1, solid: true },
    { id: 'pb-door', kind: 'door', x: 13, y: 14, w: 2, h: 1, solid: false },
    { id: 'p-right', kind: 'wall', x: 18, y: 14, w: 1, h: 9, solid: true },
    // Rugs
    { id: 'fs-rug-1', kind: 'rug', x: 4, y: 4, w: 6, h: 4, solid: false, tint: '#2a2419' },
    { id: 'fs-rug-2', kind: 'rug', x: 23, y: 16, w: 7, h: 4, solid: false, tint: '#282217' },
    // Interactive Objects
    { id: 'fs-mission', kind: 'mission-board', x: 5, y: 2, w: 3, h: 1, solid: true, interactiveId: 'mission-board', label: 'Focus Charter', hint: 'Press E to view room mission & files' },
    { id: 'fs-terminal', kind: 'task-terminal', x: 30, y: 3, w: 2, h: 1, solid: true, interactiveId: 'task-terminal', label: 'Quiet Task Queue', hint: 'Press E to assign or inspect agent tasks' },
    { id: 'fs-whiteboard', kind: 'whiteboard', x: 25, y: 15, w: 3, h: 1, solid: true, interactiveId: 'whiteboard', label: 'Reflection Board', hint: 'Press E to open shared notes & chat' },
    // Deep work desks
    { id: 'dw-d1', kind: 'desk', x: 18, y: 4, w: 3, h: 1, solid: true },
    { id: 'dw-c1', kind: 'chair', x: 19, y: 5, w: 1, h: 1, solid: false, sittable: true },
    { id: 'dw-d2', kind: 'desk', x: 24, y: 4, w: 3, h: 1, solid: true },
    { id: 'dw-c2', kind: 'chair', x: 25, y: 5, w: 1, h: 1, solid: false, sittable: true },
    { id: 'dw-d3', kind: 'desk', x: 18, y: 8, w: 3, h: 1, solid: true },
    { id: 'dw-c3', kind: 'chair', x: 19, y: 9, w: 1, h: 1, solid: false, sittable: true },
    { id: 'dw-d4', kind: 'desk', x: 24, y: 8, w: 3, h: 1, solid: true },
    { id: 'dw-c4', kind: 'chair', x: 25, y: 9, w: 1, h: 1, solid: false, sittable: true },
    // Pods
    { id: 'pa-desk', kind: 'table', x: 3, y: 17, w: 3, h: 1, solid: true },
    { id: 'pa-c1', kind: 'chair', x: 4, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pa-c2', kind: 'chair', x: 5, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pb-desk', kind: 'table', x: 12, y: 17, w: 3, h: 1, solid: true },
    { id: 'pb-c1', kind: 'chair', x: 13, y: 18, w: 1, h: 1, solid: false, sittable: true },
    { id: 'pb-c2', kind: 'chair', x: 14, y: 18, w: 1, h: 1, solid: false, sittable: true },
    // Tea lounge
    { id: 'fs-tea', kind: 'counter', x: 29, y: 16, w: 4, h: 1, solid: true, label: 'Matcha & Tea Bar' },
    { id: 'fs-sofa', kind: 'sofa', x: 22, y: 18, w: 4, h: 1, solid: true },
    { id: 'fs-cafe-table', kind: 'cafe-table', x: 23, y: 20, w: 2, h: 2, solid: true },
    { id: 'fs-stool-1', kind: 'stool', x: 22, y: 20, w: 1, h: 1, solid: false, sittable: true },
    { id: 'fs-stool-2', kind: 'stool', x: 25, y: 20, w: 1, h: 1, solid: false, sittable: true },
    { id: 'fs-stool-3', kind: 'stool', x: 23, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'fs-stool-4', kind: 'stool', x: 24, y: 19, w: 1, h: 1, solid: false, sittable: true },
    { id: 'fs-shelf', kind: 'bookshelf', x: 33, y: 17, w: 1, h: 3, solid: true },
    { id: 'light-fs-1', kind: 'light', x: 8, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-fs-2', kind: 'light', x: 22, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-fs-3', kind: 'light', x: 30, y: 6, w: 1, h: 1, solid: false },
    { id: 'light-fs-4', kind: 'light', x: 5, y: 16, w: 1, h: 1, solid: false },
    { id: 'light-fs-5', kind: 'light', x: 14, y: 16, w: 1, h: 1, solid: false },
    { id: 'light-fs-6', kind: 'light', x: 27, y: 18, w: 1, h: 1, solid: false },
    // Plants
    { id: 'fsp1', kind: 'plant', x: 2, y: 2, w: 1, h: 1, solid: true },
    { id: 'fsp2', kind: 'plant', x: 12, y: 2, w: 1, h: 1, solid: true },
    { id: 'fsp3', kind: 'plant', x: 2, y: 10, w: 1, h: 1, solid: true },
    { id: 'fsp4', kind: 'plant', x: 33, y: 21, w: 1, h: 1, solid: true },
  ],
});

export const LOBBIES: LobbyMap[] = [MAIN_HQ, ENG_STUDIO, SKYLINE_LOUNGE, FOCUS_SANCTUARY];
export const DEFAULT_LOBBY = MAIN_HQ;

// Backward-compatible exports for default lobby
export const MAP_ZONES = MAIN_HQ.zones;
export const MAP_PROPS = MAIN_HQ.props;
export const DEV_WORKSTATIONS = MAIN_HQ.workstations;
export const MEETING_SEATS = MAIN_HQ.meetingSeats;

export function getLobbyById(id?: string | null): LobbyMap {
  return LOBBIES.find((l) => l.id === id) ?? DEFAULT_LOBBY;
}

/**
 * Circle-vs-tile collision check. Tile units put every tile centre on an
 * integer, so a circle is walkable only when all 8 extreme points of its
 * bounding box round into free tiles. This is what keeps avatars from
 * clipping a wall corner by a fraction of a tile.
 */
export function isWalkable(tx: number, ty: number, lobby: LobbyMap = DEFAULT_LOBBY, radius = 0.28): boolean {
  const offsets = [
    [-radius, 0],
    [radius, 0],
    [0, -radius],
    [0, radius],
    [-radius, -radius],
    [radius, -radius],
    [-radius, radius],
    [radius, radius],
  ];
  for (const [ox, oy] of offsets) {
    const gx = Math.round(tx + ox);
    const gy = Math.round(ty + oy);
    if (gx < 0 || gx >= lobby.cols || gy < 0 || gy >= lobby.rows) return false;
    if (lobby.solidGrid[gy * lobby.cols + gx] === 1) return false;
  }
  return true;
}

/**
 * Returns the genuinely closest walkable tile centre (not a raster-scan hit).
 * Used by the unstuck safety net, so it can never teleport an avatar to a
 * spot on the far side of a wall.
 */
export function findNearestWalkable(tx: number, ty: number, lobby: LobbyMap = DEFAULT_LOBBY): { x: number; y: number } {
  if (isWalkable(tx, ty, lobby)) return { x: tx, y: ty };
  let best = { ...lobby.spawn };
  let bestDist = Infinity;
  for (let gy = 1; gy < lobby.rows - 1; gy += 1) {
    for (let gx = 1; gx < lobby.cols - 1; gx += 1) {
      if (!isWalkable(gx, gy, lobby)) continue;
      const d = (gx - tx) ** 2 + (gy - ty) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = { x: gx, y: gy };
      }
    }
  }
  return best;
}

export function isChairTile(tx: number, ty: number, lobby: LobbyMap = DEFAULT_LOBBY): boolean {
  return lobby.chairSet.has(`${Math.round(tx)},${Math.round(ty)}`);
}

export function zoneAt(tx: number, ty: number, lobby: LobbyMap = DEFAULT_LOBBY): MapZone | null {
  const x = Math.round(tx);
  const y = Math.round(ty);
  for (const zone of lobby.zones) {
    if (x >= zone.x1 && x <= zone.x2 && y >= zone.y1 && y <= zone.y2) {
      return zone;
    }
  }
  return null;
}

export function nearestInteractiveObject(tx: number, ty: number, lobby: LobbyMap = DEFAULT_LOBBY): MapProp | null {
  let best: MapProp | null = null;
  let bestDist = 2.25;
  for (const prop of lobby.props) {
    if (!prop.interactiveId) continue;
    const cx = prop.x + prop.w / 2 - 0.5;
    const cy = prop.y + prop.h / 2 - 0.5;
    const dist = Math.hypot(tx - cx, ty - cy);
    if (dist <= bestDist) {
      bestDist = dist;
      best = prop;
    }
  }
  return best;
}

/**
 * Walkability along a straight segment, sampled every 0.1 tiles (endpoints
 * included). Conservative enough that anything this returns true for can be
 * followed by the runtime's circle collision without snagging.
 */
export function hasLineOfSight(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lobby: LobbyMap = DEFAULT_LOBBY,
): boolean {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  if (dist < 1e-6) return isWalkable(x1, y1, lobby);
  const steps = Math.max(2, Math.ceil(dist / 0.1));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    if (!isWalkable(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, lobby)) return false;
  }
  return true;
}

/** 8-directional A* over tile centres, corner-cutting forbidden. Excludes the start tile. */
function searchTiles(
  lobby: LobbyMap,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
): { x: number; y: number }[] {
  const cols = lobby.cols;
  const total = cols * lobby.rows;
  const startIdx = sy * cols + sx;
  const targetIdx = ty * cols + tx;
  if (lobby.solidGrid[targetIdx] === 1 || startIdx === targetIdx) return [];

  const gScore = new Float64Array(total).fill(Infinity);
  const fScore = new Float64Array(total).fill(Infinity);
  const closed = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(tx - sx, ty - sy);
  const open: number[] = [startIdx];

  const dirs: [number, number, number][] = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  while (open.length > 0) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i += 1) {
      if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
    }
    const curr = open.splice(bestPos, 1)[0];

    if (curr === targetIdx) {
      const tiles: { x: number; y: number }[] = [];
      let p: number = curr;
      while (p !== -1 && p !== startIdx) {
        tiles.push({ x: p % cols, y: Math.floor(p / cols) });
        p = parent[p];
      }
      return tiles.reverse();
    }

    closed[curr] = 1;
    const cx = curr % cols;
    const cy = Math.floor(curr / cols);

    for (const [dx, dy, cost] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= lobby.rows) continue;
      const nIdx = ny * cols + nx;
      if (closed[nIdx] || lobby.solidGrid[nIdx] === 1) continue;
      if (dx !== 0 && dy !== 0) {
        if (
          lobby.solidGrid[cy * cols + (cx + dx)] === 1 ||
          lobby.solidGrid[(cy + dy) * cols + cx] === 1
        ) {
          continue;
        }
      }
      const candG = gScore[curr] + cost;
      if (candG < gScore[nIdx]) {
        parent[nIdx] = curr;
        gScore[nIdx] = candG;
        fScore[nIdx] = candG + Math.hypot(tx - nx, ty - ny);
        if (!open.includes(nIdx)) open.push(nIdx);
      }
    }
  }
  return [];
}

/** Builds a collision-validated path from a continuous start to a continuous goal. */
function buildPath(
  start: { x: number; y: number },
  goal: { x: number; y: number },
  lobby: LobbyMap,
): { x: number; y: number }[] {
  const gx = Math.round(goal.x);
  const gy = Math.round(goal.y);
  if (!isWalkable(goal.x, goal.y, lobby) || !isWalkable(gx, gy, lobby)) return [];
  if (Math.hypot(goal.x - start.x, goal.y - start.y) < 0.05) return [{ x: goal.x, y: goal.y }];
  if (hasLineOfSight(start.x, start.y, goal.x, goal.y, lobby)) return [{ x: goal.x, y: goal.y }];

  const sx = Math.round(start.x);
  const sy = Math.round(start.y);
  if (!isWalkable(sx, sy, lobby)) return [];

  const tiles = searchTiles(lobby, sx, sy, gx, gy);
  if (tiles.length === 0) return [];

  const points = tiles.slice();
  const last = points[points.length - 1];
  if (Math.hypot(last.x - goal.x, last.y - goal.y) > 0.01) points.push({ x: goal.x, y: goal.y });
  else points[points.length - 1] = { x: goal.x, y: goal.y };

  // String-pull: greedily jump to the furthest point with clear line of sight.
  // Every hop emitted here is LOS-validated, so the runtime can follow it
  // without ever sliding along or jamming into geometry.
  const out: { x: number; y: number }[] = [];
  let curX = start.x;
  let curY = start.y;
  let i = 0;
  while (i < points.length) {
    let furthest = -1;
    for (let j = points.length - 1; j >= i; j -= 1) {
      if (hasLineOfSight(curX, curY, points[j].x, points[j].y, lobby)) {
        furthest = j;
        break;
      }
    }
    if (furthest === -1) return [];
    out.push(points[furthest]);
    curX = points[furthest].x;
    curY = points[furthest].y;
    i = furthest + 1;
  }
  return out;
}

/**
 * Click-to-move path.
 * 1. Click inside a walkable spot → exact any-angle path to that spot.
 * 2. Click on furniture/wall → nearest reachable walkable tile around it
 *    (nearest first, so the avatar arrives on the side you clicked).
 * Every returned hop is validated with the avatar's collision radius.
 */
export function findTilePath(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  lobby: LobbyMap = DEFAULT_LOBBY,
): { x: number; y: number }[] {
  const clampX = (v: number) => Math.max(1, Math.min(lobby.cols - 2, v));
  const clampY = (v: number) => Math.max(1, Math.min(lobby.rows - 2, v));

  const start = { x: clampX(fromX), y: clampY(fromY) };
  if (!isWalkable(start.x, start.y, lobby)) {
    const safe = findNearestWalkable(start.x, start.y, lobby);
    start.x = safe.x;
    start.y = safe.y;
  }

  const rawGoal = { x: clampX(toX), y: clampY(toY) };
  const direct = buildPath(start, rawGoal, lobby);
  if (direct.length > 0) return direct;

  const candidates: { x: number; y: number; d: number }[] = [];
  const radius = 3;
  for (let gy = Math.max(1, Math.round(rawGoal.y) - radius); gy <= Math.min(lobby.rows - 2, Math.round(rawGoal.y) + radius); gy += 1) {
    for (let gx = Math.max(1, Math.round(rawGoal.x) - radius); gx <= Math.min(lobby.cols - 2, Math.round(rawGoal.x) + radius); gx += 1) {
      if (gx === Math.round(rawGoal.x) && gy === Math.round(rawGoal.y)) continue;
      if (!isWalkable(gx, gy, lobby)) continue;
      candidates.push({ x: gx, y: gy, d: (gx - rawGoal.x) ** 2 + (gy - rawGoal.y) ** 2 });
    }
  }
  candidates.sort((a, b) => a.d - b.d);

  let tried = 0;
  for (const c of candidates) {
    const path = buildPath(start, { x: c.x, y: c.y }, lobby);
    if (path.length > 0) return path;
    tried += 1;
    if (tried >= 16) break;
  }
  return [];
}

/**
 * Computes Gather-style spatial proximity & audio gain (0..1) between two positions.
 */
export function computeSpatialAudio(
  me: { x: number; y: number; zone: string | null },
  other: { x: number; y: number; zone: string | null },
  lobby: LobbyMap = DEFAULT_LOBBY,
): { inRange: boolean; gain: number; distance: number } {
  const meZone = lobby.zones.find((z) => z.id === me.zone) ?? zoneAt(me.x, me.y, lobby);
  const otherZone = lobby.zones.find((z) => z.id === other.zone) ?? zoneAt(other.x, other.y, lobby);
  const distance = Math.hypot(me.x - other.x, me.y - other.y);

  if (meZone?.private || otherZone?.private) {
    const samePrivate = Boolean(meZone?.id && meZone.id === otherZone?.id);
    return {
      inRange: samePrivate,
      gain: samePrivate ? 1 : 0,
      distance,
    };
  }

  if (distance <= 2.2) return { inRange: true, gain: 1, distance };
  if (distance <= PROXIMITY_RADIUS) {
    const ratio = 1 - (distance - 2.2) / (PROXIMITY_RADIUS - 2.2);
    return { inRange: true, gain: Math.max(0.18, Math.min(1, ratio)), distance };
  }
  return { inRange: false, gain: 0, distance };
}
