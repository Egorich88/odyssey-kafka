import type { Historical } from '../historical';
import { useEffect, useRef, useState } from 'react';
import { ownerFetch } from '../../security/ownerSession';
import type { TimeRange } from '../../components/page-header/types';
import type { BrokerProfile } from './services';

export interface JmxSample extends Historical {
  brokerId: number; at: string; status: string; values?: Record<string, number>; vmVersion?: string;
}
const empty: JmxSample[] = [];

export interface JmxAvailability {
  id: string; revision: number | undefined; configured: boolean; intervalSeconds?: number; statuses: Record<string, string>; stale?: boolean;
}
export function useJmxAvailability(profile: BrokerProfile | null, refresh: unknown) {
  const id = profile?.id, revision = profile?.revision;
  const key = JSON.stringify([id, revision]);
  const [snapshots, setSnapshots] = useState(new Map<string, JmxAvailability>());
  useEffect(() => {
    if (!id || revision === undefined) return;
    const request = new AbortController();
    void ownerFetch('/api/monitoring/jmx', { signal: request.signal, headers: {
      'X-Kafka-Profile-ID': id, 'X-Kafka-Profile-Revision': String(revision),
    } }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!request.signal.aborted && data.revision === revision) {
        setSnapshots(previous => new Map(previous).set(key, { id, revision,
          configured: Boolean(data.enabled && data.targets?.length), intervalSeconds: data.intervalSeconds, statuses: data.statuses ?? {}, stale: false }));
      }
    }).catch(() => {
      if (!request.signal.aborted) setSnapshots(previous => {
        const saved = previous.get(key);
        return saved ? new Map(previous).set(key, { ...saved, stale: true }) : previous;
      });
    });
    return () => request.abort();
  }, [id, revision, refresh, key]);
  return snapshots.get(key);
}

export function useJmxHistory(profile: BrokerProfile | null, range: TimeRange, refresh: unknown) {
  const id = profile?.id, revision = profile?.revision;
  const params = new URLSearchParams(range.type === 'relative' ? {range:range.id} : {from:range.from,to:range.to}).toString();
  const cache = useRef(new Map<string,JmxSample[]>());
  const [, updated] = useState(0);
  const key = JSON.stringify([id,revision,params]);
  useEffect(()=>{
    if (!id || revision === undefined) return;
    const abort = new AbortController();
    ownerFetch('/api/monitoring/jmx/history?'+params,{ signal:abort.signal,headers:{
      'X-Kafka-Profile-ID':id,'X-Kafka-Profile-Revision':String(revision)
    }}).then(async r=>{
      if (!r.ok) return;
      const points=await r.json();
      if (abort.signal.aborted || !Array.isArray(points)) return;
      cache.current.delete(key);
      cache.current.set(key,points);
      if (cache.current.size>6) cache.current.delete(cache.current.keys().next().value!);
      updated(v=>v+1);
    }).catch(()=>{ /* Сохраняем снимок текущей ревизии при временной ошибке чтения. */ });
    return ()=>abort.abort();
  },[id,revision,params,refresh,key]);
  return cache.current.get(key) ?? empty;
}

// Для каждого 30-секундного окна берём последнее измерение каждого брокера.
// Для текущих карточек aggregateLatest объединяет последние измерения брокеров без окон графика.
export function jmxBuckets(samples: JmxSample[], aggregateLatest = false) {
  const buckets=new Map<number,Map<number,JmxSample>>();
  for (const point of samples) {
    const at=Date.parse(point.at);
    if (!Number.isFinite(at)) continue;
    const period=aggregateLatest ? 0 : Math.floor(at/30000);
    const brokers=buckets.get(period) ?? new Map<number,JmxSample>();
    const previous=brokers.get(point.brokerId);
    if (!previous || Date.parse(previous.at)<=at) brokers.set(point.brokerId,point);
    buckets.set(period,brokers);
  }
  return [...buckets].sort(([a],[b])=>a-b).map(([,brokers])=>{
    const rows=[...brokers.values()];
    const timestamp=Math.max(...rows.map(p=>Date.parse(p.at)));
    const data=rows.filter(p=>p.status==='connected' && p.values && Object.keys(p.values).length > 0);
    const io=data.filter(p=>p.values!['kafka.BytesInPerSec']!=null && p.values!['kafka.BytesOutPerSec']!=null);
    const requestRates = data.flatMap(point => Object.entries(point.values!)
      .filter(([key]) => /^kafka\.(Produce|FetchConsumer|FetchFollower)\.RequestsPerSec(?:\.v\d+)?$/.test(key))
      .map(([, value]) => value));
    function peak(metric:string) {
      const values=data.flatMap(p=>p.values![metric] == null ? [] : [p.values![metric]]);
      return values.length ? Math.max(...values) : null;
    }
    const topics=new Map<string,number>();
    for(const p of data) for(const [key,value] of Object.entries(p.values!)) {
      if(key.startsWith('topic.') && key.endsWith('.MessagesInPerSec')) {
        const topic=key.slice(6,-'.MessagesInPerSec'.length);
        topics.set(topic,(topics.get(topic) ?? 0)+value);
      }
    }
    const threads = data.flatMap(point => Number.isFinite(point.values!['jvm.ThreadCount']) && point.values!['jvm.ThreadCount'] >= 0 ? [point.values!['jvm.ThreadCount']] : []);
    return {...(rows.some(p=>p.statistics) ? {historicalBrokers:rows.filter(p=>p.statistics),resolution:Math.max(...rows.map(p=>p.resolution??0))} : {}),threads:threads.length ? threads.reduce((total,value)=>total+value,0) : null, timestamp, time:new Date(timestamp).toISOString(), covered:io.length,
      measuredAt: data.length ? Math.max(...data.map(point => Date.parse(point.at))) : null,
      requestRate: requestRates.length ? requestRates.reduce((total, value) => total + value, 0) : null,
      incoming:io.length ? io.reduce((v,p)=>v+p.values!['kafka.BytesInPerSec'],0):null,
      outgoing:io.length ? io.reduce((v,p)=>v+p.values!['kafka.BytesOutPerSec'],0):null,
      produce:peak('kafka.Produce.TotalTimeMs.p95'),fetch:peak('kafka.FetchConsumer.TotalTimeMs.p95'),topics };
  });
}
export function jmxUnit(key:string) {
  if (key.endsWith('BytesInPerSec') || key.endsWith('BytesOutPerSec')) return 'B/s';
  if (key.includes('PerSec')) return '/s';
  if (key.includes('TimeMs.') || key.endsWith('CollectionTime') || key==='jvm.Uptime') return 'ms';
  if (key==='jvm.ProcessCpuTime') return 'ns';
  if (key.endsWith('.used') || key.endsWith('.committed') || key.endsWith('.max')) return 'B';
  return '';
}
