import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import * as THREE from 'three';
import type { MapProp } from '../../lib/realMap';

const FLOOR = 0.08;

interface BoxInstance {
  position: [number, number, number];
  scale: [number, number, number];
}

interface KindProps {
  prop: MapProp;
  highlighted: boolean;
}

function InstancedBoxes({
  items,
  material,
  colors,
  castShadow = false,
  receiveShadow = false,
}: {
  items: BoxInstance[];
  material: THREE.Material;
  colors?: string[];
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    items.forEach((item, index) => {
      matrix.makeScale(item.scale[0], item.scale[1], item.scale[2]);
      matrix.setPosition(item.position[0], item.position[1], item.position[2]);
      mesh.setMatrixAt(index, matrix);
      const hex = colors?.[index];
      if (hex) mesh.setColorAt(index, color.set(hex));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, colors]);

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      material={material}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      frustumCulled={false}
    >
      <boxGeometry args={[1, 1, 1]} />
    </instancedMesh>
  );
}

function createPalette(tint: string | undefined, highlighted: boolean) {
  const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, ...extra });
  const glow = highlighted ? 1.7 : 1;
  return {
    wood: std('#7f5c3b', { roughness: 0.78 }),
    woodDark: std('#4d3a27', { roughness: 0.85 }),
    woodTop: std('#3b2c1d', { roughness: 0.6 }),
    metal: std('#93a1b0', { metalness: 0.7, roughness: 0.32 }),
    metalDark: std('#3a444f', { metalness: 0.55, roughness: 0.45 }),
    plastic: std('#1d2836', { roughness: 0.55 }),
    plasticLight: std('#2c3b4b', { roughness: 0.6 }),
    porcelain: std('#e8eef5', { roughness: 0.35 }),
    faint: std('#9db0c4', { emissive: '#93c5fd', emissiveIntensity: 0.16, roughness: 0.6 }),
    fabric: std(tint ?? '#3b4a5a', { roughness: 0.95 }),
    fabricDark: std('#26313d', { roughness: 0.95 }),
    leaf: std('#2f8f66', { roughness: 0.8, flatShading: true }),
    leafLight: std('#49b184', { roughness: 0.8, flatShading: true }),
    screenCyan: std('#0a3a45', {
      emissive: '#22d3ee',
      emissiveIntensity: 0.85 * glow,
      roughness: 0.25,
    }),
    screenBlue: std('#0a1f3d', {
      emissive: '#3b82f6',
      emissiveIntensity: 0.75 * glow,
      roughness: 0.25,
    }),
    screenWarm: std('#4a4436', {
      emissive: '#fde68a',
      emissiveIntensity: 0.42 * glow,
      roughness: 0.4,
    }),
    screenTeal: std('#0a3a3a', {
      emissive: '#2dd4bf',
      emissiveIntensity: 0.9 * glow,
      roughness: 0.25,
    }),
    screenBar: std('#bfdbfe', {
      emissive: '#60a5fa',
      emissiveIntensity: 0.55 * glow,
      roughness: 0.4,
    }),
    ledGreen: std('#0d2a18', {
      emissive: '#34d399',
      emissiveIntensity: 1.1 * glow,
      roughness: 0.3,
    }),
    ledAmber: std('#3a2a08', {
      emissive: '#f59e0b',
      emissiveIntensity: 1 * glow,
      roughness: 0.3,
    }),
    ink: std('#ffffff', { roughness: 0.75 }),
  };
}

type Palette = ReturnType<typeof createPalette>;

function usePropPalette(tint: string | undefined, highlighted: boolean): Palette {
  const palette = useMemo(() => createPalette(tint, highlighted), [tint, highlighted]);
  useEffect(() => () => Object.values(palette).forEach((material) => material.dispose()), [palette]);
  return palette;
}

function HighlightOutline({ prop }: { prop: MapProp }) {
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#5eead4',
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  const bars = useMemo<BoxInstance[]>(() => {
    const y = 0.11;
    const inX = prop.w / 2 - 0.03;
    const inZ = prop.h / 2 - 0.03;
    const outX = prop.w / 2 + 0.07;
    const outZ = prop.h / 2 + 0.07;
    return [
      { position: [0, y, -inZ], scale: [prop.w - 0.06, 0.016, 0.07] },
      { position: [0, y, inZ], scale: [prop.w - 0.06, 0.016, 0.07] },
      { position: [-inX, y, 0], scale: [0.07, 0.016, prop.h - 0.06] },
      { position: [inX, y, 0], scale: [0.07, 0.016, prop.h - 0.06] },
      { position: [0, y, -outZ], scale: [prop.w + 0.14, 0.016, 0.035] },
      { position: [0, y, outZ], scale: [prop.w + 0.14, 0.016, 0.035] },
      { position: [-outX, y, 0], scale: [0.035, 0.016, prop.h + 0.14] },
      { position: [outX, y, 0], scale: [0.035, 0.016, prop.h + 0.14] },
      { position: [-prop.w / 2, y, -prop.h / 2], scale: [0.09, 0.016, 0.09] },
      { position: [prop.w / 2, y, -prop.h / 2], scale: [0.09, 0.016, 0.09] },
      { position: [-prop.w / 2, y, prop.h / 2], scale: [0.09, 0.016, 0.09] },
      { position: [prop.w / 2, y, prop.h / 2], scale: [0.09, 0.016, 0.09] },
    ];
  }, [prop.w, prop.h]);

  return <InstancedBoxes items={bars} material={material} />;
}

function Desk({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(0.95, prop.w - 0.24);
  const d = Math.max(0.48, prop.h - 0.3);
  const surface = FLOOR + 0.62;
  const monitorX = Math.min(w * 0.26, 0.55);
  const monitorZ = -d / 2 + 0.11;

  const legs = useMemo<BoxInstance[]>(() => {
    const lx = w / 2 - 0.09;
    const lz = d / 2 - 0.09;
    return [
      { position: [-lx, FLOOR + 0.28, -lz], scale: [0.07, 0.56, 0.07] },
      { position: [lx, FLOOR + 0.28, -lz], scale: [0.07, 0.56, 0.07] },
      { position: [-lx, FLOOR + 0.28, lz], scale: [0.07, 0.56, 0.07] },
      { position: [lx, FLOOR + 0.28, lz], scale: [0.07, 0.56, 0.07] },
    ];
  }, [w, d]);

  const bodies = useMemo<BoxInstance[]>(
    () => [
      { position: [-monitorX, surface + 0.095, monitorZ], scale: [0.3, 0.19, 0.035] },
      { position: [monitorX, surface + 0.095, monitorZ], scale: [0.3, 0.19, 0.035] },
    ],
    [monitorX, monitorZ, surface],
  );

  const screens = useMemo<BoxInstance[]>(
    () => [
      { position: [-monitorX, surface + 0.095, monitorZ + 0.021], scale: [0.26, 0.15, 0.008] },
      { position: [monitorX, surface + 0.095, monitorZ + 0.021], scale: [0.26, 0.15, 0.008] },
    ],
    [monitorX, monitorZ, surface],
  );

  return (
    <group>
      <mesh position={[0, surface - 0.035, 0]} material={mats.wood} castShadow receiveShadow>
        <boxGeometry args={[w, 0.07, d]} />
      </mesh>
      <InstancedBoxes items={legs} material={mats.metalDark} castShadow />
      {/* Monitors sit at the back edge and face +Z, toward the chair. */}
      <InstancedBoxes items={bodies} material={mats.plastic} castShadow />
      <InstancedBoxes items={screens} material={mats.screenCyan} />
      <mesh position={[0, surface + 0.012, -d / 2 + 0.28]} material={mats.plasticLight}>
        <boxGeometry args={[Math.min(0.42, w * 0.32), 0.024, 0.13]} />
      </mesh>
      <mesh position={[w / 2 - 0.16, surface + 0.045, -d / 2 + 0.36]} material={mats.porcelain} castShadow>
        <cylinderGeometry args={[0.05, 0.045, 0.09, 10]} />
      </mesh>
    </group>
  );
}

function MeetingTable({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(1, prop.w - 0.3);
  const d = Math.max(0.55, prop.h - 0.3);
  const surface = FLOOR + 0.62;

  const legs = useMemo<BoxInstance[]>(() => {
    const lx = w / 2 - 0.13;
    const lz = d / 2 - 0.13;
    return [
      { position: [-lx, FLOOR + 0.275, -lz], scale: [0.09, 0.55, 0.09] },
      { position: [lx, FLOOR + 0.275, -lz], scale: [0.09, 0.55, 0.09] },
      { position: [-lx, FLOOR + 0.275, lz], scale: [0.09, 0.55, 0.09] },
      { position: [lx, FLOOR + 0.275, lz], scale: [0.09, 0.55, 0.09] },
    ];
  }, [w, d]);

  return (
    <group>
      <mesh position={[0, surface - 0.045, 0]} material={mats.woodTop} castShadow receiveShadow>
        <boxGeometry args={[w, 0.09, d]} />
      </mesh>
      <InstancedBoxes items={legs} material={mats.woodDark} castShadow />
    </group>
  );
}

function CafeTable({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const minDim = Math.min(prop.w, prop.h);
  const longDim = Math.max(prop.w, prop.h);
  const radius = Math.max(0.3, minDim * 0.42);
  const stretch = Math.max(1, (longDim * 0.9) / (radius * 2));
  const axisX = prop.w >= prop.h;
  const surface = FLOOR + 0.62;
  const spread = Math.min(longDim * 0.3, 1.2);

  const seats = useMemo(
    () =>
      [1, -1].map((sign) =>
        axisX
          ? {
              plate: [sign * spread, surface + 0.01, 0] as [number, number, number],
              cup: [sign * spread, surface + 0.055, 0.17] as [number, number, number],
            }
          : {
              plate: [0, surface + 0.01, sign * spread] as [number, number, number],
              cup: [0.17, surface + 0.055, sign * spread] as [number, number, number],
            },
      ),
    [axisX, spread, surface],
  );

  return (
    <group>
      <mesh
        position={[0, surface - 0.035, 0]}
        scale={[axisX ? stretch : 1, 1, axisX ? 1 : stretch]}
        material={mats.wood}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[radius, radius, 0.07, 20]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.235, 0]} material={mats.metalDark} castShadow>
        <cylinderGeometry args={[0.055, 0.075, 0.47, 10]} />
      </mesh>
      {seats.map((seat, index) => (
        <group key={index}>
          <mesh position={seat.plate} material={mats.porcelain} receiveShadow>
            <cylinderGeometry args={[0.11, 0.11, 0.018, 14]} />
          </mesh>
          <mesh position={seat.cup} material={mats.porcelain}>
            <cylinderGeometry args={[0.045, 0.04, 0.07, 10]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Counter({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(1, prop.w - 0.2);
  const d = Math.max(0.5, prop.h - 0.24);
  const surface = FLOOR + 0.55;

  return (
    <group>
      <mesh position={[0, FLOOR + 0.22, 0]} material={mats.plastic} castShadow receiveShadow>
        <boxGeometry args={[w, 0.44, d]} />
      </mesh>
      <mesh position={[0, surface - 0.025, 0]} material={mats.wood} castShadow receiveShadow>
        <boxGeometry args={[w + 0.04, 0.05, d + 0.04]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.22, d / 2 + 0.005]} material={mats.plasticLight}>
        <boxGeometry args={[w - 0.12, 0.38, 0.02]} />
      </mesh>
      <mesh position={[-w / 2 + 0.4, surface + 0.12, 0]} material={mats.metal} castShadow>
        <boxGeometry args={[0.3, 0.24, 0.22]} />
      </mesh>
      {[w / 2 - 0.6, w / 2 - 0.42].map((x, index) => (
        <mesh
          key={index}
          position={[x, surface + 0.045, index === 0 ? -0.08 : 0.1]}
          material={mats.porcelain}
          castShadow
        >
          <cylinderGeometry args={[0.045, 0.04, 0.09, 10]} />
        </mesh>
      ))}
    </group>
  );
}

function Sofa({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(prop.tint, highlighted);
  const w = Math.max(0.8, prop.w - 0.14);
  const d = Math.max(0.6, prop.h - 0.14);
  const horizontal = prop.w >= prop.h;

  const arms = useMemo<BoxInstance[]>(
    () =>
      horizontal
        ? [
            { position: [-(w / 2 - 0.07), FLOOR + 0.22, 0], scale: [0.14, 0.44, d] },
            { position: [w / 2 - 0.07, FLOOR + 0.22, 0], scale: [0.14, 0.44, d] },
          ]
        : [
            { position: [0, FLOOR + 0.22, -(d / 2 - 0.07)], scale: [w, 0.44, 0.14] },
            { position: [0, FLOOR + 0.22, d / 2 - 0.07], scale: [w, 0.44, 0.14] },
          ],
    [horizontal, w, d],
  );

  return (
    <group>
      <mesh position={[0, FLOOR + 0.17, 0]} material={mats.fabric} castShadow receiveShadow>
        <boxGeometry args={[w, 0.34, d]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.38, 0]} material={mats.fabric} receiveShadow>
        <boxGeometry args={[Math.max(0.3, w - 0.24), 0.08, Math.max(0.3, d - 0.24)]} />
      </mesh>
      {horizontal ? (
        <mesh position={[0, FLOOR + 0.33, -d / 2 + 0.08]} material={mats.fabricDark} castShadow>
          <boxGeometry args={[w, 0.5, 0.16]} />
        </mesh>
      ) : (
        <mesh position={[-w / 2 + 0.08, FLOOR + 0.33, 0]} material={mats.fabricDark} castShadow>
          <boxGeometry args={[0.16, 0.5, d]} />
        </mesh>
      )}
      <InstancedBoxes items={arms} material={mats.fabricDark} castShadow />
    </group>
  );
}

function Chair({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const size = Math.max(0.32, Math.min(0.46, Math.min(prop.w, prop.h) * 0.46));

  const legs = useMemo<BoxInstance[]>(() => {
    const off = size / 2 - 0.05;
    return [
      { position: [-off, FLOOR + 0.195, -off], scale: [0.05, 0.39, 0.05] },
      { position: [off, FLOOR + 0.195, -off], scale: [0.05, 0.39, 0.05] },
      { position: [-off, FLOOR + 0.195, off], scale: [0.05, 0.39, 0.05] },
      { position: [off, FLOOR + 0.195, off], scale: [0.05, 0.39, 0.05] },
    ];
  }, [size]);

  return (
    <group>
      <mesh position={[0, FLOOR + 0.42, 0]} material={mats.fabric} castShadow receiveShadow>
        <boxGeometry args={[size, 0.06, size]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.61, size / 2 - 0.03]} material={mats.fabricDark} castShadow>
        <boxGeometry args={[size, 0.32, 0.06]} />
      </mesh>
      <InstancedBoxes items={legs} material={mats.metalDark} castShadow />
    </group>
  );
}

function Stool({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const radius = Math.max(0.18, Math.min(0.25, Math.min(prop.w, prop.h) * 0.25));

  return (
    <group>
      <mesh position={[0, FLOOR + 0.42, 0]} material={mats.wood} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius, 0.06, 14]} />
      </mesh>
      {[0, 1, 2].map((index) => {
        const angle = (index / 3) * Math.PI * 2 + Math.PI / 6;
        return (
          <mesh
            key={index}
            position={[
              Math.cos(angle) * radius * 0.62,
              FLOOR + 0.19,
              Math.sin(angle) * radius * 0.62,
            ]}
            material={mats.metalDark}
            castShadow
          >
            <cylinderGeometry args={[0.022, 0.026, 0.38, 8]} />
          </mesh>
        );
      })}
    </group>
  );
}

function Plant({ highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);

  return (
    <group>
      <mesh position={[0, FLOOR + 0.1, 0]} material={mats.woodDark} castShadow receiveShadow>
        <cylinderGeometry args={[0.15, 0.123, 0.2, 10]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.4, 0]} material={mats.leaf} castShadow>
        <sphereGeometry args={[0.24, 8, 6]} />
      </mesh>
      <mesh position={[-0.13, FLOOR + 0.56, 0.05]} material={mats.leafLight} castShadow>
        <sphereGeometry args={[0.17, 7, 5]} />
      </mesh>
      <mesh position={[0.11, FLOOR + 0.64, -0.05]} material={mats.leaf} castShadow>
        <sphereGeometry args={[0.14, 7, 5]} />
      </mesh>
    </group>
  );
}

function Fridge({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(0.6, prop.w - 0.24);
  const d = Math.max(0.6, prop.h - 0.24);

  return (
    <group>
      <mesh position={[0, FLOOR + 0.675, 0]} material={mats.metal} castShadow receiveShadow>
        <boxGeometry args={[w, 1.35, d]} />
      </mesh>
      <mesh position={[w / 2 - 0.12, FLOOR + 0.9, d / 2 + 0.02]} material={mats.metalDark} castShadow>
        <boxGeometry args={[0.035, 0.42, 0.035]} />
      </mesh>
      <mesh position={[0, FLOOR + 1.03, d / 2 + 0.008]} material={mats.plastic}>
        <boxGeometry args={[w - 0.05, 0.018, 0.012]} />
      </mesh>
    </group>
  );
}

function Bookshelf({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const rotated = prop.h > prop.w;
  const width = Math.max(0.8, Math.max(prop.w, prop.h) - 0.16);
  const depth = Math.max(0.36, Math.min(0.64, Math.min(prop.w, prop.h) - 0.2));
  const shelfYs = useMemo(() => [FLOOR + 0.34, FLOOR + 0.74, FLOOR + 1.14], []);

  const frame = useMemo<BoxInstance[]>(
    () => [
      { position: [0, FLOOR + 0.8, -depth / 2 + 0.03], scale: [width, 1.6, 0.05] },
      { position: [-(width / 2 - 0.035), FLOOR + 0.8, 0], scale: [0.07, 1.6, depth] },
      { position: [width / 2 - 0.035, FLOOR + 0.8, 0], scale: [0.07, 1.6, depth] },
      ...shelfYs.map(
        (y) =>
          ({
            position: [0, y, 0],
            scale: [width - 0.1, 0.045, depth - 0.04],
          }) as BoxInstance,
      ),
    ],
    [width, depth, shelfYs],
  );

  const books = useMemo<BoxInstance[]>(
    () =>
      shelfYs.flatMap((y, shelf) =>
        [0, 1].map(
          (slot) =>
            ({
              position: [-(width - 0.5) / 2 + ((width - 0.5) / 2) * (slot + 0.2) + shelf * 0.02, y + 0.145, -0.02],
              scale: [0.11, 0.24, 0.2],
            }) as BoxInstance,
        ),
      ),
    [width, shelfYs],
  );

  const bookColors = useMemo(
    () => ['#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#f472b6', '#fb7185'],
    [],
  );

  return (
    <group rotation={[0, rotated ? Math.PI / 2 : 0, 0]}>
      <InstancedBoxes items={frame} material={mats.woodDark} castShadow />
      <InstancedBoxes items={books} material={mats.ink} colors={bookColors} />
    </group>
  );
}

function Printer({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(0.6, prop.w - 0.3);
  const d = Math.max(0.6, prop.h - 0.3);

  return (
    <group>
      <mesh position={[0, FLOOR + 0.15, 0]} material={mats.plasticLight} castShadow receiveShadow>
        <boxGeometry args={[w, 0.3, d]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.315, d / 2 - 0.06]} material={mats.porcelain}>
        <boxGeometry args={[w * 0.72, 0.025, 0.2]} />
      </mesh>
      <mesh position={[w / 2 - 0.14, FLOOR + 0.3, d / 2 + 0.012]} material={mats.ledGreen}>
        <sphereGeometry args={[0.022, 6, 5]} />
      </mesh>
    </group>
  );
}

function Tv({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(1, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const backZ = -d / 2 + 0.07;

  return (
    <group>
      <mesh position={[0, FLOOR + 0.03, backZ + 0.1]} material={mats.plastic} castShadow>
        <boxGeometry args={[w * 0.5, 0.06, d * 0.55]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.24, backZ + 0.04]} material={mats.metalDark} castShadow>
        <boxGeometry args={[0.1, 0.44, 0.1]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.82, backZ]} material={mats.plastic} castShadow receiveShadow>
        <boxGeometry args={[w * 0.92, 0.8, 0.08]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.82, backZ + 0.047]} material={mats.screenBlue}>
        <boxGeometry args={[w * 0.82, 0.66, 0.012]} />
      </mesh>
    </group>
  );
}

function MissionBoard({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(1.8, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const panelZ = -d / 2 + 0.12;
  const bottom = FLOOR + 0.55;
  const height = 1.05;

  const frame = useMemo<BoxInstance[]>(
    () => [
      { position: [0, bottom + height / 2, panelZ], scale: [w, height, 0.07] },
      { position: [-(w / 2 - 0.2), bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
      { position: [w / 2 - 0.2, bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
    ],
    [w, panelZ, bottom],
  );

  const lines = useMemo<BoxInstance[]>(() => {
    const inner = w - 0.5;
    return [0.72, 0.88, 0.54, 0.66].map(
      (ratio, index) =>
        ({
          position: [-inner / 2 + (inner * ratio) / 2, bottom + height - 0.32 - index * 0.13, panelZ + 0.042],
          scale: [inner * ratio, 0.035, 0.01],
        }) as BoxInstance,
    );
  }, [w, panelZ, bottom]);

  return (
    <group>
      <InstancedBoxes items={frame} material={mats.metalDark} castShadow />
      <mesh position={[0, bottom + height - 0.12, panelZ + 0.045]} material={mats.screenTeal}>
        <boxGeometry args={[w - 0.4, 0.08, 0.012]} />
      </mesh>
      <InstancedBoxes items={lines} material={mats.faint} />
    </group>
  );
}

function TaskTerminal({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(1, prop.w - 0.4);
  const d = Math.max(0.55, prop.h - 0.3);

  return (
    <group>
      <mesh position={[0, FLOOR + 0.25, 0]} material={mats.plastic} castShadow receiveShadow>
        <boxGeometry args={[w, 0.5, d]} />
      </mesh>
      <mesh
        position={[0, FLOOR + 0.74, -0.12]}
        rotation={[-0.35, 0, 0]}
        material={mats.screenCyan}
      >
        <boxGeometry args={[w * 0.72, 0.42, 0.05]} />
      </mesh>
      <mesh position={[0, FLOOR + 0.515, d / 2 - 0.18]} material={mats.plasticLight}>
        <boxGeometry args={[w * 0.55, 0.025, 0.16]} />
      </mesh>
    </group>
  );
}

function Whiteboard({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(1.8, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const panelZ = -d / 2 + 0.12;
  const bottom = FLOOR + 0.55;
  const height = 1;

  const frame = useMemo<BoxInstance[]>(
    () => [
      { position: [0, bottom + height / 2, panelZ], scale: [w, height, 0.06] },
      { position: [-(w / 2 - 0.2), bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
      { position: [w / 2 - 0.2, bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
    ],
    [w, panelZ, bottom],
  );

  const strokes = useMemo<BoxInstance[]>(() => {
    const inner = w - 0.5;
    return [0, 1, 2].map(
      (index) =>
        ({
          position: [
            -inner / 2 + inner * (0.2 + index * 0.22),
            bottom + height - 0.26 - index * 0.16,
            panelZ + 0.05,
          ],
          scale: [inner * (0.34 - index * 0.06), 0.035, 0.01],
        }) as BoxInstance,
    );
  }, [w, panelZ, bottom]);

  return (
    <group>
      <InstancedBoxes items={frame} material={mats.metalDark} castShadow />
      <mesh position={[0, bottom + height / 2, panelZ + 0.035]} material={mats.screenWarm}>
        <boxGeometry args={[w - 0.18, height - 0.14, 0.012]} />
      </mesh>
      <InstancedBoxes
        items={strokes}
        material={mats.ink}
        colors={['#a78bfa', '#f472b6', '#38bdf8']}
      />
    </group>
  );
}

function RepoRack({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(0.6, prop.w - 0.24);
  const d = Math.max(0.6, prop.h - 0.24);
  const frontZ = d / 2 + 0.02;

  const rails = useMemo<BoxInstance[]>(
    () => [
      { position: [-(w / 2 - 0.12), FLOOR + 0.7, frontZ], scale: [0.045, 1.28, 0.045] },
      { position: [w / 2 - 0.12, FLOOR + 0.7, frontZ], scale: [0.045, 1.28, 0.045] },
    ],
    [w, frontZ],
  );

  const leds = useMemo(() => {
    const green: BoxInstance[] = [];
    const amber: BoxInstance[] = [];
    for (let index = 0; index < 6; index += 1) {
      const item: BoxInstance = {
        position: [w / 2 - 0.16, FLOOR + 0.34 + index * 0.16, frontZ + 0.008],
        scale: [0.06, 0.03, 0.012],
      };
      (index % 2 === 0 ? green : amber).push(item);
    }
    return { green, amber };
  }, [w, frontZ]);

  return (
    <group>
      <mesh position={[0, FLOOR + 0.7, 0]} material={mats.plastic} castShadow receiveShadow>
        <boxGeometry args={[w, 1.4, d]} />
      </mesh>
      <InstancedBoxes items={rails} material={mats.metal} castShadow />
      <InstancedBoxes items={leds.green} material={mats.ledGreen} />
      <InstancedBoxes items={leds.amber} material={mats.ledAmber} />
    </group>
  );
}

function ActivityScreen({ prop, highlighted }: KindProps) {
  const mats = usePropPalette(undefined, highlighted);
  const w = Math.max(2, prop.w - 0.3);
  const d = Math.max(0.5, prop.h - 0.3);
  const panelZ = -d / 2 + 0.12;
  const bottom = 0.9;
  const height = 0.6;

  const frame = useMemo<BoxInstance[]>(
    () => [
      { position: [0, bottom + height / 2, panelZ], scale: [w, height, 0.07] },
      { position: [-(w / 2 - 0.25), bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
      { position: [w / 2 - 0.25, bottom / 2, panelZ], scale: [0.05, bottom, 0.05] },
    ],
    [w, panelZ, bottom],
  );

  const bars = useMemo<BoxInstance[]>(() => {
    const inner = w - 0.4;
    return [0, 1, 2, 3].map(
      (index) =>
        ({
          position: [
            -inner / 2 + inner * (0.16 + index * 0.24),
            bottom + height - 0.18 - (index % 2) * 0.12,
            panelZ + 0.045,
          ],
          scale: [inner * 0.16, 0.045, 0.01],
        }) as BoxInstance,
    );
  }, [w, panelZ, bottom]);

  return (
    <group>
      <InstancedBoxes items={frame} material={mats.metalDark} castShadow />
      <mesh position={[0, bottom + height / 2, panelZ + 0.035]} material={mats.screenBlue}>
        <boxGeometry args={[w - 0.16, height - 0.1, 0.012]} />
      </mesh>
      <InstancedBoxes items={bars} material={mats.screenBar} />
    </group>
  );
}

export function PropMesh({ prop, highlighted }: { prop: MapProp; highlighted?: boolean }) {
  const lit = highlighted ?? false;
  let body: ReactNode;
  switch (prop.kind) {
    case 'desk':
      body = <Desk prop={prop} highlighted={lit} />;
      break;
    case 'table':
      body = <MeetingTable prop={prop} highlighted={lit} />;
      break;
    case 'cafe-table':
      body = <CafeTable prop={prop} highlighted={lit} />;
      break;
    case 'counter':
      body = <Counter prop={prop} highlighted={lit} />;
      break;
    case 'sofa':
      body = <Sofa prop={prop} highlighted={lit} />;
      break;
    case 'chair':
      body = <Chair prop={prop} highlighted={lit} />;
      break;
    case 'stool':
      body = <Stool prop={prop} highlighted={lit} />;
      break;
    case 'plant':
      body = <Plant prop={prop} highlighted={lit} />;
      break;
    case 'fridge':
      body = <Fridge prop={prop} highlighted={lit} />;
      break;
    case 'bookshelf':
      body = <Bookshelf prop={prop} highlighted={lit} />;
      break;
    case 'printer':
      body = <Printer prop={prop} highlighted={lit} />;
      break;
    case 'tv':
      body = <Tv prop={prop} highlighted={lit} />;
      break;
    case 'mission-board':
      body = <MissionBoard prop={prop} highlighted={lit} />;
      break;
    case 'task-terminal':
      body = <TaskTerminal prop={prop} highlighted={lit} />;
      break;
    case 'whiteboard':
      body = <Whiteboard prop={prop} highlighted={lit} />;
      break;
    case 'repo-rack':
      body = <RepoRack prop={prop} highlighted={lit} />;
      break;
    case 'activity-screen':
      body = <ActivityScreen prop={prop} highlighted={lit} />;
      break;
    default:
      return null;
  }

  return (
    <group position={[prop.x + prop.w / 2, 0, prop.y + prop.h / 2]}>
      {body}
      {lit ? <HighlightOutline prop={prop} /> : null}
    </group>
  );
}
