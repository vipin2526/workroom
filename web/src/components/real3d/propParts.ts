import type { MapProp } from '../../lib/realMap';

export type PartGeo = 'box' | 'cyl' | 'sphere';

export interface PartSpec {
  geo: PartGeo;
  /** box: [w, h, d]; cyl: [radiusTop, radiusBottom, height, segments]; sphere: [radius, widthSegments, heightSegments] */
  args: number[];
  pos: [number, number, number];
  rot?: [number, number, number];
  /** Non-uniform scale, e.g. stretching a round table into an oval top. */
  scale?: [number, number, number];
  color: string;
  /** Screens/LEDs: rendered with an unlit material so they glow. */
  glow?: boolean;
}

export interface PropBuild {
  parts: PartSpec[];
  /** Whole-prop Y rotation in radians (bookshelf uses Math.PI / 2 when tall). */
  rotY?: number;
}

const FLOOR = 0.08;

const COLORS = {
  wood: '#7f5c3b',
  woodDark: '#4d3a27',
  woodTop: '#3b2c1d',
  metal: '#93a1b0',
  metalDark: '#3a444f',
  plastic: '#1d2836',
  plasticLight: '#2c3b4b',
  porcelain: '#e8eef5',
  faint: '#9db0c4',
  fabricDark: '#26313d',
  leaf: '#2f8f66',
  leafLight: '#49b184',
  ink: '#ffffff',
  screenCyan: '#22d3ee',
  screenBlue: '#3b82f6',
  screenWarm: '#fde68a',
  screenTeal: '#2dd4bf',
  screenBar: '#60a5fa',
  ledGreen: '#34d399',
  ledAmber: '#f59e0b',
} as const;

const DEFAULT_FABRIC = '#3b4a5a';

const BOOK_COLORS = ['#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#f472b6', '#fb7185'];
const STROKE_COLORS = ['#a78bfa', '#f472b6', '#38bdf8'];

type Triple = [number, number, number];
type Quad = [number, number, number, number];

interface BoxItem {
  position: Triple;
  scale: Triple;
}

function box(args: Triple, pos: Triple, color: string, rot?: Triple): PartSpec {
  return rot ? { geo: 'box', args, pos, rot, color } : { geo: 'box', args, pos, color };
}

function cyl(args: Quad, pos: Triple, color: string, rot?: Triple): PartSpec {
  return rot ? { geo: 'cyl', args, pos, rot, color } : { geo: 'cyl', args, pos, color };
}

function sphere(args: Triple, pos: Triple, color: string, glow?: boolean): PartSpec {
  return glow ? { geo: 'sphere', args, pos, color, glow } : { geo: 'sphere', args, pos, color };
}

function fromItems(list: BoxItem[], color: string, glow = false): PartSpec[] {
  return list.map((item) => {
    const spec: PartSpec = { geo: 'box', args: item.scale, pos: item.position, color };
    if (glow) spec.glow = true;
    return spec;
  });
}

function pick(colors: string[], index: number): string {
  return colors[index % colors.length];
}

function buildDesk(prop: MapProp): PropBuild {
  const w = Math.max(0.95, prop.w - 0.24);
  const d = Math.max(0.48, prop.h - 0.3);
  const surface = FLOOR + 0.62;
  const monitorX = Math.min(w * 0.26, 0.55);
  const monitorZ = -d / 2 + 0.11;
  const lx = w / 2 - 0.09;
  const lz = d / 2 - 0.09;

  const bodies: BoxItem[] = [
    { position: [-monitorX, surface + 0.095, monitorZ], scale: [0.3, 0.19, 0.035] },
    { position: [monitorX, surface + 0.095, monitorZ], scale: [0.3, 0.19, 0.035] },
  ];

  const screens: BoxItem[] = [
    { position: [-monitorX, surface + 0.095, monitorZ + 0.021], scale: [0.26, 0.15, 0.008] },
    { position: [monitorX, surface + 0.095, monitorZ + 0.021], scale: [0.26, 0.15, 0.008] },
  ];

  return {
    parts: [
      box([w, 0.07, d], [0, surface - 0.035, 0], COLORS.wood),
      ...fromItems(
        [
          { position: [-lx, FLOOR + 0.28, -lz], scale: [0.07, 0.56, 0.07] },
          { position: [lx, FLOOR + 0.28, -lz], scale: [0.07, 0.56, 0.07] },
          { position: [-lx, FLOOR + 0.28, lz], scale: [0.07, 0.56, 0.07] },
          { position: [lx, FLOOR + 0.28, lz], scale: [0.07, 0.56, 0.07] },
        ],
        COLORS.metalDark,
      ),
      // Monitors sit at the back edge and face +Z, toward the chair.
      ...fromItems(bodies, COLORS.plastic),
      ...fromItems(screens, COLORS.screenCyan, true),
      box(
        [Math.min(0.42, w * 0.32), 0.024, 0.13],
        [0, surface + 0.012, -d / 2 + 0.28],
        COLORS.plasticLight,
      ),
      cyl([0.05, 0.045, 0.09, 10], [w / 2 - 0.16, surface + 0.045, -d / 2 + 0.36], COLORS.porcelain),
    ],
  };
}

function buildMeetingTable(prop: MapProp): PropBuild {
  const w = Math.max(1, prop.w - 0.3);
  const d = Math.max(0.55, prop.h - 0.3);
  const surface = FLOOR + 0.62;
  const lx = w / 2 - 0.13;
  const lz = d / 2 - 0.13;

  return {
    parts: [
      box([w, 0.09, d], [0, surface - 0.045, 0], COLORS.woodTop),
      ...fromItems(
        [
          { position: [-lx, FLOOR + 0.275, -lz], scale: [0.09, 0.55, 0.09] },
          { position: [lx, FLOOR + 0.275, -lz], scale: [0.09, 0.55, 0.09] },
          { position: [-lx, FLOOR + 0.275, lz], scale: [0.09, 0.55, 0.09] },
          { position: [lx, FLOOR + 0.275, lz], scale: [0.09, 0.55, 0.09] },
        ],
        COLORS.woodDark,
      ),
    ],
  };
}

function buildCafeTable(prop: MapProp): PropBuild {
  const minDim = Math.min(prop.w, prop.h);
  const longDim = Math.max(prop.w, prop.h);
  const radius = Math.max(0.3, minDim * 0.42);
  const stretch = Math.max(1, (longDim * 0.9) / (radius * 2));
  const axisX = prop.w >= prop.h;
  const surface = FLOOR + 0.62;
  const spread = Math.min(longDim * 0.3, 1.2);

  const seats = [1, -1].map((sign): { plate: Triple; cup: Triple } =>
    axisX
      ? {
          plate: [sign * spread, surface + 0.01, 0],
          cup: [sign * spread, surface + 0.055, 0.17],
        }
      : {
          plate: [0, surface + 0.01, sign * spread],
          cup: [0.17, surface + 0.055, sign * spread],
        },
  );

  return {
    parts: [
      {
        ...cyl([radius, radius, 0.07, 20], [0, surface - 0.035, 0], COLORS.wood),
        scale: axisX ? [stretch, 1, 1] : [1, 1, stretch],
      },
      cyl([0.055, 0.075, 0.47, 10], [0, FLOOR + 0.235, 0], COLORS.metalDark),
      ...seats.flatMap((seat) => [
        cyl([0.11, 0.11, 0.018, 14], seat.plate, COLORS.porcelain),
        cyl([0.045, 0.04, 0.07, 10], seat.cup, COLORS.porcelain),
      ]),
    ],
  };
}

function buildCounter(prop: MapProp): PropBuild {
  const w = Math.max(1, prop.w - 0.2);
  const d = Math.max(0.5, prop.h - 0.24);
  const surface = FLOOR + 0.55;

  return {
    parts: [
      box([w, 0.44, d], [0, FLOOR + 0.22, 0], COLORS.plastic),
      box([w + 0.04, 0.05, d + 0.04], [0, surface - 0.025, 0], COLORS.wood),
      box([w - 0.12, 0.38, 0.02], [0, FLOOR + 0.22, d / 2 + 0.005], COLORS.plasticLight),
      box([0.3, 0.24, 0.22], [-w / 2 + 0.4, surface + 0.12, 0], COLORS.metal),
      ...[w / 2 - 0.6, w / 2 - 0.42].map((x, index) =>
        cyl([0.045, 0.04, 0.09, 10], [x, surface + 0.045, index === 0 ? -0.08 : 0.1], COLORS.porcelain),
      ),
    ],
  };
}

function buildSofa(prop: MapProp): PropBuild {
  const fabric = prop.tint ?? DEFAULT_FABRIC;
  const w = Math.max(0.8, prop.w - 0.14);
  const d = Math.max(0.6, prop.h - 0.14);
  const horizontal = prop.w >= prop.h;

  const arms: BoxItem[] = horizontal
    ? [
        { position: [-(w / 2 - 0.07), FLOOR + 0.22, 0], scale: [0.14, 0.44, d] },
        { position: [w / 2 - 0.07, FLOOR + 0.22, 0], scale: [0.14, 0.44, d] },
      ]
    : [
        { position: [0, FLOOR + 0.22, -(d / 2 - 0.07)], scale: [w, 0.44, 0.14] },
        { position: [0, FLOOR + 0.22, d / 2 - 0.07], scale: [w, 0.44, 0.14] },
      ];

  return {
    parts: [
      box([w, 0.34, d], [0, FLOOR + 0.17, 0], fabric),
      box([Math.max(0.3, w - 0.24), 0.08, Math.max(0.3, d - 0.24)], [0, FLOOR + 0.38, 0], fabric),
      horizontal
        ? box([w, 0.5, 0.16], [0, FLOOR + 0.33, -d / 2 + 0.08], COLORS.fabricDark)
        : box([0.16, 0.5, d], [-w / 2 + 0.08, FLOOR + 0.33, 0], COLORS.fabricDark),
      ...fromItems(arms, COLORS.fabricDark),
    ],
  };
}

function buildChair(prop: MapProp): PropBuild {
  const size = Math.max(0.32, Math.min(0.46, Math.min(prop.w, prop.h) * 0.46));
  const off = size / 2 - 0.05;

  return {
    parts: [
      box([size, 0.06, size], [0, FLOOR + 0.42, 0], DEFAULT_FABRIC),
      box([size, 0.32, 0.06], [0, FLOOR + 0.61, size / 2 - 0.03], COLORS.fabricDark),
      ...fromItems(
        [
          { position: [-off, FLOOR + 0.195, -off], scale: [0.05, 0.39, 0.05] },
          { position: [off, FLOOR + 0.195, -off], scale: [0.05, 0.39, 0.05] },
          { position: [-off, FLOOR + 0.195, off], scale: [0.05, 0.39, 0.05] },
          { position: [off, FLOOR + 0.195, off], scale: [0.05, 0.39, 0.05] },
        ],
        COLORS.metalDark,
      ),
    ],
  };
}

function buildStool(prop: MapProp): PropBuild {
  const radius = Math.max(0.18, Math.min(0.25, Math.min(prop.w, prop.h) * 0.25));

  const legs = [0, 1, 2].map((index) => {
    const angle = (index / 3) * Math.PI * 2 + Math.PI / 6;
    return cyl(
      [0.022, 0.026, 0.38, 8],
      [Math.cos(angle) * radius * 0.62, FLOOR + 0.19, Math.sin(angle) * radius * 0.62],
      COLORS.metalDark,
    );
  });

  return {
    parts: [cyl([radius, radius, 0.06, 14], [0, FLOOR + 0.42, 0], COLORS.wood), ...legs],
  };
}

function buildPlant(): PropBuild {
  return {
    parts: [
      cyl([0.15, 0.123, 0.2, 10], [0, FLOOR + 0.1, 0], COLORS.woodDark),
      sphere([0.24, 8, 6], [0, FLOOR + 0.4, 0], COLORS.leaf),
      sphere([0.17, 7, 5], [-0.13, FLOOR + 0.56, 0.05], COLORS.leafLight),
      sphere([0.14, 7, 5], [0.11, FLOOR + 0.64, -0.05], COLORS.leaf),
    ],
  };
}

function buildFridge(prop: MapProp): PropBuild {
  const w = Math.max(0.6, prop.w - 0.24);
  const d = Math.max(0.6, prop.h - 0.24);

  return {
    parts: [
      box([w, 1.35, d], [0, FLOOR + 0.675, 0], COLORS.metal),
      box([0.035, 0.42, 0.035], [w / 2 - 0.12, FLOOR + 0.9, d / 2 + 0.02], COLORS.metalDark),
      box([w - 0.05, 0.018, 0.012], [0, FLOOR + 1.03, d / 2 + 0.008], COLORS.plastic),
    ],
  };
}

function buildBookshelf(prop: MapProp): PropBuild {
  const rotated = prop.h > prop.w;
  const width = Math.max(0.8, Math.max(prop.w, prop.h) - 0.16);
  const depth = Math.max(0.36, Math.min(0.64, Math.min(prop.w, prop.h) - 0.2));
  const shelfYs = [FLOOR + 0.34, FLOOR + 0.74, FLOOR + 1.14];

  const frame: BoxItem[] = [
    { position: [0, FLOOR + 0.8, -depth / 2 + 0.03], scale: [width, 1.6, 0.05] },
    { position: [-(width / 2 - 0.035), FLOOR + 0.8, 0], scale: [0.07, 1.6, depth] },
    { position: [width / 2 - 0.035, FLOOR + 0.8, 0], scale: [0.07, 1.6, depth] },
    ...shelfYs.map(
      (y): BoxItem => ({ position: [0, y, 0], scale: [width - 0.1, 0.045, depth - 0.04] }),
    ),
  ];

  const books: PartSpec[] = shelfYs.flatMap((y, shelf) =>
    [0, 1].map((slot) =>
      box(
        [0.11, 0.24, 0.2],
        [
          -(width - 0.5) / 2 + ((width - 0.5) / 2) * (slot + 0.2) + shelf * 0.02,
          y + 0.145,
          -0.02,
        ],
        pick(BOOK_COLORS, shelf * 2 + slot),
      ),
    ),
  );

  return {
    rotY: rotated ? Math.PI / 2 : undefined,
    parts: [...fromItems(frame, COLORS.woodDark), ...books],
  };
}

function buildPrinter(prop: MapProp): PropBuild {
  const w = Math.max(0.6, prop.w - 0.3);
  const d = Math.max(0.6, prop.h - 0.3);

  return {
    parts: [
      box([w, 0.3, d], [0, FLOOR + 0.15, 0], COLORS.plasticLight),
      box([w * 0.72, 0.025, 0.2], [0, FLOOR + 0.315, d / 2 - 0.06], COLORS.porcelain),
      sphere([0.022, 6, 5], [w / 2 - 0.14, FLOOR + 0.3, d / 2 + 0.012], COLORS.ledGreen, true),
    ],
  };
}

function buildTv(prop: MapProp): PropBuild {
  const w = Math.max(1, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const backZ = -d / 2 + 0.07;

  return {
    parts: [
      box([w * 0.5, 0.06, d * 0.55], [0, FLOOR + 0.03, backZ + 0.1], COLORS.plastic),
      box([0.1, 0.44, 0.1], [0, FLOOR + 0.24, backZ + 0.04], COLORS.metalDark),
      box([w * 0.92, 0.8, 0.08], [0, FLOOR + 0.82, backZ], COLORS.plastic),
      {
        ...box([w * 0.82, 0.66, 0.012], [0, FLOOR + 0.82, backZ + 0.047], COLORS.screenBlue),
        glow: true,
      },
    ],
  };
}

function buildMissionBoard(prop: MapProp): PropBuild {
  const w = Math.max(1.8, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const panelZ = -d / 2 + 0.12;
  const bottom = FLOOR + 0.55;
  const height = 1.05;
  const inner = w - 0.5;

  const frame: BoxItem[] = [
    { position: [0, bottom + height / 2, panelZ], scale: [w, height, 0.07] },
    { position: [-(w / 2 - 0.2), bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
    { position: [w / 2 - 0.2, bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
  ];

  const lines: BoxItem[] = [0.72, 0.88, 0.54, 0.66].map(
    (ratio, index): BoxItem => ({
      position: [
        -inner / 2 + (inner * ratio) / 2,
        bottom + height - 0.32 - index * 0.13,
        panelZ + 0.042,
      ],
      scale: [inner * ratio, 0.035, 0.01],
    }),
  );

  return {
    parts: [
      ...fromItems(frame, COLORS.metalDark),
      { ...box([w - 0.4, 0.08, 0.012], [0, bottom + height - 0.12, panelZ + 0.045], COLORS.screenTeal), glow: true },
      ...fromItems(lines, COLORS.faint),
    ],
  };
}

function buildTaskTerminal(prop: MapProp): PropBuild {
  const w = Math.max(1, prop.w - 0.4);
  const d = Math.max(0.55, prop.h - 0.3);

  return {
    parts: [
      box([w, 0.5, d], [0, FLOOR + 0.25, 0], COLORS.plastic),
      {
        ...box([w * 0.72, 0.42, 0.05], [0, FLOOR + 0.74, -0.12], COLORS.screenCyan, [-0.35, 0, 0]),
        glow: true,
      },
      box([w * 0.55, 0.025, 0.16], [0, FLOOR + 0.515, d / 2 - 0.18], COLORS.plasticLight),
    ],
  };
}

function buildWhiteboard(prop: MapProp): PropBuild {
  const w = Math.max(1.8, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const panelZ = -d / 2 + 0.12;
  const bottom = FLOOR + 0.55;
  const height = 1;
  const inner = w - 0.5;

  const frame: BoxItem[] = [
    { position: [0, bottom + height / 2, panelZ], scale: [w, height, 0.06] },
    { position: [-(w / 2 - 0.2), bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
    { position: [w / 2 - 0.2, bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
  ];

  const strokes: BoxItem[] = [0, 1, 2].map(
    (index): BoxItem => ({
      position: [
        -inner / 2 + inner * (0.2 + index * 0.22),
        bottom + height - 0.26 - index * 0.16,
        panelZ + 0.05,
      ],
      scale: [inner * (0.34 - index * 0.06), 0.035, 0.01],
    }),
  );

  return {
    parts: [
      ...fromItems(frame, COLORS.metalDark),
      {
        ...box([w - 0.18, height - 0.14, 0.012], [0, bottom + height / 2, panelZ + 0.035], COLORS.screenWarm),
        glow: true,
      },
      ...strokes.map((item, index) => box(item.scale, item.position, pick(STROKE_COLORS, index))),
    ],
  };
}

function buildRepoRack(prop: MapProp): PropBuild {
  const w = Math.max(0.6, prop.w - 0.24);
  const d = Math.max(0.6, prop.h - 0.24);
  const frontZ = d / 2 + 0.02;

  const rails: BoxItem[] = [
    { position: [-(w / 2 - 0.12), FLOOR + 0.7, frontZ], scale: [0.045, 1.28, 0.045] },
    { position: [w / 2 - 0.12, FLOOR + 0.7, frontZ], scale: [0.045, 1.28, 0.045] },
  ];

  const green: BoxItem[] = [];
  const amber: BoxItem[] = [];
  for (let index = 0; index < 6; index += 1) {
    const item: BoxItem = {
      position: [w / 2 - 0.16, FLOOR + 0.34 + index * 0.16, frontZ + 0.008],
      scale: [0.06, 0.03, 0.012],
    };
    (index % 2 === 0 ? green : amber).push(item);
  }

  return {
    parts: [
      box([w, 1.4, d], [0, FLOOR + 0.7, 0], COLORS.plastic),
      ...fromItems(rails, COLORS.metal),
      ...fromItems(green, COLORS.ledGreen, true),
      ...fromItems(amber, COLORS.ledAmber, true),
    ],
  };
}

function buildActivityScreen(prop: MapProp): PropBuild {
  const w = Math.max(2, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const panelZ = -d / 2 + 0.12;
  const bottom = 0.9;
  const height = 0.6;
  const inner = w - 0.4;

  const frame: BoxItem[] = [
    { position: [0, bottom + height / 2, panelZ], scale: [w, height, 0.07] },
    { position: [-(w / 2 - 0.25), bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
    { position: [w / 2 - 0.25, bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
  ];

  const bars: BoxItem[] = [0, 1, 2, 3].map(
    (index): BoxItem => ({
      position: [
        -inner / 2 + inner * (0.16 + index * 0.24),
        bottom + height - 0.18 - (index % 2) * 0.12,
        panelZ + 0.045,
      ],
      scale: [inner * 0.16, 0.045, 0.01],
    }),
  );

  return {
    parts: [
      ...fromItems(frame, COLORS.metalDark),
      {
        ...box([w - 0.16, height - 0.1, 0.012], [0, bottom + height / 2, panelZ + 0.035], COLORS.screenBlue),
        glow: true,
      },
      ...fromItems(bars, COLORS.screenBar, true),
    ],
  };
}

export function buildPropParts(prop: MapProp): PropBuild | null {
  switch (prop.kind) {
    case 'desk':
      return buildDesk(prop);
    case 'table':
      return buildMeetingTable(prop);
    case 'cafe-table':
      return buildCafeTable(prop);
    case 'counter':
      return buildCounter(prop);
    case 'sofa':
      return buildSofa(prop);
    case 'chair':
      return buildChair(prop);
    case 'stool':
      return buildStool(prop);
    case 'plant':
      return buildPlant();
    case 'fridge':
      return buildFridge(prop);
    case 'bookshelf':
      return buildBookshelf(prop);
    case 'printer':
      return buildPrinter(prop);
    case 'tv':
      return buildTv(prop);
    case 'mission-board':
      return buildMissionBoard(prop);
    case 'task-terminal':
      return buildTaskTerminal(prop);
    case 'whiteboard':
      return buildWhiteboard(prop);
    case 'repo-rack':
      return buildRepoRack(prop);
    case 'activity-screen':
      return buildActivityScreen(prop);
    default:
      return null;
  }
}
