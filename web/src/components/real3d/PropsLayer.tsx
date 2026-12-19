import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { LobbyMap, MapProp } from '../../lib/realMap';
import { bakeProps } from './propBake';

interface BoxInstance {
  position: [number, number, number];
  scale: [number, number, number];
}

function InstancedBoxes({ items, material }: { items: BoxInstance[]; material: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null);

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

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} material={material} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
    </instancedMesh>
  );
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

  return (
    <group position={[prop.x + prop.w / 2, 0, prop.y + prop.h / 2]}>
      <InstancedBoxes items={bars} material={material} />
    </group>
  );
}

/**
 * Every prop is baked into one merged, vertex-colored mesh (plus one unlit
 * glow mesh for screens/LEDs), so a whole lobby costs a few draw calls
 * instead of one per material.
 */
export function PropsLayer({
  lobby,
  highlightedPropId,
}: {
  lobby: LobbyMap;
  highlightedPropId?: string | null;
}) {
  const { solid, glow } = useMemo(() => bakeProps(lobby.props), [lobby]);

  const materials = useMemo(
    () => ({
      solid: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.74,
        metalness: 0.06,
        flatShading: true,
      }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    }),
    [],
  );

  useEffect(
    () => () => {
      solid?.dispose();
      glow?.dispose();
    },
    [solid, glow],
  );
  useEffect(
    () => () => {
      materials.solid.dispose();
      materials.glow.dispose();
    },
    [materials],
  );

  const highlighted = highlightedPropId
    ? lobby.props.find((prop) => prop.id === highlightedPropId) ?? null
    : null;

  return (
    <group>
      {solid ? <mesh geometry={solid} material={materials.solid} castShadow receiveShadow /> : null}
      {glow ? <mesh geometry={glow} material={materials.glow} /> : null}
      {highlighted ? <HighlightOutline prop={highlighted} /> : null}
    </group>
  );
}
