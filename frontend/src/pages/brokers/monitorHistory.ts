import { useEffect, useState } from 'react';
import { ownerFetch } from '../../security/ownerSession';
import type { BrokerProfile } from './services';
import type { BrokerHostMetrics } from './types';
import { summarizeHostMetrics } from './hostMetrics';
import type { TimeRange } from '../../components/page-header/types';

type MonitorSample = BrokerHostMetrics & { batch: string };
export type MonitorHistory = Record<string, MonitorSample[]>;
const emptyHistory: MonitorHistory = {};

export function useMonitorHistory({ id, revision }: BrokerProfile) {
  const [snapshot, setSnapshot] = useState<{ id: string; revision: number | undefined; history: MonitorHistory; configured: boolean }>();
  useEffect(() => {
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const response = await ownerFetch('/api/monitoring/ssh', {
          signal: request.signal,
          headers: { 'X-Kafka-Profile-ID': id, 'X-Kafka-Profile-Revision': String(revision) },
        });
        if (response.ok) {
          const data = await response.json();
          if (!request.signal.aborted && data.revision === revision) setSnapshot({ id, revision, history: data.history, configured: Array.isArray(data.targets) && data.targets.length > 0 });
        }
      } catch {
        // Используем последний снимок этой ревизии при кратком сбое API.
      } finally {
        if (!request.signal.aborted) timer = setTimeout(read, 20000);
      }
    }
    void read();
    return () => { request.abort(); clearTimeout(timer); };
  }, [id, revision]);
  return snapshot?.id === id && snapshot?.revision === revision ? snapshot : { history: emptyHistory, configured: undefined };
}

export function monitorTimeline(history: MonitorHistory, ids: readonly number[], range: TimeRange, now = Date.now()) {
  const from = range.type === 'absolute' ? Date.parse(range.from)
    : now - parseInt(range.id, 10) * (range.id.endsWith('h') ? 3600000 : 60000);
  const to = range.type === 'absolute' ? Date.parse(range.to) : now;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return [];
  const batches = new Map<string, { id: number; hostMetrics: MonitorSample }[]>();
  for (const id of ids) {
    for (const sample of history[id] ?? []) {
      const at = Date.parse(sample.batch);
      if (!Number.isFinite(at) || at < from || at > to) continue;
      const points = batches.get(sample.batch) ?? [];
      points.push({ id, hostMetrics: sample });
      batches.set(sample.batch, points);
    }
  }
  return [...batches].sort(([a], [b]) => Date.parse(a) - Date.parse(b))
    .map(([at, points]) => ({ at: Date.parse(at), ...summarizeHostMetrics(points), host: points.length === 1 ? points[0].hostMetrics : undefined }));
}
