import type { Broker, PartitionAssignment, TopicDistribution } from './types';

export function diskCapacity(brokers: Broker[]) {
  let used = 0, total = 0, covered = 0;
  for (const broker of brokers) {
    if (!Number.isFinite(broker.diskTotal) || !Number.isFinite(broker.diskUsage) ||
        broker.diskTotal <= 0 || broker.diskUsage < 0 || broker.diskUsage > broker.diskTotal) continue;
    used += broker.diskUsage;
    total += broker.diskTotal;
    covered++;
  }
  return { used, total, covered, percent: total > 0 ? 100 * used / total : null };
}

export function partitionDistribution(assignments: PartitionAssignment[]) {
  const topics = new Map<string, { stats: TopicDistribution; leaders: Map<number, number>; factors: Set<number>; hosts: Set<number> }>();
  const urpByBroker = new Map<number, number>();
  for (const row of assignments) {
    const replicas = row.replicas ?? [];
    const isr = new Set(row.isr ?? []);
    let topic = topics.get(row.topic);
    if (!topic) {
      topic = {
        stats: { name: row.topic, partitions: 0, factors: [], leaders: [], inSync: 0, replicas: 0, underReplicated: 0, withoutLeader: 0, leaderSpread: 0 },
        leaders: new Map(), factors: new Set(), hosts: new Set(),
      };
      topics.set(row.topic, topic);
    }
    const { stats, leaders, factors, hosts } = topic;
    stats.partitions++;
    stats.replicas += replicas.length;
    stats.inSync += replicas.filter(id => isr.has(id)).length;
    factors.add(replicas.length);
    for (const id of replicas) hosts.add(id);
    if (row.leader === null) stats.withoutLeader++;
    else leaders.set(row.leader, (leaders.get(row.leader) ?? 0) + 1);
    if (replicas.some(id => !isr.has(id))) {
      stats.underReplicated++;
      for (const id of replicas) urpByBroker.set(id, (urpByBroker.get(id) ?? 0) + 1);
    }
  }
  const byTopic = Array.from(topics.values(), ({ stats, leaders, factors, hosts }) => {
    const counts = [...hosts].map(id => leaders.get(id) ?? 0);
    return {
      ...stats, leaders: [...leaders].sort(([a], [b]) => a - b), factors: [...factors].sort((a, b) => a - b),
      leaderSpread: counts.length ? Math.max(...counts) - Math.min(...counts) : 0,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { topics: byTopic, urpByBroker };
}
