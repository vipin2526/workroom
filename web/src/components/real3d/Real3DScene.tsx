import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { MAP_COLS, MAP_ROWS } from '../../lib/realMap';
import type { LobbyMap, MapProp } from '../../lib/realMap';
import { Avatar3D } from './Avatar3D';
import type { Avatar3DData } from './Avatar3D';
import { PropsLayer } from './PropsLayer';
import { bakeOpenings, bakeRugs, bakeWalls } from './propBake';

const CENTER_X = MAP_COLS / 2;
const CENTER_Z = MAP_ROWS / 2;
// Straight-on 3/4 view: no yaw, so the floor plan stays square to the screen
// and matches the actual room layout instead of reading as a diamond.
const VIEW_DIR = new THREE.Vector3(0, 0.9, 1).normalize();

/** Fits the whole 36x24 floor in a square-to-screen orthographic frame. */
function CameraRig({ zoom }: { zoom: number }) {
  const { camera, size } = useThree();

  useLayoutEffect(() => {
    const ortho = camera as THREE.OrthographicCamera;
    camera.position.set(
      CENTER_X + VIEW_DIR.x * 60,
      VIEW_DIR.y * 60,
      CENTER_Z + VIEW_DIR.z * 60,
    );
    camera.lookAt(CENTER_X, 0, CENTER_Z);
    if (ortho.isOrthographicCamera) {
      const fit = Math.min(size.width / 37, size.height / 18);
      ortho.zoom = Math.max(8, fit * zoom);
      ortho.updateProjectionMatrix();
    }
  }, [camera, size.width, size.height, zoom]);

  return null;
}

/** Single key light with a shadow map; the whole room is a few meshes, so one pass is cheap. */
function KeyLight() {
  const ref = useRef<THREE.DirectionalLight>(null);

  useLayoutEffect(() => {
    const light = ref.current;
    if (!light) return;
    light.target.position.set(CENTER_X, 0, CENTER_Z);
    light.target.updateMatrixWorld();
  }, []);

  return (
    <directionalLight
      ref={ref}
      position={[CENTER_X - 10, 28, CENTER_Z + 16]}
      intensity={1.5}
      castShadow
      shadow-mapSize-width={1024}
      shadow-mapSize-height={1024}
      shadow-camera-left={-24}
      shadow-camera-right={24}
      shadow-camera-top={24}
      shadow-camera-bottom={-24}
      shadow-bias={-0.0005}
    />
  );
}

function useSceneMaterials() {
  const materials = useMemo(
    () => ({
      wall: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.8,
        metalness: 0.05,
      }),
      rug: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }),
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
    }),
    [],
  );

  useEffect(() => () => Object.values(materials).forEach((material) => material.dispose()), [materials]);
  return materials;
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

  useEffect(() => () => materials.forEach((material) => material.dispose()), [materials]);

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

/** Walls, rugs, glass and partitions baked into four merged meshes. */
function StaticWorld({ lobby }: { lobby: LobbyMap }) {
  const materials = useSceneMaterials();
  const walls = useMemo(() => bakeWalls(lobby.props, MAP_COLS, MAP_ROWS), [lobby]);
  const openings = useMemo(() => bakeOpenings(lobby.props, MAP_COLS, MAP_ROWS), [lobby]);
  const rugs = useMemo(() => bakeRugs(lobby.props), [lobby]);

  useEffect(
    () => () => {
      walls?.dispose();
      openings.glass?.dispose();
      openings.partitions?.dispose();
      rugs?.dispose();
    },
    [walls, openings, rugs],
  );

  return (
    <group>
      {walls ? <mesh geometry={walls} material={materials.wall} castShadow receiveShadow /> : null}
      {rugs ? <mesh geometry={rugs} material={materials.rug} receiveShadow /> : null}
      {openings.glass ? <mesh geometry={openings.glass} material={materials.glass} /> : null}
      {openings.partitions ? (
        <mesh geometry={openings.partitions} material={materials.partition} />
      ) : null}
    </group>
  );
}

function propAt(lobby: LobbyMap, worldX: number, worldZ: number): MapProp | null {
  const tx = Math.min(MAP_COLS - 1, Math.max(0, Math.floor(worldX)));
  const tz = Math.min(MAP_ROWS - 1, Math.max(0, Math.floor(worldZ)));
  for (const prop of lobby.props) {
    if (!prop.interactiveId) continue;
    if (tx >= prop.x && tx < prop.x + prop.w && tz >= prop.y && tz < prop.y + prop.h) return prop;
  }
  return null;
}

function ClickPlane({
  lobby,
  onWalkTo,
  onPropClick,
  onPropHover,
}: {
  lobby: LobbyMap;
  onWalkTo?: (x: number, y: number) => void;
  onPropClick?: (prop: MapProp) => void;
  onPropHover?: (propId: string | null) => void;
}) {
  const ring = useRef<THREE.Mesh>(null);
  const { gl } = useThree();

  return (
    <group>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[CENTER_X, 0.09, CENTER_Z]}
        onPointerDown={(event: ThreeEvent<PointerEvent>) => {
          event.stopPropagation();
          const hit = propAt(lobby, event.point.x, event.point.z);
          if (hit) {
            onPropClick?.(hit);
            return;
          }
          onWalkTo?.(event.point.x, event.point.z);
        }}
        onPointerMove={(event: ThreeEvent<PointerEvent>) => {
          gl.domElement.style.cursor = 'pointer';
          onPropHover?.(propAt(lobby, event.point.x, event.point.z)?.id ?? null);
          if (!ring.current) return;
          ring.current.position.set(event.point.x, 0.12, event.point.z);
          ring.current.visible = true;
        }}
        onPointerOut={() => {
          gl.domElement.style.cursor = 'default';
          onPropHover?.(null);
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

interface PoolSpec {
  position: [number, number, number];
  size: [number, number];
}

function InstancedPlanes({ items, material }: { items: PoolSpec[]; material: THREE.Material }) {
  const geometry = useMemo(() => {
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    return plane;
  }, []);
  const ref = useRef<THREE.InstancedMesh>(null);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    items.forEach((item, index) => {
      matrix.makeScale(item.size[0], 1, item.size[1]);
      matrix.setPosition(item.position[0], item.position[1], item.position[2]);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);

  if (items.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[geometry, material, items.length]} frustumCulled={false} />
  );
}

interface FixtureSpec {
  position: [number, number, number];
  scale: [number, number, number];
}

function InstancedFixtures({ items, material }: { items: FixtureSpec[]; material: THREE.Material }) {
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const ref = useRef<THREE.InstancedMesh>(null);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    items.forEach((item, index) => {
      matrix.makeScale(item.scale[0], item.scale[1], item.scale[2]);
      matrix.setPosition(item.position[0], item.position[1], item.position[2]);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);

  if (items.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[geometry, material, items.length]} frustumCulled={false} />
  );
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
  const fixtureMaterial = useMemo(() => new THREE.MeshBasicMaterial({ color: '#fde68a' }), []);

  useEffect(
    () => () => {
      warmPool.dispose();
      coolSpill.dispose();
      fixtureMaterial.dispose();
      glow?.dispose();
    },
    [warmPool, coolSpill, fixtureMaterial, glow],
  );

  const fixtures = lobby.props.filter((prop) => prop.kind === 'light');
  const windows = lobby.props.filter((prop) => prop.kind === 'window');

  const pools = useMemo<PoolSpec[]>(
    () =>
      fixtures.map((prop) => ({
        position: [prop.x + prop.w / 2, 0.105, prop.y + prop.h / 2],
        size: [4.4, 4.4],
      })),
    [fixtures],
  );

  const spills = useMemo<PoolSpec[]>(
    () =>
      windows.map((prop) => {
        const horizontal = prop.w >= prop.h;
        return {
          position: [
            prop.x + prop.w / 2 + (horizontal ? 0 : prop.w > 1 ? 1.1 : 0.9 * (prop.x > MAP_COLS / 2 ? -1 : 1)),
            0.104,
            prop.y + prop.h / 2 + (horizontal ? (prop.y === 0 ? 1.1 : -1.1) : 0),
          ],
          size: [horizontal ? prop.w * 0.9 : 1.8, horizontal ? 1.8 : prop.h * 0.9],
        };
      }),
    [windows],
  );

  const fixtureBoxes = useMemo(
    () =>
      fixtures.map((prop) => ({
        position: [prop.x + prop.w / 2, 1.2, prop.y + prop.h / 2] as [number, number, number],
        scale: [prop.w * 0.7, 0.05, Math.max(0.12, prop.h * 0.25)] as [number, number, number],
      })),
    [fixtures],
  );

  return (
    <group>
      <InstancedPlanes items={pools} material={warmPool} />
      <InstancedPlanes items={spills} material={coolSpill} />
      <InstancedFixtures items={fixtureBoxes} material={fixtureMaterial} />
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
  const [hoveredPropId, setHoveredPropId] = useState<string | null>(null);

  return (
    <>
      <Canvas
        className="rm-canvas rm-canvas-3d"
        orthographic
        flat
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [60, 60, 60], zoom: 20, near: 0.1, far: 300 }}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        onCreated={(state) => {
          const w = window as unknown as { __rfScene?: THREE.Scene; __rfRenderer?: THREE.WebGLRenderer };
          w.__rfScene = state.scene;
          w.__rfRenderer = state.gl;
        }}
      >
        <color attach="background" args={['#070b10']} />
        <fog attach="fog" args={['#070b10', 55, 115]} />
        <CameraRig zoom={zoom} />
        <ambientLight intensity={1.05} />
        <hemisphereLight args={['#9cc7ff', '#0b1220', 0.75]} />
        <KeyLight />
        <ZoneFloors lobby={lobby} />
        <StaticWorld lobby={lobby} />
        <PropsLayer lobby={lobby} highlightedPropId={hoveredPropId ?? highlightedPropId} />
        <RoomLights lobby={lobby} />
        <ClickPlane
          lobby={lobby}
          onWalkTo={onWalkTo}
          onPropClick={onPropClick}
          onPropHover={setHoveredPropId}
        />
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
