import { memo, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';

export interface Avatar3DData {
  key: string;
  id?: string;
  type: 'user' | 'agent';
  name: string;
  x: number;
  y: number;
  dir: 'up' | 'down' | 'left' | 'right';
  sitting: boolean;
  status: string;
  isMe: boolean;
  speaking: boolean;
  emote: string | null;
}

const FLOOR_Y = 0.08;
// Slightly oversized versus furniture so people read clearly at fit zoom.
const AVATAR_SCALE = 1.18;
const TORSO_RADIUS = 0.19;
const TORSO_LENGTH = 0.42;
const TORSO_Y = 0.45;
const HEAD_RADIUS = 0.16;
const HEAD_Y = 0.93;
const LABEL_Y = 1.5;
const RING_RADIUS = 0.34;
const RING_TUBE = 0.03;
const SIT_SCALE_Y = 0.72;
// Sitting bodies slide half a step away from their facing direction so the
// capsule rests on the seat instead of hanging over the desk edge.
const SIT_BACK = 0.12;

const HUMAN_SHIRTS = ['#3d6b8f', '#2f6f63', '#4a5f82', '#3c6e7c', '#546a8c', '#3f6f52', '#4d6478', '#42687a'];
const AGENT_BODIES = ['#7c5cff', '#8b5cf6', '#6d5bd0'];

const TORSO_MESH: [number, number, number, number] = [TORSO_RADIUS, TORSO_LENGTH, 4, 8];
const HEAD_MESH: [number, number, number] = [HEAD_RADIUS, 12, 8];
const FACE_MESH: [number, number, number] = [0.13, 0.05, 0.04];
const RING_MESH: [number, number, number, number] = [RING_RADIUS, RING_TUBE, 8, 36];

const DIRS: Record<Avatar3DData['dir'], { x: number; z: number; yaw: number }> = {
  up: { x: 0, z: -1, yaw: 0 },
  down: { x: 0, z: 1, yaw: Math.PI },
  left: { x: -1, z: 0, yaw: Math.PI / 2 },
  right: { x: 1, z: 0, yaw: -Math.PI / 2 },
};

interface RingVisual {
  color: string;
  altColor: string;
  opacity: number;
  waking: boolean;
}

function hashValue(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) h = (h * 31 + input.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function statusDotColor(status: string): string {
  switch (status) {
    case 'working':
      return '#3ddc97';
    case 'reviewing':
      return '#a78bfa';
    case 'waking':
    case 'away':
      return '#fbbf24';
    case 'online':
    case 'idle':
      return '#5eead4';
    case 'unreachable':
      return '#f87171';
    default:
      return '#64748b';
  }
}

function ringVisual(avatar: Avatar3DData): RingVisual | null {
  if (avatar.status === 'unreachable' || avatar.status === 'offline') {
    return { color: '#f87171', altColor: '#f87171', opacity: 0.3, waking: false };
  }
  if (avatar.type === 'agent') {
    if (avatar.status === 'waking') {
      return { color: '#a78bfa', altColor: '#fbbf24', opacity: 0.55, waking: true };
    }
    if (avatar.status === 'working' || avatar.status === 'reviewing') {
      return { color: '#a78bfa', altColor: '#a78bfa', opacity: 0.8, waking: false };
    }
    return { color: '#a78bfa', altColor: '#a78bfa', opacity: 0.22, waking: false };
  }
  if (avatar.isMe) {
    return {
      color: '#5eead4',
      altColor: '#5eead4',
      opacity: avatar.status === 'away' ? 0.4 : 0.85,
      waking: false,
    };
  }
  if (avatar.status === 'away') {
    return { color: '#fbbf24', altColor: '#fbbf24', opacity: 0.28, waking: false };
  }
  if (avatar.speaking) {
    return { color: '#3ddc97', altColor: '#3ddc97', opacity: 0.4, waking: false };
  }
  return null;
}

interface AvatarLabelProps {
  name: string;
  isAgent: boolean;
  isMe: boolean;
  status: string;
  emote: string | null;
}

const AvatarLabel = memo(function AvatarLabel({ name, isAgent, isMe, status, emote }: AvatarLabelProps) {
  const dot = statusDotColor(status);
  return (
    <div
      aria-hidden="true"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        pointerEvents: 'none',
        userSelect: 'none',
        fontFamily: 'Inter, system-ui, sans-serif',
      }}
    >
      {emote ? (
        <div
          style={{
            fontSize: 15,
            lineHeight: 1,
            padding: '3px 6px',
            borderRadius: 9,
            background: 'rgba(11, 17, 24, 0.92)',
            border: '1px solid rgba(148, 163, 184, 0.35)',
          }}
        >
          {emote}
        </div>
      ) : null}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          maxWidth: 170,
          padding: '3px 8px',
          borderRadius: 999,
          background: isMe ? 'rgba(13, 30, 36, 0.92)' : 'rgba(11, 17, 24, 0.86)',
          border: `1px solid ${isMe ? 'rgba(94, 234, 212, 0.5)' : 'rgba(148, 163, 184, 0.22)'}`,
          color: '#e5eef8',
          fontSize: 10.5,
          fontWeight: 600,
          whiteSpace: 'nowrap',
        }}
      >
        <span
          style={{
            flex: '0 0 auto',
            width: 10,
            height: 10,
            borderRadius: '50%',
            background: dot,
            boxShadow: `0 0 6px ${dot}`,
          }}
        />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 120 }}>{name}</span>
        {isAgent ? (
          <span
            style={{
              flex: '0 0 auto',
              fontSize: 8,
              lineHeight: '12px',
              letterSpacing: '0.06em',
              padding: '0 3px',
              borderRadius: 4,
              color: '#c4b5fd',
              background: 'rgba(167, 139, 250, 0.16)',
              border: '1px solid rgba(167, 139, 250, 0.35)',
            }}
          >
            AI
          </span>
        ) : null}
      </div>
    </div>
  );
});

export function Avatar3D({
  avatar,
  liveRef,
  labelPortal,
}: {
  avatar: Avatar3DData;
  liveRef?: { current: Avatar3DData[] | null };
  labelPortal?: { current: HTMLElement | null };
}) {
  const rootRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Group>(null);
  const dir = DIRS[avatar.dir];
  const ring = useMemo(
    () => ringVisual(avatar),
    [avatar.type, avatar.status, avatar.isMe, avatar.speaking],
  );

  const bodyColor = useMemo(() => {
    const hash = hashValue(avatar.key);
    return avatar.type === 'agent' ? AGENT_BODIES[hash % AGENT_BODIES.length] : HUMAN_SHIRTS[hash % HUMAN_SHIRTS.length];
  }, [avatar.key, avatar.type]);

  const materials = useMemo(() => {
    const isAgent = avatar.type === 'agent';
    const body = new THREE.MeshStandardMaterial({
      color: bodyColor,
      roughness: isAgent ? 0.4 : 0.62,
      metalness: isAgent ? 0.28 : 0.04,
      emissive: new THREE.Color(isAgent ? '#4c1d95' : avatar.isMe ? '#134e4a' : '#000000'),
      emissiveIntensity: isAgent ? 0.4 : avatar.isMe ? 0.55 : 0,
    });
    const head = new THREE.MeshStandardMaterial({
      color: isAgent ? '#2a2141' : '#c9d4e0',
      roughness: isAgent ? 0.35 : 0.55,
      metalness: isAgent ? 0.22 : 0.02,
      emissive: new THREE.Color(isAgent ? '#3b0764' : '#000000'),
      emissiveIntensity: isAgent ? 0.3 : 0,
    });
    const face = new THREE.MeshBasicMaterial({ color: isAgent ? '#5eead4' : '#1e293b' });
    const groundRing = ring
      ? new THREE.MeshBasicMaterial({
          color: ring.color,
          transparent: true,
          opacity: ring.opacity,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      : null;
    return { body, head, face, groundRing };
  }, [avatar.type, avatar.isMe, bodyColor, ring]);

  const ringColors = useMemo(
    () => (ring ? { a: new THREE.Color(ring.color), b: new THREE.Color(ring.altColor) } : null),
    [ring],
  );

  const phase = useMemo(() => (hashValue(avatar.key) % 628) / 100, [avatar.key]);

  useEffect(
    () => () => {
      Object.values(materials).forEach((m) => m?.dispose());
    },
    [materials],
  );

  const groundRing = materials.groundRing;
  const speakPulse = avatar.speaking;

  useFrame((state) => {
    if (liveRef?.current && rootRef.current) {
      const live = liveRef.current.find((entry) => entry.key === avatar.key);
      if (live) {
        rootRef.current.position.set(live.x + 0.5, FLOOR_Y, live.y + 0.5);
        if (headRef.current) headRef.current.rotation.y = DIRS[live.dir].yaw;
      }
    }
    const group = ringRef.current;
    if (!group) return;
    const t = state.clock.elapsedTime + phase;
    group.scale.setScalar(speakPulse ? 1 + 0.12 * (0.5 + 0.5 * Math.sin(t * 4.6)) : 1);
    if (ring && ring.waking && ringColors && groundRing) {
      const k = 0.5 + 0.5 * Math.sin(t * 2.2);
      groundRing.opacity = 0.28 + 0.5 * k;
      groundRing.color.lerpColors(ringColors.a, ringColors.b, k);
    }
  });

  return (
    <group ref={rootRef} position={[avatar.x + 0.5, FLOOR_Y, avatar.y + 0.5]} scale={AVATAR_SCALE}>
      <group
        position={avatar.sitting ? [-dir.x * SIT_BACK, 0, -dir.z * SIT_BACK] : [0, 0, 0]}
        scale={[1, avatar.sitting ? SIT_SCALE_Y : 1, 1]}
      >
        <mesh position={[0, TORSO_Y, 0]} material={materials.body} castShadow>
          <capsuleGeometry args={TORSO_MESH} />
        </mesh>
        <group ref={headRef} rotation={[0, dir.yaw, 0]}>
          <mesh position={[0, HEAD_Y, 0]} material={materials.head} castShadow>
            <sphereGeometry args={HEAD_MESH} />
          </mesh>
          <mesh position={[0, HEAD_Y, -(HEAD_RADIUS - 0.015)]} material={materials.face}>
            <boxGeometry args={FACE_MESH} />
          </mesh>
        </group>
      </group>

      {ring && groundRing ? (
        <group ref={ringRef}>
          <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} material={groundRing}>
            <torusGeometry args={RING_MESH} />
          </mesh>
        </group>
      ) : null}

      <Html
        position={[0, LABEL_Y, 0]}
        center
        pointerEvents="none"
        portal={labelPortal as unknown as RefObject<HTMLElement>}
        zIndexRange={[8, 0]}
        style={{ pointerEvents: 'none' }}
      >
        <AvatarLabel
          name={avatar.name}
          isAgent={avatar.type === 'agent'}
          isMe={avatar.isMe}
          status={avatar.status}
          emote={avatar.emote}
        />
      </Html>
    </group>
  );
}
