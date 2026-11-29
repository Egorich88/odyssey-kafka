import { ownerFetch } from '../../security/ownerSession';
import type { TimeRange } from '../../components/page-header/types';
import type { BrokerEvent } from './types';

export interface BrokerProfile { id: string; revision?: number }

async function read<T>(path: string, profile: BrokerProfile, signal: AbortSignal): Promise<T> {
  const response = await ownerFetch(path, {
    signal,
    headers: { 'X-Kafka-Profile-ID': profile.id, 'X-Kafka-Profile-Revision': String(profile.revision ?? '') },
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export function loadBrokerConfig(profile: BrokerProfile, id: number, signal: AbortSignal) {
  return read<Record<string, string>>(`/api/overview/broker-config?id=${id}`, profile, signal);
}

export function loadBrokerEvents(profile: BrokerProfile, range: TimeRange, signal: AbortSignal) {
  const params = new URLSearchParams(range.type === 'relative'
    ? { range: range.id } : { range: '24h', from: range.from, to: range.to });
  return read<{ events: BrokerEvent[] }>(`/api/overview/events?${params}`, profile, signal);
}
