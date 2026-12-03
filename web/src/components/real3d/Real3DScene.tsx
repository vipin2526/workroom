import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { MAP_COLS, MAP_ROWS } from '../../lib/realMap';
import type { LobbyMap, MapProp } from '../../lib/realMap';
import { Avatar3D } from './Avatar3D';
import type { Avatar3DData } from './Avatar3D';
import { PropMesh } from './propMeshes';

// Interior walls stay below avatar head height so characters never fully
// disappear behind a partition from the isometric camera.
const WALL_H = 1.05;
const CENTER_X = MAP_COLS / 2;
const CENTER_Z = MAP_ROWS / 2;
const ISO_DIR = new THREE.Vector3(1, 1.1, 1).normalize();

/** Fits the whole 36x24 floor in an isometric orthographic frame. */
function CameraRig({ zoom }: { zoom: number }) {
  const { camera, size } = useThree();

  useFrame(() => {
    camera.position.set(
      CENTER_X + ISO_DIR.x * 60,
      ISO_DIR.y * 60,
      CENTER_Z + ISO_DIR.z * 60,
    );
    camera.lookAt(CENTER_X, 0, CENTER_Z);
    const ortho = camera as THREE.OrthographicCamera;
    if (ortho.isOrthographicCamera) {
      const fit = Math.min(size.width / 46, size.height / 30);
      ortho.zoom = Math.max(8, fit * zoom);
      ortho.updateProjectionMatrix();
    }
  });

  return null;
}

function useSharedMaterials() {
  const mats = useMemo(
    () => ({
      wall: new THREE.MeshStandardMaterial({ color: '#31465e', roughness: 0.85, metalness: 0.06 }),
      wallTop: new THREE.MeshStandardMaterial({ color: '#33465c', roughness: 0.7, metalness: 0.1 }),
      glass: new THREE.MeshStandardMaterial({
        color: '#7dd3fc',
        transparent: true,
        opacity: 0.2,
        roughness: 0.08,
        metalness: 0.45,
        emissive: new THREE.Color('#0e7490'),
        emissiveIntensity: 0.4,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      partition: new THREE.MeshStandardMaterial({
        color: '#5eead4',
        transparent: true,
        opacity: 0.16,
        roughness: 0.1,
        metalness: 0.3,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      door: new THREE.MeshStandardMaterial({ color: '#2b3a4d', roughness: 0.8 }),
      rug: new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 1 }),
    }),
    [],
  );

  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  return mats;
}

function tileKey(x: number, y: number) {
  return `${x},${y}`;
}

/** Wall volume excluding tiles that hold windows or doors so openings are real. */
function useWallCells(props: MapProp[]) {
  return useMemo(() => {
    const blocked = new Set<string>();
    for (const prop of props) {
      if (prop.kind !== 'window' && prop.kind !== 'door') continue;
      for (let x = prop.x; x < prop.x + prop.w; x += 1) {
        for (let y = prop.y; y < prop.y + prop.h; y += 1) blocked.add(tileKey(x, y));
      }
    }
    const cells: { x: number; y: number }[] = [];
    for (const prop of props) {
      if (prop.kind !== 'wall') continue;
      for (let x = prop.x; x < prop.x + prop.w; x += 1) {
        for (let y = prop.y; y < prop.y + prop.h; y += 1) {
          if (!blocked.has(tileKey(x, y))) cells.push({ x, y });
        }
      }
    }
    return cells;
  }, [props]);
}

function ZoneFloors({ lobby }: { lobby: LobbyMap }) {
  const materials = useMemo(
    () =>
      new Map(
        lobby.zones.map((zone) => [
          zone.id,
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(zone.floorColor).multiplyScalar(1.9),
            emissive: new THREE.Color(zone.floorColor),
            emissiveIntensity: 0.35,
            roughness: zone.floorStyle === 'tile' ? 0.35 : zone.floorStyle === 'wood' ? 0.6 : 0.92,
            metalness: zone.floorStyle === 'tile' ? 0.18 : 0.02,
          }),
        ]),
      ),
    [lobby],
  );

  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials]);

  return (
    <group>
      {lobby.zones.map((zone) => {
        const w = zone.x2 - zone.x1 + 1;
        const h = zone.y2 - zone.y1 + 1;
        return (
          <mesh
            key={zone.id}
            position={[zone.x1 + w / 2, 0, zone.y1 + h / 2]}
            material={materials.get(zone.id)}
            receiveShadow
          >
            <boxGeometry args={[w - 0.04, 0.08, h - 0.04]} />
          </mesh>
        );
      })}
      <mesh position={[CENTER_X, -0.09, CENTER_Z]} receiveShadow>
        <boxGeometry args={[MAP_COLS, 0.1, MAP_ROWS]} />
        <meshStandardMaterial color="#0a1119" roughness={0.95} />
      </mesh>
    </group>
  );
}

function Walls({ lobby }: { lobby: LobbyMap }) {
  const mats = useSharedMaterials();
  const cells = useWallCells(lobby.props);

  return (
    <group>
      {cells.map(({ x, y }) => {
        // Camera looks from +x/+z, so the two near outer walls become a low
        // cutaway curb and the room stays readable like an architectural model.
        const cutaway = x === MAP_COLS - 1 || y === MAP_ROWS - 1;
        const height = cutaway ? 0.3 : WALL_H;
        return (
          <mesh
            key={tileKey(x, y)}
            position={[x + 0.5, height / 2, y + 0.5]}
            material={mats.wall}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[0.98, height, 0.98]} />
          </mesh>
        );
      })}
    </group>
  );
}

function Openings({ lobby }: { lobby: LobbyMap }) {
  const mats = useSharedMaterials();

  return (
    <group>
      {lobby.props.map((prop) => {
        if (prop.kind === 'window') {
          const horizontal = prop.w >= prop.h;
          const nearEdge = prop.x + prop.w >= MAP_COLS || prop.y + prop.h >= MAP_ROWS;
          const paneH = nearEdge ? 0.4 : 0.72;
          const paneY = nearEdge ? 0.24 : 0.58;
          const width = horizontal ? prop.w - 0.1 : 0.18;
          const depth = horizontal ? 0.18 : prop.h - 0.1;
          return (
            <group key={prop.id} position={[prop.x + prop.w / 2, 0, prop.y + prop.h / 2]}>
              <mesh position={[0, paneY, 0]} material={mats.glass}>
                <boxGeometry args={[width, paneH, depth]} />
              </mesh>
              {nearEdge ? null : (
                <mesh position={[0, 0.16, 0]} material={mats.door}>
                  <boxGeometry args={[horizontal ? prop.w - 0.04 : 0.24, 0.28, horizontal ? 0.24 : prop.h - 0.04]} />
                </mesh>
              )}
            </group>
          );
        }
        if (prop.kind === 'door') {
          return (
            <group key={prop.id} position={[prop.x + prop.w / 2, 0, prop.y + prop.h / 2]}>
              <mesh position={[0, 0.03, 0]} material={mats.door}>
                <boxGeometry args={[prop.w - 0.08, 0.06, prop.h - 0.08]} />
              </mesh>
              <mesh position={[0, WALL_H - 0.12, 0]} material={mats.wall}>
                <boxGeometry args={[prop.w, 0.24, prop.h]} />
              </mesh>
            </group>
          );
        }
        if (prop.kind === 'partition') {
          const horizontal = prop.w >= prop.h;
          return (
            <mesh
              key={prop.id}
              position={[prop.x + prop.w / 2, 0.46, prop.y + prop.h / 2]}
              material={mats.partition}
            >
              <boxGeometry
                args={[
                  horizontal ? prop.w - 0.08 : 0.1,
                  0.92,
                  horizontal ? 0.1 : prop.h - 0.08,
                ]}
              />
            </mesh>
          );
        }
        if (prop.kind === 'rug') {
          return (
            <mesh
              key={prop.id}
              position={[prop.x + prop.w / 2, 0.06, prop.y + prop.h / 2]}
              rotation={[-Math.PI / 2, 0, 0]}
              receiveShadow
            >
              <planeGeometry args={[prop.w - 0.3, prop.h - 0.3]} />
              <meshStandardMaterial color={prop.tint ?? '#1e293b'} roughness={1} />
            </mesh>
          );
        }
        return null;
      })}
    </group>
  );
}

function PropsLayer({
  lobby,
  highlightedPropId,
  onPropClick,
}: {
  lobby: LobbyMap;
  highlightedPropId?: string | null;
  onPropClick?: (prop: MapProp) => void;
}) {
  const { gl } = useThree();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  return (
    <group>
      {lobby.props.map((prop) => {
        const interactive = Boolean(prop.interactiveId);
        return (
          <group
            key={prop.id}
            onPointerDown={
              interactive
                ? (event: ThreeEvent<PointerEvent>) => {
                    event.stopPropagation();
                    onPropClick?.(prop);
                  }
                : undefined
            }
            onPointerOver={
              interactive
                ? (event: ThreeEvent<PointerEvent>) => {
                    // Claim the hover so the floor plane below keeps its own
                    // cursor and walk-ring state out of the way.
                    event.stopPropagation();
                    setHoveredId(prop.id);
                    gl.domElement.style.cursor = 'pointer';
                  }
                : undefined
            }
            onPointerOut={
              interactive
                ? () => {
                    setHoveredId((current) => (current === prop.id ? null : current));
                    gl.domElement.style.cursor = 'default';
                  }
                : undefined
            }
          >
            <PropMesh
              prop={prop}
              highlighted={prop.id === highlightedPropId || prop.id === hoveredId}
            />
          </group>
        );
      })}
    </group>
  );
}

function AvatarsLayer({
  avatars,
  avatarsRef,
  labelPortal,
  onAvatarClick,
}: {
  avatars: Avatar3DData[];
  avatarsRef?: { current: Avatar3DData[] | null };
  labelPortal?: { current: HTMLElement | null };
  onAvatarClick?: (type: 'user' | 'agent', id: string) => void;
}) {
  return (
    <group>
      {avatars.map((avatar) => (
        <group
          key={avatar.key}
          onPointerDown={(event: ThreeEvent<PointerEvent>) => {
            event.stopPropagation();
            onAvatarClick?.(avatar.type, avatar.id ?? avatar.key);
          }}
        >
          <Avatar3D avatar={avatar} liveRef={avatarsRef} labelPortal={labelPortal} />
        </group>
      ))}
    </group>
  );
}

function ClickPlane({ onWalkTo }: { onWalkTo?: (x: number, y: number) => void }) {
  const ring = useRef<THREE.Mesh>(null);
  const { gl } = useThree();

  return (
    <group>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[CENTER_X, 0.09, CENTER_Z]}
        onPointerDown={(event: ThreeEvent<PointerEvent>) => {
          if (!onWalkTo) return;
          event.stopPropagation();
          onWalkTo(event.point.x, event.point.z);
        }}
        onPointerMove={(event: ThreeEvent<PointerEvent>) => {
          // Restores the walk cursor after a prop releases hover; a hovered
          // prop swallows this handler via stopPropagation.
          gl.domElement.style.cursor = 'pointer';
          if (!ring.current) return;
          ring.current.position.set(event.point.x, 0.12, event.point.z);
          ring.current.visible = true;
        }}
        onPointerOver={() => {
          gl.domElement.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          gl.domElement.style.cursor = 'default';
          if (ring.current) ring.current.visible = false;
        }}
      >
        <planeGeometry args={[MAP_COLS, MAP_ROWS]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.3, 0.42, 24]} />
        <meshBasicMaterial
          color="#5eead4"
          transparent
          opacity={0.6}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,0.85)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.3)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function RoomLights({ lobby }: { lobby: LobbyMap }) {
  const glow = useMemo(makeGlowTexture, []);
  const warmPool = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#fbbf24',
        map: glow,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [glow],
  );
  const coolSpill = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#60a5fa',
        map: glow,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [glow],
  );

  useEffect(
    () => () => {
      warmPool.dispose();
      coolSpill.dispose();
      glow?.dispose();
    },
    [warmPool, coolSpill, glow],
  );

  const fixtures = lobby.props.filter((prop) => prop.kind === 'light');
  const windows = lobby.props.filter((prop) => prop.kind === 'window');

  return (
    <group>
      {fixtures.map((prop) => {
        const cx = prop.x + prop.w / 2;
        const cz = prop.y + prop.h / 2;
        return (
          <group key={`pool-${prop.id}`}>
            <mesh position={[cx, 0.105, cz]} rotation={[-Math.PI / 2, 0, 0]} material={warmPool}>
              <planeGeometry args={[4.4, 4.4]} />
            </mesh>
            <mesh position={[cx, 1.2, cz]}>
              <boxGeometry args={[prop.w * 0.7, 0.05, Math.max(0.12, prop.h * 0.25)]} />
              <meshBasicMaterial color="#fde68a" />
            </mesh>
          </group>
        );
      })}
      {windows.map((prop) => {
        const horizontal = prop.w >= prop.h;
        return (
          <mesh
            key={`spill-${prop.id}`}
            position={[
              prop.x + prop.w / 2 + (horizontal ? 0 : prop.w > 1 ? 1.1 : 0.9 * (prop.x > MAP_COLS / 2 ? -1 : 1)),
              0.104,
              prop.y + prop.h / 2 + (horizontal ? (prop.y === 0 ? 1.1 : -1.1) : 0),
            ]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={coolSpill}
          >
            <planeGeometry args={[horizontal ? prop.w * 0.9 : 1.8, horizontal ? 1.8 : prop.h * 0.9]} />
          </mesh>
        );
      })}
    </group>
  );
}

interface Real3DSceneProps {
  lobby: LobbyMap;
  zoom: number;
  avatars?: Avatar3DData[];
  avatarsRef?: { current: Avatar3DData[] | null };
  highlightedPropId?: string | null;
  onWalkTo?: (x: number, y: number) => void;
  onPropClick?: (prop: MapProp) => void;
  onAvatarClick?: (type: 'user' | 'agent', id: string) => void;
}

export function Real3DScene({
  lobby,
  zoom,
  avatars = [],
  avatarsRef,
  highlightedPropId,
  onWalkTo,
  onPropClick,
  onAvatarClick,
}: Real3DSceneProps) {
  // Stable Html portal target: drei/React 19 wipes label content when the
  // portal target changes after mount (pmndrs/drei#2867).
  const labelLayerRef = useRef<HTMLDivElement>(null);

  return (
    <>
    <Canvas
      className="rm-canvas rm-canvas-3d"
      orthographic
      flat
      shadows
      dpr={[1, 1.75]}
      camera={{ position: [60, 60, 60], zoom: 20, near: 0.1, far: 300 }}
      gl={{ antialias: true, alpha: false }}
      onCreated={(state) => {
        const w = window as unknown as { __rfScene?: THREE.Scene; __rfRenderer?: THREE.WebGLRenderer };
        w.__rfScene = state.scene;
        w.__rfRenderer = state.gl;
      }}
    >
      <color attach="background" args={['#070b10']} />
      <fog attach="fog" args={['#070b10', 55, 115]} />
      <CameraRig zoom={zoom} />
      <ambientLight intensity={0.95} />
      <hemisphereLight args={['#9cc7ff', '#0b1220', 0.7]} />
      <directionalLight
        position={[CENTER_X + 14, 26, CENTER_Z + 10]}
        intensity={1.6}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
        shadow-bias={-0.0004}
      />
      <ZoneFloors lobby={lobby} />
      <Walls lobby={lobby} />
      <Openings lobby={lobby} />
      <PropsLayer lobby={lobby} highlightedPropId={highlightedPropId} onPropClick={onPropClick} />
      <RoomLights lobby={lobby} />
      <ClickPlane onWalkTo={onWalkTo} />
      <AvatarsLayer
        avatars={avatars}
        avatarsRef={avatarsRef}
        labelPortal={labelLayerRef}
        onAvatarClick={onAvatarClick}
      />
    </Canvas>
    <div ref={labelLayerRef} className="rm-3d-labels" aria-hidden="true" />
    </>
  );
}
