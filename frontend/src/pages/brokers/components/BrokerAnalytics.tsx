import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FiActivity, FiBarChart2, FiCpu, FiHardDrive, FiServer } from 'react-icons/fi';
import { LuCrown, LuMemoryStick } from 'react-icons/lu';
import PanelInfo from '../../../components/common/PanelInfo';
import { controllerRole } from '../../overview/controllerRole';
import PanelFullscreenButton from '../../overview/components/PanelFullscreenButton';
import type { Broker, BrokerSnapshot } from '../types';
import { brokerDisk, formatDiskGB, formatDiskVolume, summarizeHostMetrics } from '../hostMetrics';
import { monitorTimeline, type MonitorHistory } from '../monitorHistory';
import type { TimeRange } from '../../../components/page-header/types';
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
      <dt title={label === 'storage' && disk.percent === null ? t('brokersPage.storageUnavailable') : undefined}>
        {t(`brokersPage.${label}`)}
      </dt><dd data-warning={label === 'urp' && typeof value === 'number' && value > 0}>
        {label === 'active' && active !== null && <LuCrown className="broker-controller-crown" aria-hidden />}
        {label === 'active' && activeBroker?.address ? <>
          <small className="broker-controller-number">{value}</small>
          <span className="broker-controller-address" title={activeBroker.address}>{activeBroker.address}</span>
        </> : value}
      </dd>
      {label === 'storage' && storagePercent !== null && <div className="brokers-storage-meter"
        title={peakDisk ? t('monitoring.peakDisk') : t('monitoring.filesystemUsage') + ' · ' + t('monitoring.diskAvailableGB', { size: formatDiskGB(disk.available, number) })}>
        <progress max={100} value={storagePercent} aria-label={t(peakDisk ? 'brokersPage.peakStorage' : 'brokersPage.storage')} />
        <span>{number.format(storagePercent)}%</span>
      </div>}
      {label === 'storage' && peakDisk &&
        <small>{t('brokersPage.peakStorage')} · {t('brokersPage.brokerTitle', { id: peakDisk.id })}</small>}
      {label === 'storage' && disk.covered > 0 && disk.covered < brokers.length && <small>{t('brokersPage.coverage', { covered: disk.covered, total: brokers.length })}</small>}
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
  const maximum = rows.reduce((max, broker) => Math.max(max, broker.leaderCount, broker.replicaCount), 0);
  return <BrokerPanel title={t('brokersPage.distribution')} description={t('brokersPage.distributionInfo')} icon={<FiBarChart2 aria-hidden />}
    controls={rows.length > 0 && <div className="brokers-toolbar brokers-heading-controls">
      <div className="brokers-distribution-legend">
        {partitionSeries.map(([name]) => <span key={name} data-series={name}>{t(`brokersPage.${name}`)}</span>)}
      </div>
      <select aria-label={t('brokersPage.sort')} value={sort} onChange={event => {
        setSort(event.target.value as keyof typeof partitionSortKeys);
      }}>
        <option value="id">ID ↑</option>
        {partitionSeries.map(([name]) => <option key={name} value={name}>{t(`brokersPage.${name}`)} ↓</option>)}
      </select>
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

export function MetricSparkline({ values, percentage }: { values: { at: number; value: number | null }[]; percentage: boolean }) {
  const start = values[0]?.at ?? 0;
  const duration = (values.at(-1)?.at ?? start) - start;
  const scale = percentage ? 100 : Math.max(1, ...values.map(point => point.value ?? 0));
  let previous: [number, number] | null = null;
  return <svg className="brokers-metric-sparkline" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
    {values.map(({ at, value }) => {
      if (value === null) { previous = null; return null; }
      const point: [number, number] = [duration ? 100 * (at - start) / duration : 50, 33 - 30 * value / scale];
      const mark = previous
        ? <polyline key={at} points={previous.join(',') + ' ' + point.join(',')} />
        : <circle key={at} cx={point[0]} cy={point[1]} r="1.5" />;
      previous = point;
      return mark;
    })}
  </svg>;
}

const metricIcons = { cpu: FiCpu, memory: LuMemoryStick, disk: FiHardDrive, network: FiActivity };
type HostMetric = keyof typeof metricIcons;
const hostMetrics = Object.keys(metricIcons) as HostMetric[];

function MetricCard({ metric, value, diskSource, diskVolume, trend, coverage }: {
  metric: HostMetric; value: number | null; diskSource?: 'peakDisk' | 'filesystemUsage';
  diskVolume?: { used: number; total: number } | null;
  trend: ReactNode; coverage?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const Icon = metricIcons[metric];
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  return <div data-metric={metric} title={diskSource && t(`monitoring.${diskSource}`)}>
    <div className="brokers-metric-current">
      <span className="brokers-metric-icon"><Icon aria-hidden /></span>
      <div><span>{t(`brokersPage.${metric}`)}</span><strong>{diskVolume
        ? formatDiskVolume(diskVolume, format) : value === null
        ? t('brokersPage.na') : format.format(value) + (metric === 'network' ? ' MiB/s' : '%')}</strong></div>
    </div>
    {trend ?? <small className="brokers-metric-history">{t('brokersPage.noMetricHistory')}</small>}
    {coverage}
  </div>;
}

function metricTrend(timeline: ReturnType<typeof monitorTimeline>, metric: HostMetric) {
  const values = timeline.map(point => ({ at: point.at, value: metric === 'disk' ? point.storage.percent : point[metric] }));
  return values.some(point => point.value !== null)
    ? <MetricSparkline values={values} percentage={metric !== 'network'} /> : null;
}

function BrokerMetricRow({ broker, history, range }: { broker: Broker; history: MonitorHistory; range: TimeRange }) {
  const { t } = useTranslation();
  const system = summarizeHostMetrics([broker]);
  const timeline = monitorTimeline(history, [broker.id], range);
  const disk = brokerDisk(broker);
  return <section className="brokers-metric-row" aria-label={t('brokersPage.brokerTitle', { id: broker.id })}>
    <h3>{t('brokersPage.brokerTitle', { id: broker.id })}<span>{broker.address}</span></h3>
    <div className="brokers-metrics">
      {hostMetrics.map(metric => <MetricCard key={metric} metric={metric}
        value={metric === 'disk' ? null : system[metric]}
        diskVolume={metric === 'disk' ? disk : undefined}
        diskSource={metric === 'disk' ? disk?.source : undefined}
        trend={metric === 'disk' && disk?.source === 'peakDisk' ? null : metricTrend(timeline, metric)} />)}
    </div>
  </section>;
}

export function BrokerMetrics({ brokers, stale, history, range }: { brokers: Broker[]; stale: boolean; history: MonitorHistory; range: TimeRange }) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const system = summarizeHostMetrics(brokers);
  const timeline = monitorTimeline(history, brokers.map(broker => broker.id), range);
  const kafkaDisks = brokers.map(broker => diskCapacity([broker])).filter(row => row.percent !== null);
  const peakDisk = system.storage.percent === null ? fullestBrokerDisk(brokers) : null;
  const diskVolume = system.storage.percent === null ? peakDisk : system.storage;
  const disk = system.storage.percent !== null ? system.storage : {
    percent: peakDisk?.percent ?? null,
    covered: kafkaDisks.length,
  };
  const lastSnapshot = useRef<Broker[]>();
  const previousCoverage = useRef<string>();
  const coverage = (system.storage.percent === null ? "kafka:" : "ssh:") + brokers.filter(broker => diskCapacity([broker]).percent !== null).map(broker => broker.id).join(',');
  const [diskSamples, setDiskSamples] = useState<number[]>([]);
  useEffect(() => {
    if (stale || lastSnapshot.current === brokers) return;
    lastSnapshot.current = brokers;
    const percent = system.storage.percent === null ? disk.percent : null;
    const sameCoverage = previousCoverage.current === coverage;
    previousCoverage.current = coverage;
    setDiskSamples(samples => percent === null ? [] : [...(sameCoverage ? samples.slice(-23) : []), percent]);
  }, [brokers, coverage, disk.percent, stale, system.storage.percent]);
  const delta = diskSamples.length < 2 ? 0 : Number((diskSamples.at(-1)! - diskSamples.at(-2)!).toFixed(1));
  const deltaLabel = new Intl.NumberFormat(i18n.language, { signDisplay: 'always', maximumFractionDigits: 1 }).format(delta);
  const diskPoints = diskSamples.map((percent, index) => ({
    x: diskSamples.length === 1 ? 50 : 100 * index / (diskSamples.length - 1),
    y: 33 - percent * .3,
  }));
  const diskTrend = system.storage.percent !== null ? metricTrend(timeline, 'disk')
    : disk.percent !== null && diskPoints.length > 0 ? <div className="brokers-metric-trend">
      <svg className="brokers-metric-sparkline" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
        {diskPoints.length === 1 ? <circle cx={diskPoints[0].x} cy={diskPoints[0].y} r="1.5" />
          : <polyline points={diskPoints.map(({ x, y }) => x + ',' + y).join(' ')} />}
      </svg>
      {!stale && delta !== 0 && <small className="brokers-metric-delta" data-increase={delta > 0} title={t('brokersPage.diskDeltaHint')}>
        <span aria-hidden="true">{delta > 0 ? '▲' : '▼'}</span> {t('brokersPage.diskDelta', { value: deltaLabel })}
      </small>}
    </div> : null;
  return <BrokerPanel title={t(expanded ? 'brokersPage.metricsExpanded' : 'brokersPage.metricsTotal')}
    description={t('brokersPage.metricsInfo')} icon={<FiCpu aria-hidden />} onFullscreenChange={setExpanded}>
      {expanded && <h3 className="brokers-metrics-total">{t('brokersPage.metricsTotal')}</h3>}
      <div className="brokers-metrics">
        {hostMetrics.map(metric => {
          const covered = metric === 'disk' ? disk.covered : system.coverage[metric];
          return <MetricCard key={metric} metric={metric} value={metric === 'disk' ? null : system[metric]}
            diskVolume={metric === 'disk' ? diskVolume : undefined}
            diskSource={metric === 'disk' && disk.percent !== null
              ? system.storage.percent === null ? 'peakDisk' : 'filesystemUsage' : undefined}
            trend={metric === 'disk' ? diskTrend : metricTrend(timeline, metric)}
            coverage={metric === 'disk' && peakDisk
              ? <small>{t('brokersPage.peakStorage')} · {t('brokersPage.brokerTitle', { id: peakDisk.id })}</small>
              : covered > 0 && <small>{t('brokersPage.coverage', { covered, total: brokers.length })}</small>} />;
        })}
      </div>
      {expanded && brokers.map(broker => <BrokerMetricRow key={broker.id} broker={broker} history={history} range={range} />)}
  </BrokerPanel>;
}

export function BrokerLatency({samples=[]}: {samples?: JmxSample[]}) {
  const { t, i18n } = useTranslation();
  const points=jmxBuckets(samples);
  const available=points.some(p=>p.produce!==null || p.fetch!==null);
  return <BrokerPanel title={t('brokersPage.latency')} description={t('jmx.maxLatency')} icon={<FiActivity aria-hidden />}>
    {available ? <ResponsiveContainer width="100%" height={190}><LineChart data={points}>
      <XAxis dataKey="timestamp" type="number" domain={['dataMin','dataMax']} tickFormatter={n=>new Date(n).toLocaleTimeString(i18n.language)} />
      <YAxis unit=" ms" /><Tooltip labelFormatter={n=>new Date(Number(n)).toLocaleString(i18n.language)} /><Legend />
      <Line dataKey="produce" name="Produce p95 · max" stroke="var(--accent-color)" dot={false} isAnimationActive={false} />
      <Line dataKey="fetch" name="FetchConsumer p95 · max" stroke="var(--chart-purple, #997bdc)" dot={false} isAnimationActive={false} />
    </LineChart></ResponsiveContainer> :
    <div className="brokers-latency-empty">
      <p>{t('jmx.noSamples')}</p>
      <span>Produce p95 · Fetch p95</span>
    </div>}
  </BrokerPanel>;
}
import { LineChart, Line, Tooltip, XAxis, YAxis, ResponsiveContainer, Legend } from 'recharts';
import { jmxBuckets, type JmxSample } from '../jmx';
