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
