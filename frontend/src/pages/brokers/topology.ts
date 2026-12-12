import type { PartitionAssignment } from './types';

// Несколько партиций между теми же узлами образуют одну связь на схеме.
export function replicationPairs(assignments: PartitionAssignment[], ids: Set<number>) {
  const pairs = new Map<string, [number, number]>();
  for (const { leader, replicas } of assignments) {
    if (leader === null || !ids.has(leader) || !replicas?.includes(leader)) continue;
    for (const follower of replicas) {
      if (leader === follower || !ids.has(follower)) continue;
      const pair: [number, number] = [Math.min(leader, follower), Math.max(leader, follower)];
      pairs.set(pair.join(':'), pair);
    }
  }
  return [...pairs.values()];
}

const radiusX = 285;
const radiusY = 145;

type Position = { x: number; y: number };
export const brokerPlatformScale = 1.15;
export const activePlatformScale = brokerPlatformScale * 1.30;
export const rimY = 20;

// Для горизонтального луча выбираем боковую вершину, для диагонали — середину обращённого к соседу ребра.
export function platformPort(node: Position, target: Position, scale: number) {
  const dx = target.x - node.x;
  const dy = target.y - node.y;
  const horizontal = Math.abs(dy) < 0.01;
  return {
    x: node.x + (Math.abs(dx) < .01 ? 0 : Math.sign(dx)) * (horizontal ? 53 : 27) * scale,
    y: node.y + rimY + Math.sign(horizontal ? 0 : dy) * (Math.abs(dx) < 0.01 ? 23 : 12.6) * scale,
  };
}

export function radialBrokerLayout(ids: readonly number[]) {
  const ringCount = Math.max(1, Math.ceil((Math.sqrt(1 + 4 * ids.length / 3) - 1) / 2));
  const width = ringCount * radiusX * 2 + (ids.length <= 6 ? 324 : 190);
  const height = ringCount * radiusY * 2 + 160;
  const center = { x: width / 2, y: height / 2 };
  const points = new Map<number, typeof center>();
  const rings = new Map<number, { ring: number; slot: number; count: number }>();
  let offset = 0;
  for (let ring = 1; ring <= ringCount && offset < ids.length; ring++) {
    const count = Math.min(6 * ring, ids.length - offset);
    for (let slot = 0; slot < count; slot++) {
      const angularSlot = count === 6 && ring === 1 ? [4, 5, 3, 0, 2, 1][slot] : slot;
      const angle = 2 * Math.PI * angularSlot / count;
      const id = ids[offset++];
      points.set(id, { x: center.x + Math.cos(angle) * radiusX * ring, y: center.y + Math.sin(angle) * radiusY * ring });
      rings.set(id, { ring, slot: angularSlot, count });
    }
  }
  return { width, height, center, points, rings };
}

export function topologyLink(a: number, b: number, layout: ReturnType<typeof radialBrokerLayout>, root?: number) {
  const from = layout.points.get(a)!;
  const to = layout.points.get(b)!;
  const active = a === root || b === root;
  const start = platformPort(from, to, a === root ? activePlatformScale : brokerPlatformScale);
  const end = platformPort(to, from, b === root ? activePlatformScale : brokerPlatformScale);
  const first = layout.rings.get(a);
  const second = layout.rings.get(b);
  let segment = 'L';
  let perimeter = false;
  if (first && second && first.ring === second.ring) {
    const distance = (second.slot - first.slot + first.count) % first.count;
    perimeter = first.count >= 3 && (distance === 1 || distance === first.count - 1);
    if (perimeter) {
      const sweep = distance === 1 ? 1 : 0;
      segment = 'A' + radiusX * first.ring + ' ' + radiusY * first.ring + ' 0 0 ' + sweep;
    }
  }
  const path = 'M' + start.x + ' ' + start.y + ' ' + segment + ' ' + end.x + ' ' + end.y;
  return { start, end, active, perimeter, path };
}

export function replicationSources(assignments: PartitionAssignment[]) {
  const sources = new Map<number, number | null>();
  for (const { leader, replicas } of assignments) {
    if (!replicas) return new Map<number, number | null>();
    for (const follower of replicas) {
      if (leader === follower) continue;
      sources.set(follower, !sources.has(follower) || sources.get(follower) === leader ? leader : null);
    }
  }
  return sources;
}
