import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FiActivity, FiBarChart2, FiCpu, FiHardDrive, FiServer } from 'react-icons/fi';
import { LuCrown, LuMemoryStick } from 'react-icons/lu';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PanelInfo from '../../../components/common/PanelInfo';
import { controllerRole } from '../../overview/controllerRole';
import PanelFullscreenButton from '../../overview/components/PanelFullscreenButton';
import type { Broker, BrokerSnapshot } from '../types';
import { diskCapacity } from '../utils';

export function BrokerPanel({ title, icon, description, children }: { title: string; icon: ReactNode; description: string; children: ReactNode }) {
  return <section className="dashboard-panel brokers-page-panel">
    <div className="panel-header"><div className="panel-title-with-info"><h2>{icon}{title}</h2><PanelInfo title={title} description={description} /></div><PanelFullscreenButton /></div>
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
  const disk = diskCapacity(brokers);
  const stats = [
    ['available', brokers.length ? `${snapshot.onlineBrokers ?? noData} / ${snapshot.brokerCount ?? brokers.length}` : noData],
    ['active', active === null ? noData : `${t('brokersPage.brokerNumber', { id: active })}${activeBroker ? '' : ` · ${t('brokersPage.controllerOnly')}`}`],
    ['leaders', snapshot.brokerCountsComplete ? snapshot.leaders ?? noData : noData],
    ['replicas', snapshot.brokerCountsComplete ? snapshot.replicasTotal ?? noData : noData],
    ['urp', snapshot.assignments && !snapshot.assignmentsPartial ? snapshot.underReplicated ?? noData : noData],
    ['storage', disk.percent === null ? noData : `${number.format(disk.used)} / ${number.format(disk.total)} GiB`],
  ] as const;
  return <dl className="brokers-summary dashboard-panel">
    {stats.map(([label, value]) => <div key={label} data-stat={label}>
      <dt>{t(`brokersPage.${label}`)}</dt><dd data-warning={label === 'urp' && typeof value === 'number' && value > 0}>
        {label === 'active' && active !== null && <LuCrown className="broker-controller-crown" aria-hidden />}
        {label === 'active' && activeBroker?.address ? <>
          <small className="broker-controller-number">{value}</small>
          <span className="broker-controller-address" title={activeBroker.address}>{activeBroker.address}</span>
        </> : value}
      </dd>
      {label === 'storage' && disk.percent !== null && <div className="brokers-storage-meter">
        <progress max={100} value={disk.percent} aria-label={t('brokersPage.storage')} />
        <span>{number.format(disk.percent)}%</span>
      </div>}
      {label === 'storage' && disk.covered > 0 && disk.covered < brokers.length && <small>{t('brokersPage.coverage', { covered: disk.covered, total: brokers.length })}</small>}
    </div>)}
  </dl>;
}

function PartitionBar({ x, y, width, height, fill, opacity }: {
  x?: number; y?: number; width?: number; height?: number; fill?: string; opacity?: number;
}) {
  if (x === undefined || y === undefined || !width || !height) return null;
  const depth = Math.min(6, width / 3, height);
  const right = x + width;
  const base = y + height;
  const top = `M ${x} ${y} l ${depth} ${-depth} h ${width} l ${-depth} ${depth} Z`;
  const side = `M ${right} ${y} l ${depth} ${-depth} V ${base - depth} l ${-depth} ${depth} Z`;
  return <g fill={fill} opacity={opacity}>
    <rect x={x} y={y} width={width} height={height} />
    <path d={top} />
    <path d={side} />
    <path d={top} fill="var(--text-primary)" opacity=".24" />
    <path d={side} fill="var(--panel-bg)" opacity=".38" />
  </g>;
}

export function BrokerDistribution({ brokers, available, selected, onSelect }: {
  brokers: Broker[]; available: boolean; selected?: number; onSelect: (broker: Broker) => void;
}) {
  const { t } = useTranslation();
  return <BrokerPanel title={t('brokersPage.distribution')} description={t('brokersPage.distributionInfo')} icon={<FiBarChart2 aria-hidden />}>
    {available ? <div className="brokers-chart-scroll" tabIndex={0} aria-label={t('brokersPage.distribution')}>
      <div style={{ minWidth: Math.max(290, brokers.length * 58) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={brokers} margin={{ left: -16, right: 16, top: 16 }} barGap={7} barSize={20}>
            <CartesianGrid vertical={false} stroke="var(--border-color)" strokeDasharray="2 5" />
            <XAxis dataKey="id" tickFormatter={id => `#${id}`} tick={{ fill: 'var(--text-secondary)' }} />
            <YAxis allowDecimals={false} tick={{ fill: 'var(--text-secondary)' }} />
            <Tooltip cursor={false} contentStyle={{ background: 'var(--panel-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} labelFormatter={id => `#${id}`} />
            <Legend />
            {(['leaders', 'replicas'] as const).map((series, index) =>
              <Bar key={series} name={t(`brokersPage.${series}`)} dataKey={series === 'leaders' ? 'leaderCount' : 'replicaCount'}
                shape={PartitionBar} fill={index === 0 ? 'var(--accent-color)' : 'var(--brokers-replica-color)'} isAnimationActive={false}
                onClick={entry => { if (entry.payload) onSelect(entry.payload as Broker); }}>
                {brokers.map(broker => <Cell key={broker.id} opacity={selected === undefined || selected === broker.id ? 1 : .45} />)}
              </Bar>)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div> : <p className="brokers-empty">{t('brokersPage.missing')}</p>}
  </BrokerPanel>;
}

export function BrokerMetrics({ brokers, stale }: { brokers: Broker[]; stale: boolean }) {
  const { t, i18n } = useTranslation();
  const disk = diskCapacity(brokers);
  const lastSnapshot = useRef<Broker[]>();
  const previousCoverage = useRef<string>();
  const coverage = brokers.filter(broker => diskCapacity([broker]).percent !== null).map(broker => broker.id).join(',');
  const [diskSamples, setDiskSamples] = useState<number[]>([]);
  useEffect(() => {
    if (stale || lastSnapshot.current === brokers) return;
    lastSnapshot.current = brokers;
    const percent = disk.percent;
    const sameCoverage = previousCoverage.current === coverage;
    previousCoverage.current = coverage;
    setDiskSamples(samples => percent === null ? [] : [...(sameCoverage ? samples.slice(-23) : []), percent]);
  }, [brokers, coverage, disk.percent, stale]);
  const delta = diskSamples.length < 2 ? 0 : Number((diskSamples.at(-1)! - diskSamples.at(-2)!).toFixed(1));
  const deltaLabel = new Intl.NumberFormat(i18n.language, { signDisplay: 'always', maximumFractionDigits: 1 }).format(delta);
  const diskPoints = diskSamples.map((percent, index) => ({
    x: diskSamples.length === 1 ? 50 : 100 * index / (diskSamples.length - 1),
    y: 33 - percent * .3,
  }));
  const value = disk.percent === null ? t('brokersPage.na') : `${new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(disk.percent)}%`;
  return <BrokerPanel title={t('brokersPage.metricsTotal')} description={t('brokersPage.metricsInfo')} icon={<FiCpu aria-hidden />}>
      <div className="brokers-metrics">
        {([['cpu', FiCpu], ['memory', LuMemoryStick], ['disk', FiHardDrive], ['network', FiActivity]] as const).map(([metric, Icon]) =>
          <div key={metric} data-metric={metric} title={metric === 'disk' && disk.percent !== null ? value : t('brokersPage.missing')}>
            <div className="brokers-metric-current">
              <span className="brokers-metric-icon"><Icon aria-hidden /></span>
              <div><span>{t(`brokersPage.${metric}`)}</span><strong>{metric === 'disk' ? value : t('brokersPage.na')}</strong></div>
            </div>
            {metric === 'disk' && disk.percent !== null && diskPoints.length > 0
              ? <div className="brokers-metric-trend"><svg className="brokers-metric-sparkline" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
                {diskPoints.length === 1
                  ? <circle cx={diskPoints[0].x} cy={diskPoints[0].y} r="1.5" />
                  : <polyline points={diskPoints.map(({ x, y }) => x + ',' + y).join(' ')} />}
              </svg>
                {!stale && delta !== 0 && <small className="brokers-metric-delta" data-increase={delta > 0} title={t('brokersPage.diskDeltaHint')}>
                  <span aria-hidden="true">{delta > 0 ? '▲' : '▼'}</span> {t('brokersPage.diskDelta', { value: deltaLabel })}
                </small>}
              </div>
              : <small className="brokers-metric-history">{t('brokersPage.noMetricHistory')}</small>}
            {metric === 'disk' && disk.percent !== null && <small>{t('brokersPage.coverage', { covered: disk.covered, total: brokers.length })}</small>}
          </div>)}
      </div>
  </BrokerPanel>;
}

export function BrokerLatency() {
  const { t } = useTranslation();
  return <BrokerPanel title={t('brokersPage.latency')} description={t('brokersPage.missingLatency')} icon={<FiActivity aria-hidden />}>
    <div className="brokers-latency-empty">
      <div className="brokers-latency-legend"><span>Produce p95</span><span>Fetch p95</span></div>
      <div className="brokers-latency-axis">{t('brokersPage.latencyAxis')}</div>
      <div className="brokers-latency-plot">
        <p>{t('brokersPage.missingLatency')}</p>
      </div>
      <div className="brokers-latency-time">{t('brokersPage.latencyTime')}</div>
    </div>
  </BrokerPanel>;
}
