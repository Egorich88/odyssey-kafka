import { brokerSummary, summaryText, type Summary } from '../../historical';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FiActivity, FiBarChart2, FiCpu, FiArrowDown, FiArrowUp } from 'react-icons/fi';
import { FaJava } from 'react-icons/fa';
import { SiApachekafka } from 'react-icons/si';
import { FiMonitor } from 'react-icons/fi';
import Dropdown from '../../../components/common/Dropdown';
import { kafkaVersion } from '../../../utils/kafkaProcess';
import type { useJmxAvailability } from '../jmx';
import PanelInfo from '../../../components/common/PanelInfo';
import { controllerRole } from '../../overview/controllerRole';
import PanelFullscreenButton from '../../overview/components/PanelFullscreenButton';
import type { Broker, BrokerSnapshot } from '../types';
import { brokerDisk, formatDiskGB, formatDiskVolume, summarizeHostMetrics } from '../hostMetrics';
import { diskCapacity } from '../utils';
import { monitorTimeline, type MonitorHistory } from '../monitorHistory';
import type { TimeRange } from '../../../components/page-header/types';

function fullestBrokerDisk(brokers: Broker[]) {
  const disks = brokers.map(broker => ({ id: broker.id, ...diskCapacity([broker]) }));
  return disks.reduce<typeof disks[number] | null>((peak, disk) =>
    disk.percent !== null && (peak?.percent == null || disk.percent > peak.percent) ? disk : peak, null);
}

export function BrokerPanel({ title, icon, description, children, controls, expandable = true, onFullscreenChange }: {
  title: string; icon: ReactNode; description: string; children: ReactNode; expandable?: boolean;
  controls?: ReactNode;
  onFullscreenChange?: (open: boolean) => void;
}) {
  return <section className="dashboard-panel brokers-page-panel">
    <div className="panel-header">
      <div className="panel-title-with-info"><h2>{icon}{title}</h2><PanelInfo title={title} description={description} /></div>
      {controls}
      {expandable && <PanelFullscreenButton onFullscreenChange={onFullscreenChange} />}
    </div>
    {children}
  </section>;
}

export function BrokerSummary({ snapshot, brokers }: { snapshot: BrokerSnapshot; brokers: Broker[] }) {
  const { t, i18n } = useTranslation();
  const noData = t('brokersPage.na');
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const quorumLeader = snapshot.controllerQuorum?.leaderId;
  const active = quorumLeader !== undefined && controllerRole(quorumLeader, snapshot) === 'active' ? quorumLeader : null;
  const activeBroker = brokers.find(broker => broker.id === active);
  const disk = summarizeHostMetrics(brokers).storage;
  const peakDisk = disk.percent === null ? fullestBrokerDisk(brokers) : null;
  const storage = disk.percent === null ? peakDisk : disk;
  const storagePercent = storage?.percent ?? null;
  const stats = [
    ['available', brokers.length ? `${snapshot.onlineBrokers ?? noData} / ${snapshot.brokerCount ?? brokers.length}` : noData],
    ['active', active === null ? noData : `${t('brokersPage.brokerNumber', { id: active })}${activeBroker ? '' : ` · ${t('brokersPage.controllerOnly')}`}`],
    ['leaders', snapshot.brokerCountsComplete ? snapshot.leaders ?? noData : noData],
    ['replicas', snapshot.brokerCountsComplete ? snapshot.replicasTotal ?? noData : noData],
    ['urp', snapshot.assignments && !snapshot.assignmentsPartial ? snapshot.underReplicated ?? noData : noData],
    ['storage', storage ? formatDiskVolume(storage, number) : noData],
  ] as const;
  return <dl className="brokers-summary dashboard-panel">
    {stats.map(([label, value]) => <div key={label} data-stat={label}>
      <dt title={label === 'storage'
        ? peakDisk ? t('brokersPage.peakStorage') + ' · ' + t('brokersPage.brokerTitle', { id: peakDisk.id })
          : storage ? t('monitoring.diskAvailableGB', { size: formatDiskGB(disk.available, number) })
          : t('brokersPage.storageUnavailable')
        : undefined}>
        {t(`brokersPage.${label}`)}
      </dt><dd data-warning={label === 'urp' && typeof value === 'number' && value > 0}>
        {label === 'active' && activeBroker?.address ? <>
          <small className="broker-controller-number">{value}</small>
          <span className="broker-controller-address" title={activeBroker.address}>{activeBroker.address}</span>
        </> : value}
        {label === 'storage' && storagePercent !== null &&
          <small className="brokers-storage-percent"> ({number.format(storagePercent)}%)</small>}
      </dd>
      {label === 'storage' && disk.covered > 0 && disk.covered < brokers.length &&
        <small>{t('brokersPage.coverage', { covered: disk.covered, total: brokers.length })}</small>}
    </div>)}
  </dl>;
}

const partitionSeries = [['leaders', 'leaderCount'], ['replicas', 'replicaCount']] as const;
const partitionSortKeys = { id: 'id', leaders: 'leaderCount', replicas: 'replicaCount' } as const;

export function BrokerDistribution({ brokers, available, selected, onSelect }: {
  brokers: Broker[]; available: boolean; selected?: number; onSelect: (broker: Broker) => void;
}) {
  const { t, i18n } = useTranslation();
  const [sort, setSort] = useState<keyof typeof partitionSortKeys>('id');
  const number = new Intl.NumberFormat(i18n.language);
  const rows = available ? [...brokers].sort((a, b) =>
    (sort === 'id' ? 0 : b[partitionSortKeys[sort]] - a[partitionSortKeys[sort]]) || a.id - b.id) : [];
  const sortItems = [
    { id: 'id' as const, name: 'ID ↑' },
    ...partitionSeries.map(([id]) => ({ id, name: t(`brokersPage.${id}`) + ' ↓' })),
  ];
  const maximum = rows.reduce((max, broker) => Math.max(max, broker.leaderCount, broker.replicaCount), 0);
  return <BrokerPanel title={t('brokersPage.distribution')} description={t('brokersPage.distributionInfo')} icon={<FiBarChart2 aria-hidden />}
    controls={rows.length > 0 && <div className="brokers-toolbar brokers-heading-controls">
      <div className="brokers-distribution-legend">
        {partitionSeries.map(([name]) => <span key={name} data-series={name}>{t(`brokersPage.${name}`)}</span>)}
      </div>
      <div className="brokers-distribution-sort" role="group" aria-label={t('brokersPage.sort')}>
        <Dropdown floating selectedItem={sortItems.find(item => item.id === sort) ?? sortItems[0]}
          items={sortItems} onSelect={(item: typeof sortItems[number]) => setSort(item.id)} />
      </div>
    </div>}>
    <div className="brokers-chart-scroll">
      {rows.length > 0 ? <ul className="brokers-distribution-list" style={{ minWidth: rows.length * Math.max(60, number.format(maximum).length * 16) }}
        aria-label={t('brokersPage.distribution')}>
        {rows.map(broker => {
          const name = t('brokersPage.brokerNumber', { id: broker.id });
          const counts = partitionSeries.map(([series, key]) => `${t(`brokersPage.${series}`)}: ${number.format(broker[key])}`);
          return <li key={broker.id}>
            <button type="button" className="brokers-distribution-group" onClick={() => onSelect(broker)}
              aria-pressed={selected === broker.id} aria-label={`${name} · ${counts.join(' · ')}`} title={broker.address}>
              <span className="brokers-distribution-series" aria-hidden="true">
                {partitionSeries.map(([series, key]) => <span key={series} className="brokers-distribution-measure" data-series={series}
                  data-has-value={broker[key] > 0}
                  style={{ height: `${maximum ? 100 * broker[key] / maximum : 0}%` }}>
                  <span className="brokers-distribution-value">{number.format(broker[key])}</span>
                </span>)}
              </span>
              <span className="brokers-distribution-name">{name}</span>
            </button>
          </li>;
        })}
      </ul> : <p className="brokers-empty">{t(available ? 'brokersPage.noResults' : 'brokersPage.missing')}</p>}
    </div>
  </BrokerPanel>;
}

export function MetricSparkline({ values, percentage, area = false, ceiling }: { area?: boolean; ceiling?: number; values: { at: number; value: number | null; stat?: Summary; factor?:number; hint?:string }[]; percentage: boolean }) {
  const start = values[0]?.at ?? 0;
  const duration = (values.at(-1)?.at ?? start) - start;
  const gradient = useId();
  const scale = ceiling ?? (percentage ? 100 : Math.max(1, ...values.map(point => point.stat ? point.stat.max*(point.factor??1) : point.value ?? 0)));
  let previous: [number, number] | null = null;
  return <svg className="brokers-metric-sparkline" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
    {area && <defs><linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="36"><stop stopColor="var(--metric-color)" stopOpacity=".4" /><stop offset="1" stopColor="var(--metric-color)" stopOpacity=".04" /></linearGradient></defs>}
    {values.map(({ at, value, stat, factor=1, hint }, index) => {
      const detail = hint || summaryText(stat,factor);
      if (detail && stat) value = stat.max * factor;
      if (value === null) { previous = null; return null; }
      const point: [number, number] = [duration ? 100 * (at - start) / duration : 50, 33 - 30 * value / scale];
      const mark = previous
        ? <g key={at}>
          {area && <polygon fill={'url(#' + gradient + ')'} points={[previous, point, [point[0], 36], [previous[0], 36]].map(p => p.join(',')).join(' ')} />}
          <polyline points={previous.join(',') + ' ' + point.join(',')} />
        </g>
        : <circle key={at} cx={point[0]} cy={point[1]} r="1.5" />;
      previous = point;
      if (!detail) return mark;
      const left = index && duration ? 50*(at+values[index-1].at-2*start)/duration : 0;
      const right = index+1<values.length && duration ? 50*(at+values[index+1].at-2*start)/duration : 100;
      return <g key={at}><title>{detail}</title>{mark}<rect x={left} y="0" width={right-left} height="36" fill="transparent"/></g>;
    })}
  </svg>;
}

type MetricHistory = { history?: MonitorHistory; range?: TimeRange };

type MetricAvailability = {
  sshConfigured?: boolean;
  sshPending?: boolean;
  jmxAvailability?: ReturnType<typeof useJmxAvailability>;
};

export function SourceCoverage({ name, count, total, configured, pending = false }: {
  name: string; count: number; total: number; configured?: boolean; pending?: boolean;
}) {
  const { t } = useTranslation();
  const state = count > 0 ? (count === total ? 'full' : 'partial')
    : configured === true ? (pending ? 'configured' : 'down') : configured === false ? 'unconfigured' : 'unknown';
  return <small className="broker-source-coverage" data-state={state} title={t('brokerMetrics.' + state)}>
    {name} · {state === 'unconfigured' || state === 'unknown' || state === 'configured' ? t('brokerMetrics.' + state) : count + '/' + total}
  </small>;
}

export function BrokerMetrics({ brokers, stale, samples = [], history = {}, range = { type:'relative', id:'15m' }, sshConfigured, sshPending, jmxAvailability }: MetricAvailability & MetricHistory & { brokers: Broker[]; stale: boolean; samples?: JmxSample[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return <BrokerPanel title={t(expanded ? 'brokersPage.metricsExpanded' : 'brokersPage.metricsTotal')}
    description={t('brokersPage.metricsInfo')} icon={<FiCpu aria-hidden />} onFullscreenChange={setExpanded}>
    {expanded ? brokers.map(broker =>
      <section key={broker.id} className="brokers-metric-row" aria-label={t('brokersPage.brokerTitle', { id: broker.id })}>
        <h3>{t('brokersPage.brokerTitle', { id: broker.id })}<span>{broker.address}</span></h3>
        <BrokerMetricCards history={history} range={range} sshConfigured={sshConfigured} sshPending={sshPending} jmxAvailability={jmxAvailability} brokers={[broker]} stale={stale} samples={samples.filter(sample => sample.brokerId === broker.id)} />
      </section>
    ) : <BrokerMetricCards history={history} range={range} sshConfigured={sshConfigured} sshPending={sshPending} jmxAvailability={jmxAvailability} brokers={brokers} stale={stale} samples={samples} />}
  </BrokerPanel>;
}

function BrokerMetricCards({ brokers, stale, samples, history, range, sshConfigured, sshPending, jmxAvailability }: MetricAvailability & { history: MonitorHistory; range: TimeRange; brokers: Broker[]; stale: boolean; samples: JmxSample[] }) {
  const { t, i18n } = useTranslation();
  const na = t('brokersPage.na');
  const fmt = (n: number | null, unit = '') => n == null ? na : new Intl.NumberFormat(i18n.language, {maximumFractionDigits: unit.includes('MiB/s') ? 3 : 1}).format(n) + unit;
  const hosts = stale ? [] : brokers.filter(b => b.hostMetrics?.hostId);
  const systems = hosts.map(b => summarizeHostMetrics([b]));
  const maximum = (values: (number | null)[]) => {
    const known = values.filter((v): v is number => v != null);
    return known.length ? Math.max(...known) : null;
  };
  const peak = (stale ? [] : brokers).reduce<{ id: number; disk: NonNullable<ReturnType<typeof brokerDisk>> } | null>((best, broker) => {
    const disk = brokerDisk(broker);
    return disk && (best === null || disk.percent > best.disk.percent) ? { id: broker.id, disk } : best;
  }, null);
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const rings = [maximum(systems.map(s => s.cpu)), maximum(systems.map(s => s.memory)), peak?.disk.percent ?? null];
  const buckets = jmxBuckets(samples);
  const latest = buckets.findLast(bucket => bucket.measuredAt !== null);
  // Сборщики отвечают асинхронно: граница окна графика не обнуляет свежие данные других брокеров.
  const recent = new Map<number, JmxSample>();
  const measurements = new Map<number, JmxSample>();
  const latestAt = Math.max(...samples.map(sample => Date.parse(sample.at)).filter(Number.isFinite));
  const freshness = 3 * (jmxAvailability?.intervalSeconds ?? 30) * 1000;
  const brokerIds = new Set(brokers.map(broker => broker.id));
  for (const sample of samples) {
    if (!brokerIds.has(sample.brokerId) || !Number.isFinite(Date.parse(sample.at))) continue;
    if (!recent.has(sample.brokerId) || sample.at > recent.get(sample.brokerId)!.at) recent.set(sample.brokerId, sample);
    if (sample.status === 'connected' && sample.values && (!measurements.has(sample.brokerId) || sample.at > measurements.get(sample.brokerId)!.at)) measurements.set(sample.brokerId, sample);
  }
  const connected = [...measurements.values()].filter(sample => sample.status === 'connected' && sample.values && latestAt - Date.parse(sample.at) <= freshness);
  const current = jmxBuckets(connected, true).at(-1);
  const sum = (values: number[]) => values.length ? values.reduce((a,b)=>a+b,0) : null;
  const versions = new Map<string, number[]>();
  for (const { vmVersion, brokerId } of connected) {
    if (vmVersion) versions.set(vmVersion, [...(versions.get(vmVersion) ?? []), brokerId]);
  }
  const kafkaVersions = new Map<string, number[]>();
  for (const broker of stale ? [] : brokers) {
    const version = kafkaVersion(broker);
    if (/^\d+\.\d+/.test(version)) kafkaVersions.set(version, [...(kafkaVersions.get(version) ?? []), broker.id]);
  }
  const previous = new Map<number, JmxSample>();
  for (const sample of samples) {
    const current = measurements.get(sample.brokerId);
    if (current && sample.at < current.at && sample.at > (previous.get(sample.brokerId)?.at ?? '')) {
      previous.set(sample.brokerId, sample);
    }
  }
  const gcRates = connected.flatMap(sample => {
    const prior = previous.get(sample.brokerId);
    if (!prior?.values || prior.status !== 'connected' || !Number.isFinite(prior.values['jvm.StartTime']) || prior.values['jvm.StartTime'] <= 0 || prior.values['jvm.StartTime'] !== sample.values!['jvm.StartTime']) return [];
    const seconds = (Date.parse(sample.at) - Date.parse(prior.at)) / 1000;
    return Object.entries(sample.values!).flatMap(([key, value]) => {
      const before = prior.values![key];
      return key.endsWith('.CollectionTime') && Number.isFinite(before) && Number.isFinite(value) && before >= 0 && value >= before && seconds > 0 && seconds * 1000 <= freshness
        ? [(value - before) / seconds] : [];
    });
  });
  const errorsPerSecond = sum(connected.flatMap(sample =>
    ['kafka.FailedProduceRequestsPerSec', 'kafka.FailedFetchRequestsPerSec'].flatMap(key => sample.values![key] ?? [])));
  const row = (label: string, value: ReactNode, healthy = false, hint?: string) =>
    <div className="broker-source-row" key={label} title={hint}><span>{label}</span><strong data-healthy={healthy}>{value}</strong></div>;
  const connectedCount = jmxAvailability
    ? brokers.filter(broker => jmxAvailability.statuses[broker.id] === 'connected').length
    : [...recent.values()].filter(sample => sample.status === 'connected' && latestAt - Date.parse(sample.at) <= freshness).length;
  const heading = (label: string, icon: ReactNode, hint: string, status: ReactNode) =>
    <header className="broker-source-heading"><h3>{icon}<span>{label}</span>
      <PanelInfo title={label} description={t('brokerMetrics.' + hint)} /></h3>{status}</header>;
  const idsLabel = (ids: number[]) => {
    const sorted = [...new Set(ids)].sort((a,b) => a-b), groups: string[] = [];
    for (let i=0;i<sorted.length;i++) {
      const start=sorted[i]; while (i+1<sorted.length && sorted[i+1]===sorted[i]+1) i++;
      groups.push('№'+start+(sorted[i]===start?'':'–'+sorted[i]));
    }
    return groups.join(', ');
  };
  const versionList = (label: string, groups: Map<string, number[]>, java = false) => <div className="broker-java-versions" data-java={java}>
    <span>{label}</span>{groups.size ? [...groups].sort((a,b)=>b[1].length-a[1].length || a[0].localeCompare(b[0])).map(([version, ids]) => <div key={version}>
      {(java || groups.size > 1) && <small>{idsLabel(ids)}</small>}<strong>{version}</strong>
    </div>) : <div><strong>{na}</strong></div>}
  </div>;
  const memory = (area: 'heap' | 'nonHeap') => {
    const rows = connected.filter(sample => Number.isFinite(sample.values!['jvm.'+area+'.used']) && sample.values!['jvm.'+area+'.used'] >= 0);
    const used = sum(rows.map(sample => sample.values!['jvm.'+area+'.used']));
    const knownMax = rows.length > 0 && rows.every(sample => Number.isFinite(sample.values!['jvm.'+area+'.max']) && sample.values!['jvm.'+area+'.max'] > 0 && sample.values!['jvm.'+area+'.used'] <= sample.values!['jvm.'+area+'.max']);
    const max = knownMax ? sum(rows.map(sample => sample.values!['jvm.'+area+'.max'])) : null;
    const unit = area === 'heap' ? ' GB' : ' MB', divisor = area === 'heap' ? 1e9 : 1e6;
    const text = used === null ? na : fmt(used/divisor) + (max === null ? unit+' / '+na : ' / '+fmt(max/divisor,unit)+' ('+fmt(used/max*100,'%')+')');
    return <div className="broker-memory" data-area={area}>
      {row(t('brokerMetrics.'+area),text)}
      {max !== null && used !== null ? <progress aria-label={t('brokerMetrics.'+area)} max={max} value={used}/> : <div className="broker-memory-unknown"/>}
    </div>;
  };
  const network = summarizeHostMetrics(hosts);
  const networkHistory = monitorTimeline(history,brokers.map(broker=>broker.id),range);
  const jmxStatus = <SourceCoverage name="JMX" count={stale ? 0 : connectedCount} total={brokers.length} configured={jmxAvailability?.configured} pending={Boolean(jmxAvailability && !jmxAvailability.stale && !brokers.some(broker => jmxAvailability.statuses[broker.id]))} />;
  const lastMeasurement = latest?.measuredAt != null && (latest !== buckets.at(-1) || stale || connectedCount === 0)
    ? <small>{t('brokerMetrics.updated', { time: new Date(latest.measuredAt).toLocaleString(i18n.language) })}</small>
    : null;
  return <div className="broker-source-grid">
      <section>{heading(t('brokersPage.infrastructure'), <FiMonitor aria-hidden />, 'sshInfo', <SourceCoverage name="SSH" count={hosts.length} total={brokers.length} configured={sshConfigured} pending={sshPending} />)}
        <div className="broker-infrastructure-layout"><div className="broker-resource-rings" title={t('brokersPage.disk') + ' · ' + fmt(rings[2], '%')}><svg viewBox="0 0 100 100" aria-hidden>{rings.map((v,i)=><g key={i} transform="rotate(-90 50 50)" fill="none" strokeWidth="7">
          <circle cx="50" cy="50" r={45-i*10} stroke="var(--border-color)" />
          {v != null && v > 0 && <circle cx="50" cy="50" r={45-i*10} pathLength="100" stroke={['var(--accent-color)','var(--brokers-replica-color)','var(--success-color)'][i]} strokeDasharray={Math.min(100,v)+' 100'} strokeLinecap="round" />}
        </g>)}</svg><div className="broker-ring-label"><b>{hosts.length}/{brokers.length}</b><small>{t('brokersPage.brokers')}</small></div></div>
        <div className="broker-infrastructure-values">{rings.map((v,i)=>row(t('brokersPage.'+['cpu','memory','disk'][i]),i === 2 && peak ? formatDiskVolume(peak.disk, number) : fmt(v,'%'), false,
          i === 2 && peak ? t('brokersPage.brokerTitle', { id: peak.id }) + ' · ' + t('monitoring.' + peak.disk.source) + ' · ' + fmt(v,'%') : undefined))}</div></div>
        <div className="broker-traffic-heading">{row(t('brokersPage.network'),fmt(network.network,' MiB/s'))}<PanelInfo title={t('brokersPage.network')} description={t('brokerMetrics.networkInfo')}/></div>
        <TrafficCards incoming={network.networkIn} outgoing={network.networkOut}
          incomingHistory={networkHistory.map(point=>({at:point.at,value:point.networkIn}))}
          outgoingHistory={networkHistory.map(point=>({at:point.at,value:point.networkOut}))}/>
      </section>
      <section>{heading('JVM', <FaJava aria-hidden />, 'jvmInfo', jmxStatus)}{lastMeasurement}
        <div className="broker-jvm-content">
        {versionList(t('brokerMetrics.javaVersions'), versions, true)}
        {memory('heap')}{memory('nonHeap')}
        {row(t('brokerMetrics.gc'),fmt(sum(gcRates),' ms/s'))}
        <div className="broker-source-trend broker-threads">
          {row(t('brokersPage.threads'),fmt(sum(connected.flatMap(sample=>sample.values!['jvm.ThreadCount'] ?? []))))}
          <MetricSparkline area percentage={false} values={buckets.map(bucket=>({at:bucket.timestamp,value:bucket.threads,hint:brokerSummary(bucket.historicalBrokers,"jvm.ThreadCount")}))}/>
        </div></div>
      </section>
      <section>{heading('Apache Kafka', <SiApachekafka aria-hidden />, 'kafkaInfo', jmxStatus)}{lastMeasurement}
        <div className="broker-kafka-content">
        {versionList(t('brokersPage.version'), kafkaVersions)}
        <div className="broker-source-trend broker-request-rate">
          {row(t('brokerMetrics.requestRate'), fmt(current?.requestRate ?? null, ' ' + t('brokerMetrics.requestsUnit')))}
          <MetricSparkline percentage={false} values={buckets.map(bucket => ({ at: bucket.timestamp, value: bucket.requestRate }))} />
        </div>
        <div className="broker-kafka-traffic"><div className="broker-traffic-heading"><span>{t('brokerMetrics.kafkaTraffic')}</span><PanelInfo title={t('brokerMetrics.kafkaTraffic')} description={t('brokerMetrics.trafficInfo')}/></div>
        <TrafficCards kafka incoming={current?.incoming == null ? null : current.incoming / 2**20} outgoing={current?.outgoing == null ? null : current.outgoing / 2**20}
          incomingHistory={buckets.map(bucket=>({at:bucket.timestamp,hint:brokerSummary(bucket.historicalBrokers,"kafka.BytesInPerSec"),value:bucket.incoming == null ? null : bucket.incoming / 2**20}))}
          outgoingHistory={buckets.map(bucket=>({at:bucket.timestamp,hint:brokerSummary(bucket.historicalBrokers,"kafka.BytesOutPerSec"),value:bucket.outgoing == null ? null : bucket.outgoing / 2**20}))}/>
        </div>
        <div className="broker-kafka-latency"><div className="broker-latency-label">{t('brokerMetrics.requestLatency')} <PanelInfo title={t('brokerMetrics.requestLatency')} description={t('brokersPage.latencyInfo')} /></div>
        {(['produce','fetch'] as const).map(k=><div key={k} className="broker-source-trend" data-series={k}>{row(t('brokerMetrics.' + k),fmt(current?.[k] ?? null,' ms'))}
          <MetricSparkline percentage={false} values={buckets.map(b=>({at:b.timestamp,value:b[k],hint:brokerSummary(b.historicalBrokers,k==="produce"?"kafka.Produce.TotalTimeMs.p95":"kafka.FetchConsumer.TotalTimeMs.p95")}))}/></div>)}
        </div>
        {row(t('brokersPage.errorsRate'), fmt(errorsPerSecond), errorsPerSecond === 0, t('brokersPage.errorsRateInfo'))}
        </div>
      </section>
    </div>;
}

function TrafficCards({ incoming, outgoing, incomingHistory, outgoingHistory, kafka = false }: {
  incoming: number | null; outgoing: number | null; kafka?: boolean;
  incomingHistory: {at:number;value:number|null}[]; outgoingHistory: {at:number;value:number|null}[];
}) {
  const {t,i18n}=useTranslation();
  const format=new Intl.NumberFormat(i18n.language,{maximumFractionDigits:3});
  return <div className="broker-traffic-cards">{[
    {key:'in',icon:FiArrowDown,value:incoming,points:incomingHistory,label:kafka?'Bytes In':t('brokerMetrics.incoming')},
    {key:'out',icon:FiArrowUp,value:outgoing,points:outgoingHistory,label:kafka?'Bytes Out':t('brokerMetrics.outgoing')},
  ].map(({key,icon:Icon,value,points,label})=><div key={key} data-direction={key}>
    <span><Icon aria-hidden/>{label}</span><strong>{value == null ? t('brokersPage.na') : format.format(value)+' MiB/s'}</strong>
    <MetricSparkline area percentage={false} values={points}/>
  </div>)}</div>;
}

export function BrokerLatency({samples=[]}: {samples?: JmxSample[]}) {
  const { t, i18n } = useTranslation();
  const gradient = useId().replace(/:/g, '');
  const [visible,setVisible] = useState({produce:true,fetch:true});
  const points = jmxBuckets(samples).flatMap((point,index,rows) =>
    index && Math.floor(point.timestamp/30000)-Math.floor(rows[index-1].timestamp/30000)>Math.max(1,(point.resolution??0)/30)
      ? [{...point,timestamp:rows[index-1].timestamp+30000,produce:null,fetch:null},point] : [point]);
  const available=points.some(p=>p.produce!==null || p.fetch!==null);
  return <BrokerPanel title={t('brokersPage.latency')} description={t('brokersPage.latencyInfo')} icon={<FiActivity aria-hidden />}
    controls={available && <div className="brokers-toolbar brokers-heading-controls brokers-latency-legend">
      {(['produce', 'fetch'] as const).map(series => <button key={series} type="button" data-series={series}
        aria-pressed={visible[series]} onClick={() => setVisible(current => ({ ...current, [series]: !current[series] }))}>
        <span aria-hidden="true" />{t('brokersPage.latencySeries.' + series)}
      </button>)}
    </div>}>
    {available ? <>

      <div className="brokers-latency-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={points} margin={{ top: 10, right: 14, bottom: 4, left: 4 }}>
        <CartesianGrid vertical={false} stroke="var(--border-color)" strokeDasharray="3 5"/>
        <XAxis tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} minTickGap={24} dataKey="timestamp" type="number" domain={['dataMin','dataMax']} tickFormatter={n=>new Date(n).toLocaleTimeString(i18n.language)} />
        <YAxis width={65} tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} unit=" ms" /><Tooltip formatter={(value,name,item)=>{
          const text=brokerSummary(item.payload.historicalBrokers,item.dataKey==='produce'?'kafka.Produce.TotalTimeMs.p95':'kafka.FetchConsumer.TotalTimeMs.p95');
          return [text ? <span style={{whiteSpace:'pre-line'}}>{value} ms<br/>{text}</span> : value,name];
        }} contentStyle={{background:'var(--panel-bg)'}} labelFormatter={n=>new Date(Number(n)).toLocaleString(i18n.language)} />
        {(['produce','fetch'] as const).map(k=>{
          const color=k==='produce'?'var(--accent-color)':'var(--brokers-replica-color)';
          return <defs key={k}><linearGradient id={gradient+k} x2="0" y2="1"><stop stopColor={color} stopOpacity={0.45}/><stop offset="100%" stopColor={color} stopOpacity={0.02}/></linearGradient></defs>;
        })}
        {(['produce','fetch'] as const).map(k=><Area key={k} hide={!visible[k]} type="monotoneX" connectNulls={false} dataKey={k} name={t('brokersPage.latencySeries.' + k)} stroke={k==='produce'?'var(--accent-color)':'var(--brokers-replica-color)'} fill={'url(#'+gradient+k+')'} isAnimationActive={false}/>)}
      </AreaChart></ResponsiveContainer></div></> :
    <div className="brokers-latency-empty">
      <p>{t('jmx.noSamples')}</p>
      <span>{t('brokersPage.latencySeries.produce')} · {t('brokersPage.latencySeries.fetch')}</span>
    </div>}
  </BrokerPanel>;
}
import { AreaChart, Area, CartesianGrid, Tooltip, XAxis, YAxis, ResponsiveContainer } from 'recharts';
import { jmxBuckets, type JmxSample } from '../jmx';
