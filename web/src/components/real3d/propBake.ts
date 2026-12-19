import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MapProp } from '../../lib/realMap';
import { buildPropParts } from './propParts';
import type { PartSpec } from './propParts';

const WALL_H = 1.05;
const WALL_COLOR = '#31465e';
const WALL_TOP_COLOR = '#3d5470';
const DOOR_COLOR = '#2b3a4d';

function paint(geometry: THREE.BufferGeometry, color: string) {
  const tint = new THREE.Color(color);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = tint.r;
    colors[index * 3 + 1] = tint.g;
    colors[index * 3 + 2] = tint.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function partGeometry(part: PartSpec) {
  const [a, b, c, d] = part.args;
  let geometry: THREE.BufferGeometry;
  if (part.geo === 'box') {
    geometry = new THREE.BoxGeometry(a, b, c);
  } else if (part.geo === 'cyl') {
    geometry = new THREE.CylinderGeometry(a, b, c, d ?? 12);
  } else {
    geometry = new THREE.SphereGeometry(a, b ?? 8, c ?? 6);
  }
  const rotation = part.rot ? new THREE.Euler(part.rot[0], part.rot[1], part.rot[2]) : undefined;
  const scale = part.scale ?? [1, 1, 1];
  geometry.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(part.pos[0], part.pos[1], part.pos[2]),
      new THREE.Quaternion().setFromEuler(rotation ?? new THREE.Euler()),
      new THREE.Vector3(scale[0], scale[1], scale[2]),
    ),
  );
  paint(geometry, part.color);
  return geometry;
}

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (list.length === 0) return null;
  const merged = mergeGeometries(list, false);
  list.forEach((geometry) => geometry.dispose());
  return merged;
}

/** One merged mesh for all props: solid surfaces plus an unlit glow pass. */
export function bakeProps(props: MapProp[]) {
  const solid: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];

  for (const prop of props) {
    const build = buildPropParts(prop);
    if (!build) continue;
    const placement = new THREE.Matrix4().compose(
      new THREE.Vector3(prop.x + prop.w / 2, 0, prop.y + prop.h / 2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, build.rotY ?? 0, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    for (const part of build.parts) {
      const geometry = partGeometry(part);
      geometry.applyMatrix4(placement);
      (part.glow ? glow : solid).push(geometry);
    }
  }

  return { solid: merge(solid), glow: merge(glow) };
}

function tileKey(x: number, y: number) {
  return `${x},${y}`;
}

/** Wall cells minus windows/doors, plus door plates and window sills. */
export function bakeWalls(props: MapProp[], cols: number, rows: number) {
  const blocked = new Set<string>();
  for (const prop of props) {
    if (prop.kind !== 'window' && prop.kind !== 'door') continue;
    for (let x = prop.x; x < prop.x + prop.w; x += 1) {
      for (let y = prop.y; y < prop.y + prop.h; y += 1) blocked.add(tileKey(x, y));
    }
  }

  const parts: THREE.BufferGeometry[] = [];

  for (const prop of props) {
    if (prop.kind !== 'wall') continue;
    for (let x = prop.x; x < prop.x + prop.w; x += 1) {
      for (let y = prop.y; y < prop.y + prop.h; y += 1) {
        if (blocked.has(tileKey(x, y))) continue;
        // Camera looks straight down from +z, so only the front wall needs to
        // become a low cutaway curb; side walls stay intact.
        const cutaway = y === rows - 1;
        const height = cutaway ? 0.3 : WALL_H;
        const box = new THREE.BoxGeometry(0.98, height, 0.98);
        box.applyMatrix4(
          new THREE.Matrix4().makeTranslation(x + 0.5, height / 2, y + 0.5),
        );
        const normal = box.attributes.normal;
        const top = new THREE.Color(WALL_TOP_COLOR);
        const side = new THREE.Color(WALL_COLOR);
        const colors = new Float32Array(normal.count * 3);
        for (let index = 0; index < normal.count; index += 1) {
          const tint = normal.getY(index) > 0.5 ? top : side;
          colors[index * 3] = tint.r;
          colors[index * 3 + 1] = tint.g;
          colors[index * 3 + 2] = tint.b;
        }
        box.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        parts.push(box);
      }
    }
  }

  for (const prop of props) {
    if (prop.kind === 'door') {
      const plate = new THREE.BoxGeometry(prop.w - 0.08, 0.06, prop.h - 0.08);
      plate.applyMatrix4(
        new THREE.Matrix4().makeTranslation(prop.x + prop.w / 2, 0.03, prop.y + prop.h / 2),
      );
      paint(plate, DOOR_COLOR);
      parts.push(plate);
      const lintel = new THREE.BoxGeometry(prop.w, 0.24, prop.h);
      lintel.applyMatrix4(
        new THREE.Matrix4().makeTranslation(prop.x + prop.w / 2, WALL_H - 0.12, prop.y + prop.h / 2),
      );
      paint(lintel, WALL_COLOR);
      parts.push(lintel);
    }
    if (prop.kind === 'window') {
      const nearEdge = prop.x + prop.w >= cols || prop.y + prop.h >= rows;
      if (nearEdge) continue;
      const horizontal = prop.w >= prop.h;
      const sill = new THREE.BoxGeometry(
        horizontal ? prop.w - 0.04 : 0.24,
        0.28,
        horizontal ? 0.24 : prop.h - 0.04,
      );
      sill.applyMatrix4(
        new THREE.Matrix4().makeTranslation(prop.x + prop.w / 2, 0.16, prop.y + prop.h / 2),
      );
      paint(sill, DOOR_COLOR);
      parts.push(sill);
    }
  }

  return merge(parts);
}

/** Glass panes and translucent partitions, one merged geometry each. */
export function bakeOpenings(props: MapProp[], cols: number, rows: number) {
  const glass: THREE.BufferGeometry[] = [];
  const partitions: THREE.BufferGeometry[] = [];

  for (const prop of props) {
    if (prop.kind === 'window') {
      const horizontal = prop.w >= prop.h;
      const nearEdge = prop.x + prop.w >= cols || prop.y + prop.h >= rows;
      const paneH = nearEdge ? 0.4 : 0.72;
      const paneY = nearEdge ? 0.24 : 0.58;
      const width = horizontal ? prop.w - 0.1 : 0.18;
      const depth = horizontal ? 0.18 : prop.h - 0.1;
      const pane = new THREE.BoxGeometry(width, paneH, depth);
      pane.applyMatrix4(
        new THREE.Matrix4().makeTranslation(prop.x + prop.w / 2, paneY, prop.y + prop.h / 2),
      );
      glass.push(pane);
    }
    if (prop.kind === 'partition') {
      const horizontal = prop.w >= prop.h;
      const panel = new THREE.BoxGeometry(
        horizontal ? prop.w - 0.08 : 0.1,
        0.92,
        horizontal ? 0.1 : prop.h - 0.08,
      );
      panel.applyMatrix4(
        new THREE.Matrix4().makeTranslation(prop.x + prop.w / 2, 0.46, prop.y + prop.h / 2),
      );
      partitions.push(panel);
    }
  }

  return { glass: merge(glass), partitions: merge(partitions) };
}

/** Floor rugs as one vertex-colored mesh so each keeps its tint. */
export function bakeRugs(props: MapProp[]) {
  const parts: THREE.BufferGeometry[] = [];
  for (const prop of props) {
    if (prop.kind !== 'rug') continue;
    const plane = new THREE.PlaneGeometry(prop.w - 0.3, prop.h - 0.3);
    plane.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(prop.x + prop.w / 2, 0.06, prop.y + prop.h / 2),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
        new THREE.Vector3(1, 1, 1),
      ),
    );
    paint(plane, prop.tint ?? '#1e293b');
    parts.push(plane);
  }
  return merge(parts);
}
