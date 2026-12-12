import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FiActivity, FiBarChart2, FiCpu } from 'react-icons/fi';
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

export function MetricSparkline({ values, percentage, area = false, ceiling }: { area?: boolean; ceiling?: number; values: { at: number; value: number | null }[]; percentage: boolean }) {
  const start = values[0]?.at ?? 0;
  const duration = (values.at(-1)?.at ?? start) - start;
  const gradient = useId();
  const scale = ceiling ?? (percentage ? 100 : Math.max(1, ...values.map(point => point.value ?? 0)));
  let previous: [number, number] | null = null;
  return <svg className="brokers-metric-sparkline" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
    {area && <defs><linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="36"><stop stopColor="var(--metric-color)" stopOpacity=".4" /><stop offset="1" stopColor="var(--metric-color)" stopOpacity=".04" /></linearGradient></defs>}
    {values.map(({ at, value }) => {
      if (value === null) { previous = null; return null; }
      const point: [number, number] = [duration ? 100 * (at - start) / duration : 50, 33 - 30 * value / scale];
      const mark = previous
        ? <g key={at}>
          {area && <polygon fill={'url(#' + gradient + ')'} points={[previous, point, [point[0], 36], [previous[0], 36]].map(p => p.join(',')).join(' ')} />}
          <polyline points={previous.join(',') + ' ' + point.join(',')} />
        </g>
        : <circle key={at} cx={point[0]} cy={point[1]} r="1.5" />;
      previous = point;
      return mark;
    })}
  </svg>;
}

type MetricAvailability = {
  sshConfigured?: boolean;
  jmxAvailability?: ReturnType<typeof useJmxAvailability>;
};

export function SourceCoverage({ name, count, total, configured }: {
  name: string; count: number; total: number; configured?: boolean;
}) {
  const { t } = useTranslation();
  const state = count > 0 ? (count === total ? 'full' : 'partial')
    : configured === true ? 'down' : configured === false ? 'unconfigured' : 'unknown';
  return <small className="broker-source-coverage" data-state={state} title={t('brokerMetrics.' + state)}>
    {name} · {state === 'unconfigured' || state === 'unknown' ? t('brokerMetrics.' + state) : count + '/' + total}
  </small>;
}

export function BrokerMetrics({ brokers, stale, samples = [], sshConfigured, jmxAvailability }: MetricAvailability & { brokers: Broker[]; stale: boolean; samples?: JmxSample[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return <BrokerPanel title={t(expanded ? 'brokersPage.metricsExpanded' : 'brokersPage.metricsTotal')}
    description={t('brokersPage.metricsInfo')} icon={<FiCpu aria-hidden />} onFullscreenChange={setExpanded}>
    {expanded ? brokers.map(broker =>
      <section key={broker.id} className="brokers-metric-row" aria-label={t('brokersPage.brokerTitle', { id: broker.id })}>
        <h3>{t('brokersPage.brokerTitle', { id: broker.id })}<span>{broker.address}</span></h3>
        <BrokerMetricCards sshConfigured={sshConfigured} jmxAvailability={jmxAvailability} brokers={[broker]} stale={stale} samples={samples.filter(sample => sample.brokerId === broker.id)} />
      </section>
    ) : <BrokerMetricCards sshConfigured={sshConfigured} jmxAvailability={jmxAvailability} brokers={brokers} stale={stale} samples={samples} />}
  </BrokerPanel>;
}

function BrokerMetricCards({ brokers, stale, samples, sshConfigured, jmxAvailability }: MetricAvailability & { brokers: Broker[]; stale: boolean; samples: JmxSample[] }) {
  const { t, i18n } = useTranslation();
  const na = t('brokersPage.na');
  const fmt = (n: number | null, unit = '') => n == null ? na : new Intl.NumberFormat(i18n.language, {maximumFractionDigits: 1}).format(n) + unit;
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
  const recent = new Map<number, JmxSample>();
  for (const sample of samples) {
    if (!latest || Math.floor(Date.parse(sample.at)/30000) !== Math.floor(latest.timestamp/30000)) continue;
    if (!recent.has(sample.brokerId) || sample.at > recent.get(sample.brokerId)!.at) recent.set(sample.brokerId, sample);
  }
  const connected = [...recent.values()].filter(s => s.status === 'connected' && s.values);
  const heap = connected.filter(s => s.values!['jvm.heap.max'] > 0 && s.values!['jvm.heap.used'] >= 0);
  const used = heap.reduce((n,s) => n+s.values!['jvm.heap.used'],0);
  const limit = heap.reduce((n,s) => n+s.values!['jvm.heap.max'],0);
  const sum = (values: number[]) => values.length ? values.reduce((a,b)=>a+b,0) : null;
  const versions = new Map<string, number[]>();
  for (const { vmVersion, brokerId } of connected) {
    if (vmVersion) versions.set(vmVersion, [...(versions.get(vmVersion) ?? []), brokerId]);
  }
  const kafkaVersions = [...new Set((stale ? [] : brokers).map(kafkaVersion).filter(version => /^\d+\.\d+/.test(version)))];
  const previous = new Map<number, JmxSample>();
  for (const sample of samples) {
    const current = recent.get(sample.brokerId);
    if (current && sample.at < current.at && sample.at > (previous.get(sample.brokerId)?.at ?? '')) {
      previous.set(sample.brokerId, sample);
    }
  }
  const gcRates = connected.flatMap(sample => {
    const prior = previous.get(sample.brokerId);
    if (!prior?.values || prior.status !== 'connected' || prior.values['jvm.StartTime'] !== sample.values!['jvm.StartTime']) return [];
    const seconds = (Date.parse(sample.at) - Date.parse(prior.at)) / 1000;
    return Object.entries(sample.values!).flatMap(([key, value]) => {
      const before = prior.values![key];
      return key.endsWith('.CollectionTime') && before >= 0 && value >= before && seconds > 0
        ? [(value - before) / seconds] : [];
    });
  });
  const errorsPerSecond = sum(connected.flatMap(sample =>
    ['kafka.FailedProduceRequestsPerSec', 'kafka.FailedFetchRequestsPerSec'].flatMap(key => sample.values![key] ?? [])));
  const row = (label: string, value: ReactNode, healthy = false, hint?: string) =>
    <div className="broker-source-row" key={label} title={hint}><span>{label}</span><strong data-healthy={healthy}>{value}</strong></div>;
  const connectedCount = jmxAvailability
    ? brokers.filter(broker => jmxAvailability.statuses[broker.id] === 'connected').length
    : connected.length;
  const heading = (label: string, icon: ReactNode, hint: string) => <h3>{icon} {label}
    <PanelInfo title={label} description={t('brokerMetrics.' + hint)} /></h3>;
  const jmxStatus = <SourceCoverage name="JMX" count={stale ? 0 : connectedCount} total={brokers.length} configured={jmxAvailability?.configured} />;
  const lastMeasurement = latest?.measuredAt != null && (latest !== buckets.at(-1) || stale || connectedCount === 0)
    ? <small>{t('brokerMetrics.updated', { time: new Date(latest.measuredAt).toLocaleString(i18n.language) })}</small>
    : null;
  return <div className="broker-source-grid">
      <section>{heading(t('brokersPage.infrastructure'), <FiMonitor aria-hidden />, 'sshInfo')}<SourceCoverage name="SSH" count={hosts.length} total={brokers.length} configured={sshConfigured} />
        <div className="broker-infrastructure-layout"><div className="broker-resource-rings" title={t('brokersPage.disk') + ' · ' + fmt(rings[2], '%')}><svg viewBox="0 0 100 100" aria-hidden>{rings.map((v,i)=><g key={i} transform="rotate(-90 50 50)" fill="none" strokeWidth="7">
          <circle cx="50" cy="50" r={45-i*10} stroke="var(--border-color)" />
          {v != null && v > 0 && <circle cx="50" cy="50" r={45-i*10} pathLength="100" stroke={['var(--accent-color)','var(--brokers-replica-color)','var(--success-color)'][i]} strokeDasharray={Math.min(100,v)+' 100'} strokeLinecap="round" />}
        </g>)}</svg><div className="broker-ring-label"><b>{hosts.length}/{brokers.length}</b><small>{t('brokersPage.brokers')}</small></div></div>
        <div className="broker-infrastructure-values">{rings.map((v,i)=>row(t('brokersPage.'+['cpu','memory','disk'][i]),i === 2 && peak ? formatDiskVolume(peak.disk, number) : fmt(v,'%'), false,
          i === 2 && peak ? t('brokersPage.brokerTitle', { id: peak.id }) + ' · ' + t('monitoring.' + peak.disk.source) + ' · ' + fmt(v,'%') : undefined))}</div></div>
        {row(t('brokersPage.network'),fmt(summarizeHostMetrics(hosts).network,' MiB/s'))}
      </section>
      <section>{heading('JVM', <FaJava aria-hidden />, 'jvmInfo')}{jmxStatus}{lastMeasurement}
        <div className="broker-java-versions"><span>{t('brokersPage.javaVersion')}</span>
          {versions.size ? [...versions].map(([version, ids]) => <div key={version}><strong>{version}</strong>
            <small>{ids.sort((a, b) => a - b).map(id => 'B№' + id).join(', ')}</small></div>) : <div><strong>{na}</strong></div>}
        </div>
        {row('Heap Memory', limit > 0 ? fmt(used/1e9) + ' / ' + fmt(limit/1e9,' GB') + ' (' + fmt(used/limit*100,'%') + ')' : na)}
        {limit > 0 && <progress aria-label="Heap Memory" max={limit} value={used} />}
        {row(t('brokersPage.threads'),fmt(sum(connected.flatMap(s=>s.values!['jvm.ThreadCount'] ?? []))))}
        {row(t('brokerMetrics.gc'),fmt(sum(gcRates),' ms/s'))}
      </section>
      <section>{heading('Apache Kafka', <SiApachekafka aria-hidden />, 'kafkaInfo')}{jmxStatus}{lastMeasurement}
        {row(t('brokersPage.version'), kafkaVersions.join(', ') || na)}
        <div className="broker-source-trend">
          {row(t('brokerMetrics.requestRate'), fmt(latest?.requestRate ?? null, ' requests/sec'))}
          <MetricSparkline percentage={false} values={buckets.map(bucket => ({ at: bucket.timestamp, value: bucket.requestRate }))} />
        </div>
        <div className="broker-latency-label">{t('brokerMetrics.requestLatency')} <PanelInfo title={t('brokerMetrics.requestLatency')} description={t('brokersPage.latencyInfo')} /></div>
        {(['produce','fetch'] as const).map(k=><div key={k} className="broker-source-trend" data-series={k}>{row(t('brokerMetrics.' + k),fmt(latest?.[k] ?? null,' ms'))}
          <MetricSparkline percentage={false} values={buckets.map(b=>({at:b.timestamp,value:b[k]}))}/></div>)}
        {row(t('brokersPage.errorsRate'), fmt(errorsPerSecond), errorsPerSecond === 0, t('brokersPage.errorsRateInfo'))}
      </section>
    </div>;
}

export function BrokerLatency({samples=[]}: {samples?: JmxSample[]}) {
  const { t, i18n } = useTranslation();
  const gradient = useId().replace(/:/g, '');
  const [visible,setVisible] = useState({produce:true,fetch:true});
  const points = jmxBuckets(samples).flatMap((point,index,rows) =>
    index && Math.floor(point.timestamp/30000)-Math.floor(rows[index-1].timestamp/30000)>1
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
        <YAxis width={65} tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} unit=" ms" /><Tooltip contentStyle={{background:'var(--panel-bg)'}} labelFormatter={n=>new Date(Number(n)).toLocaleString(i18n.language)} />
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
