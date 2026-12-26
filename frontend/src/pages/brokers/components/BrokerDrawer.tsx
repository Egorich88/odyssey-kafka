import { summaryText } from '../../historical';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FiCopy, FiServer, FiX } from 'react-icons/fi';
import BrokerResourceRing from '../../overview/components/BrokerResourceRing';
import { controllerRole } from '../../overview/controllerRole';
import { useBrokerDetails } from '../hooks';
import type { BrokerProfile } from '../services';
import type { Broker, BrokerSnapshot } from '../types';
import { brokerDisk, formatDiskGB, formatDiskVolume } from '../hostMetrics';
import { monitorTimeline, type MonitorHistory } from '../monitorHistory';
import type { TimeRange } from '../../../components/page-header/types';
import PanelInfo from '../../../components/common/PanelInfo';
import type { useJmxAvailability } from '../jmx';
import { MetricSparkline, SourceCoverage } from './BrokerAnalytics';
import { PartitionTable, PendingActions } from './BrokerInventory';
import { formatKafkaUptime, kafkaUptime, kafkaVersion } from '../../../utils/kafkaProcess';

function isBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const startedOnBackdrop = useRef(false);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={dialog} className="brokers-drawer" aria-label={title}
    onPointerDown={event => { startedOnBackdrop.current = isBackdrop(event); }}
    onClick={event => {
      if (startedOnBackdrop.current && isBackdrop(event)) onClose();
      startedOnBackdrop.current = false;
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="brokers-drawer-header"><div><h2><FiServer aria-hidden />{title}</h2>{subtitle}</div>
      <button type="button" onClick={onClose} aria-label={t('brokersPage.close')} autoFocus><FiX aria-hidden /></button>
    </div>
    {children}
  </dialog>;
}

export function BrokerDrawer({ sshConfigured, jmxAvailability, stale = false, snapshot, broker, profile, history, jmx = [], range, onClose }: {
  sshConfigured?: boolean; jmxAvailability?: ReturnType<typeof useJmxAvailability>;
  stale?: boolean; snapshot: BrokerSnapshot; broker: Broker; profile: BrokerProfile; history: MonitorHistory; jmx?: JmxSample[]; range: TimeRange; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<'overview' | 'metrics' | 'partitions' | 'config'>('overview');
  const [copied, setCopied] = useState<boolean>();
  const { events, config } = useBrokerDetails(profile, broker, tab);
  const role = controllerRole(broker.id, snapshot);
  const disk = brokerDisk(broker);
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const noData = t('brokersPage.na');
  const version = kafkaVersion(broker);
  const process = broker.hostMetrics?.process;
  const uptime = kafkaUptime(broker);
  const assign = snapshot.assignments?.filter(row => row.replicas?.includes(broker.id));
  return <Drawer title={t('brokersPage.brokerTitle', { id: broker.id })} onClose={onClose}
    subtitle={<span className="brokers-status" data-status={broker.brokerStatus}>{t(`brokersPage.${broker.brokerStatus}`)}</span>}>
    <nav className="brokers-toolbar brokers-drawer-tabs" aria-label={t('brokersPage.details')}>
      {(['overview', 'metrics', 'partitions', 'config'] as const).map(value => <button type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{t(`brokersPage.${value === 'metrics' ? 'history' : value}`)}</button>)}
    </nav>
    {tab === 'overview' && <>
      <section className="brokers-drawer-section">
      <h3>{t('brokersPage.mainInfo')}</h3>
      <dl className="brokers-detail-fields">
        <div><dt>{t('brokersPage.address')}</dt><dd>{broker.address} <button type="button" aria-label={t('brokersPage.copy')}
          onClick={() => void Promise.resolve().then(() => navigator.clipboard.writeText(broker.address)).then(() => setCopied(true), () => setCopied(false))}><FiCopy aria-hidden /></button></dd></div>
        <div><dt>{t('brokersPage.controller')}</dt><dd>{role ? <span className="brokers-role-pill">{t(`brokersPage.${role}`)}</span> : noData}</dd></div>
        <div><dt>{t('brokersPage.rack')}</dt><dd>{broker.rack || noData}</dd></div>
        <div><dt>{t('brokersPage.version')}</dt><dd>{/^\d+\.\d+/.test(version) ? version : noData}</dd></div>
        <div><dt>{t('brokersPage.uptime')}</dt><dd title={uptime !== undefined && process?.started_at ? new Date(process.started_at * 1000).toLocaleString(i18n.language) : undefined}>{uptime === undefined ? noData : formatKafkaUptime(uptime, i18n.language)}</dd></div>
        <div><dt>{t('monitoring.startedAt')}</dt><dd>{uptime !== undefined && process?.started_at
          ? new Date(process.started_at * 1000).toLocaleString(i18n.language) : noData}</dd></div>
      </dl>
      {copied !== undefined && <small role="status">{t(copied ? 'brokersPage.copied' : 'brokersPage.copyFailed')}</small>}
      <h3>{t('brokersPage.currentLoad')} <PanelInfo title={t('brokersPage.currentLoad')} description={t('brokerMetrics.sshInfo')} /></h3>
      <div className="brokers-detail-rings">
        {(['cpu', 'memory', 'disk'] as const).map(metric => {
          const value = metric === 'disk' ? disk?.percent ?? null : metric === 'cpu' ? broker.cpu ?? null : broker.memory != null && broker.memoryTotal && broker.memoryTotal > 0 ? 100 * broker.memory / broker.memoryTotal : null;
          const label = value === null ? noData : `${number.format(value)}%`;
          return <div key={metric} title={value === null ? t('brokersPage.missing') : metric === 'disk' && disk
            ? [t('monitoring.' + disk.source), formatDiskVolume(disk, number),
              ...(disk.available === null ? [] : [t('monitoring.diskAvailableGB', { size: formatDiskGB(disk.available, number) })])].join(' · ')
            : label}>
            <svg viewBox="0 0 100 100" aria-hidden="true"><BrokerResourceRing metric={metric} value={value} center={50} radius={42} strokeWidth={9} /></svg>
            <div><strong>{label}</strong><small>{t(`brokersPage.${metric}`)}</small></div>
            <small>{metric === 'disk' && disk ? formatDiskVolume(disk, number) : absoluteLoad(metric, value, broker.hostMetrics, number) ?? noData}</small>
          </div>;
        })}
      </div>
      </section>
      <section className="brokers-drawer-section">
      <h3>{t('brokersPage.actions')}</h3>
      <PendingActions broker />
      </section>
      <section className="brokers-drawer-section">
      <h3>{t('brokersPage.events')}</h3>
      {events?.length ? <ul className="brokers-event-list">{events.slice(0, 40).map((event, index) =>
        <li key={`${event.timestamp}:${index}`}><time dateTime={new Date(event.timestamp).toISOString()}>{new Date(event.timestamp).toLocaleString(i18n.language)}</time>
          <span>{event.messageKey ? String(t(`clusterEvent.${event.messageKey}`, { defaultValue: event.message, ...Object.fromEntries((event.messageArgs ?? []).map((arg, i) => [`v${i}`, arg])) })) : event.message}</span>
        </li>)}</ul> : <p className="brokers-empty">{t(events === undefined ? 'brokersPage.loading' : events === null ? 'brokersPage.missing' : 'brokersPage.noEvents')}</p>}
      </section>
    </>}
    {tab === 'metrics' && <><BrokerHistory sshConfigured={sshConfigured} sshAvailable={stale ? false : Boolean(broker.hostMetrics?.hostId)} snapshotDisk={stale || range.type === 'absolute' ? null : disk} brokerId={broker.id} history={history} range={range} /><JmxMetrics configured={jmxAvailability?.configured} status={stale ? undefined : jmxAvailability?.statuses[broker.id]} brokerId={broker.id} samples={jmx} kafkaVersion={/^\d+\.\d+/.test(version) ? version : undefined} /></>}
    {tab === 'partitions' && <PartitionTable rows={assign} partial={snapshot.assignmentsPartial} />}
    {tab === 'config' && (config && Object.keys(config).length
      ? <dl className="brokers-detail-fields">{Object.entries<string>(config).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      : <p className="brokers-empty">{t(config === undefined ? 'brokersPage.loading' : 'brokersPage.configUnavailable')}</p>)}
  </Drawer>;
}

function absoluteLoad(metric: string, value: number | null, host: Broker['hostMetrics'], format: Intl.NumberFormat) {
  if (metric === 'cpu' && value != null && host?.logicalCpus && host.logicalCpus > 0) {
    return format.format(value * host.logicalCpus / 100) + ' / ' + format.format(host.logicalCpus) + ' vCPU';
  }
  if (metric === 'memory' && host?.ramUsed != null && host.ramTotal && host.ramTotal > 0) {
    return formatDiskVolume({ used: host.ramUsed / 2 ** 30, total: host.ramTotal / 2 ** 30 }, format);
  }
  return null;
}

export function BrokerHistory({ brokerId, history, range, snapshotDisk, sshConfigured, sshAvailable }: {
  brokerId: number; history: MonitorHistory; range: TimeRange; snapshotDisk: ReturnType<typeof brokerDisk>;
  sshConfigured?: boolean; sshAvailable?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const timeline = monitorTimeline(history, [brokerId], range);
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const diskFormat = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const na = t('brokersPage.na');
  const diskPeak = timeline.reduce<typeof timeline[number] | undefined>((best,p) =>
    (p.host?.statistics?.disk?.max ?? -1) > (best?.host?.statistics?.disk?.max ?? -1) ? p : best, undefined);
  const diskSample = timeline.findLast(point => point.storage.percent !== null);
  const disk = diskSample?.storage ?? snapshotDisk;
  const network = (['networkIn', 'networkOut'] as const).map(metric => ({
    metric, value: timeline.findLast(point => point[metric] !== null)?.[metric],
    points: timeline.map(point => ({ at: point.at, value: point[metric], hint:summaryText(point.host?.statistics?.[metric === 'networkIn' ? 'rx' : 'tx'],1/2**20) })),
  }));
  const networkMax = timeline.reduce((max, point) => Math.max(max, point.networkIn ?? 0, point.networkOut ?? 0), 1);
  const updated = timeline.findLast(point => [point.cpu, point.memory, point.networkIn, point.networkOut, point.storage.percent].some(value => value != null));
  return <details open className="brokers-drawer-section">
    <summary className="broker-metric-summary">{t('brokersPage.infrastructure')}
      <PanelInfo title={t('brokersPage.infrastructure')} description={t('brokerMetrics.sshInfo')} />
      <SourceCoverage name="SSH" count={sshAvailable ? 1 : 0} total={1} configured={sshConfigured} />
    </summary>
    <div className="broker-history-grid">
      {(['cpu', 'memory'] as const).map(metric => {
        const last = timeline.findLast(point => point[metric] !== null);
        const value = last?.[metric] ?? null;
        return <section key={metric} data-metric={metric}>
          <h4>{t('brokersPage.' + metric)}</h4>
          <strong>{value == null ? na : format.format(value) + '%'}</strong>
          <small>{absoluteLoad(metric, value, last?.host, format) ?? na}</small>
          {last && <MetricSparkline area percentage values={timeline.map(point => ({ at: point.at, value: point[metric], stat: point.host?.statistics?.[metric] }))} />}
        </section>;
      })}
      <section className="broker-history-wide" data-metric="disk" title={summaryText(diskPeak?.host?.statistics?.disk) || undefined}>
        <h4>{t('brokersPage.disk')}</h4>
        <strong>{disk?.percent != null ? formatDiskVolume(disk, diskFormat) + ' · ' + diskFormat.format(disk.percent) + '%' : na}</strong>
        {disk?.percent != null && <span className="brokers-disk-meter" aria-hidden="true"><span style={{ width: Math.min(100, Math.max(0, disk.percent)) + '%' }} /></span>}
        {disk && !diskSample && snapshotDisk && <small>{t('monitoring.' + snapshotDisk.source)}</small>}
      </section>
      <section className="broker-history-wide">
        <h4>{t('brokersPage.network')}</h4>
        <div className="broker-network-values">{network.map(({ metric, value }) =>
          <div key={metric} data-metric={metric}><small>{t('monitoring.' + metric)}</small>
            <strong>{value == null ? na : format.format(value) + ' MiB/s'}</strong></div>)}</div>
        {network.some(series => series.value != null) && <div className="broker-network-chart">
          {network.map(({ metric, points }) => <div data-metric={metric} key={metric}>
            <MetricSparkline percentage={false} ceiling={networkMax} values={points} />
          </div>)}
        </div>}
      </section>
    </div>
    {updated && <small className="broker-history-updated">SSH · {t('brokerMetrics.updated', { time: new Date(updated.at).toLocaleString(i18n.language) })}</small>}
  </details>;
}
import JmxMetrics from './JmxMetrics';
import type { JmxSample } from '../jmx';
