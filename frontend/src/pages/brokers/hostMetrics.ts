import type { BrokerHostMetrics } from './types';

type HostBroker = { id: number; hostMetrics?: BrokerHostMetrics };
type DiskBroker = HostBroker & { diskUsage?: number; diskTotal?: number };

export function formatDiskGB(value: number, number: Intl.NumberFormat) {
  return number.format(value * 2 ** 30 / 1e9);
}

export function formatDiskVolume(disk: { used: number; total: number }, number: Intl.NumberFormat) {
  return `${formatDiskGB(disk.used, number)} / ${formatDiskGB(disk.total, number)} GB`;
}

export function brokerDisk(broker: DiskBroker) {
  const storage = summarizeHostMetrics([broker]).storage;
  if (storage.percent !== null) return { ...storage, source: 'filesystemUsage' as const };
  const { diskUsage: used, diskTotal: total } = broker;
  if (used == null || total == null || !Number.isFinite(used) || !Number.isFinite(total) ||
      used < 0 || total <= 0 || used > total) return null;
  return { used, total, percent: used / total * 100, available: null, source: 'peakDisk' as const };
}

export function summarizeHostMetrics(brokers: readonly HostBroker[]) {
  const hosts = new Map<string, BrokerHostMetrics>();
  const disks = new Map<string, NonNullable<BrokerHostMetrics['filesystems']>[string]>();
  const coverage = { cpu: 0, memory: 0, network: 0, disk: 0 };
  for (const { hostMetrics: metrics } of brokers) {
    if (!metrics?.hostId) continue;
    if (metrics.cpu != null && metrics.logicalCpus) coverage.cpu++;
    if (metrics.ramUsed != null && metrics.ramTotal) coverage.memory++;
    if (metrics.rxBytesPerSecond != null && metrics.txBytesPerSecond != null) coverage.network++;
    if (Object.keys(metrics.filesystems ?? {}).length) coverage.disk++;
    const previous = hosts.get(metrics.hostId) ?? {};
    hosts.set(metrics.hostId, { ...previous, ...metrics });
    for (const [id, disk] of Object.entries(metrics.filesystems ?? {})) {
      disks.set(metrics.hostId + ':' + id, disk);
    }
  }
  let cpu = 0, cores = 0, ramUsed = 0, ramTotal = 0, rx = 0, tx = 0, used = 0, total = 0, available = 0;
  for (const metrics of hosts.values()) {
    if (metrics.cpu != null && metrics.logicalCpus) {
      cpu += metrics.cpu * metrics.logicalCpus;
      cores += metrics.logicalCpus;
    }
    if (metrics.ramUsed != null && metrics.ramTotal) {
      ramUsed += metrics.ramUsed;
      ramTotal += metrics.ramTotal;
    }
    if (metrics.rxBytesPerSecond != null && metrics.txBytesPerSecond != null) {
      rx += metrics.rxBytesPerSecond;
      tx += metrics.txBytesPerSecond;
    }
  }
  for (const disk of disks.values()) {
    used += disk.used_bytes / (1 << 30);
    total += disk.total_bytes / (1 << 30);
    available += disk.available_bytes / (1 << 30);
  }
  return {
    cpu: cores ? cpu / cores : null,
    memory: ramTotal ? 100 * ramUsed / ramTotal : null,
    network: coverage.network ? (rx + tx) / (1 << 20) : null,
    networkIn: coverage.network ? rx / (1 << 20) : null,
    networkOut: coverage.network ? tx / (1 << 20) : null,
    storage: { used, total, available, percent: total ? 100 * used / total : null, covered: coverage.disk },
    coverage,
  };
}
