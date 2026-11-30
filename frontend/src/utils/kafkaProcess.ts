import type { BrokerHostMetrics } from '../pages/brokers/types';

export function kafkaVersion(broker: { version?: string; hostMetrics?: BrokerHostMetrics }): string {
  return broker.hostMetrics?.installedVersion?.trim() || broker.version?.trim() || '';
}

export function kafkaUptime(broker: { hostMetrics?: BrokerHostMetrics }): number | undefined {
  const process = broker.hostMetrics?.process;
  if (process?.state !== 'active') return undefined;
  const seconds = process.uptime_seconds;
  return typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined;
}

export function formatKafkaUptime(seconds: number, language: string): string {
  const units = [
    ['day', Math.floor(seconds / 86400)],
    ['hour', Math.floor(seconds / 3600) % 24],
    ['minute', Math.floor(seconds / 60) % 60],
  ] as const;
  const parts = units.filter(([, value]) => value > 0).slice(0, 2);
  const visible = parts.length ? parts : [['second', seconds] as const];
  return visible.map(([unit, value]) => new Intl.NumberFormat(language, {
    style: 'unit', unit, unitDisplay: 'short',
  }).format(value)).join(' ');
}
