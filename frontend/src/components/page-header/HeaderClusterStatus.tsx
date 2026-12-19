import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useDropdownPosition from '../../hooks/useDropdownPosition';
import { summarizeCertificates } from '../../pages/overview/certificateSpectrum';
import { useTranslation } from 'react-i18next';
import OdysseyTooltip from '../common/OdysseyTooltip';
import { FiCheckCircle, FiAlertCircle, FiXCircle, FiAlertTriangle, FiHelpCircle, FiChevronDown } from 'react-icons/fi';
import { SiApachekafka } from 'react-icons/si';
import { useCluster } from '../../contexts/ClusterContext';
import { useClusterHealth } from '../../contexts/ClusterHealthContext';
import { formatKafkaUptime, kafkaUptime, kafkaVersion } from '../../utils/kafkaProcess';
import type { BrokerHostMetrics } from '../../pages/brokers/types';

const STATUS_ICONS = {
  healthy: FiCheckCircle, warning: FiAlertCircle, critical: FiXCircle,
  unknown: FiAlertTriangle, none: FiAlertTriangle, loading: FiAlertTriangle, unavailable: FiXCircle,
};

interface BrokerVersionEntry {
  id: number | string;
  address: string;
  version: string;
}

interface HealthBroker extends Partial<BrokerVersionEntry> {
  online?: boolean;
  hostMetrics?: BrokerHostMetrics & { status?: string };
}

export default function HeaderClusterStatus() {
  const { t, i18n } = useTranslation();
  const { currentCluster } = useCluster();
  const { data, loading, certificates, certificatesStale, jmxAvailability } = useClusterHealth();
  const versionTooltipId = useId();
  const statusTooltipId = useId();
  const uptimeTooltipId = useId();
  const [expandedProfile, setExpandedProfile] = useState<string | null>(null);
  const profileIdentity = JSON.stringify([currentCluster?.id, currentCluster?.revision]);
  const expanded = Boolean(currentCluster && expandedProfile === profileIdentity);
  const setExpanded = (value: boolean) => setExpandedProfile(value ? profileIdentity : null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const position = useDropdownPosition(expanded, triggerRef, popupRef, true, 560, 360);
  useEffect(() => { setExpanded(false); }, [currentCluster?.id, currentCluster?.revision]);
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: MouseEvent) => {
      if (!triggerRef.current?.contains(event.target as Node) && !popupRef.current?.contains(event.target as Node)) setExpanded(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setExpanded(false); triggerRef.current?.focus(); }
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [expanded]);
  if (!currentCluster) return null;
  const label = (key: string) => t('headerCluster.' + key);
  let state: keyof typeof STATUS_ICONS = 'unknown';
  if (!currentCluster) state = 'none';
  else if (['disconnected', 'error'].includes(currentCluster.connectionStatus ?? '')) state = 'unavailable';
  else if (loading) state = 'loading';
  else if (data?.status === 'healthy' || data?.status === 'warning' || data?.status === 'critical') state = data.status;
  const StatusIcon = STATUS_ICONS[state];

  const brokers: HealthBroker[] = Array.isArray(data?.brokers) ? data.brokers : [];
  const entries: BrokerVersionEntry[] = brokers.map(broker => ({
    id: broker?.id ?? '—',
    address: broker?.address || label('addressUnknown'),
    version: kafkaVersion(broker),
  }));
  entries.sort((a, b) => {
    const id = (value: number | string) => Number.isFinite(Number(value)) ? Number(value) : Number.MAX_SAFE_INTEGER;
    return id(a.id) - id(b.id);
  });
  const isKnown = (version: string) => !!version && version.toLowerCase() !== 'unknown';
  const versions = Array.from(new Set<string>(entries.map((broker: { version: string }) => broker.version).filter(isKnown))).sort();
  const versionState = versions.length > 1 ? 'different'
    : versions.length === 1 ? entries.some((broker: { version: string }) => !isKnown(broker.version)) ? 'partial' : 'single'
    : 'unknown';
  const version = versionState === 'single' ? versions[0]
    : label(versionState === 'unknown' ? 'versionUnknown' : versionState);
  const details = entries.length ? entries.map((broker: { id: number | string; address: string; version: string }) =>
    `${label('broker')} ${broker.id} (${broker.address}): ${isKnown(broker.version) ? broker.version : label('brokerVersionUnknown')}`
  ).join('\n') : label('versionsAbsent');
  const statusTooltip = label(state + 'Description');
  const uptimes = brokers.flatMap(broker => {
    const uptime = broker.online ? kafkaUptime(broker) : undefined;
    return uptime === undefined ? [] : [uptime];
  });
  // Минимум среди брокеров имеет смысл при полном охвате и описывает их процессы.
  const shortestUptime = uptimes.length > 0 && uptimes.length === data?.brokerCount && uptimes.length === brokers.length
    ? Math.min(...uptimes) : undefined;

  const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  const total = data?.brokerCount;
  const hasBrokers = count(total) && total > 0 && brokers.length === total;
  const ratio = (value: unknown, maximum: unknown) => count(value) && count(maximum) && value <= maximum
    ? value + '/' + maximum : label('notAvailable');
  type DetailState = 'healthy' | 'warning' | 'critical' | 'unknown';
  const certificateCounts = summarizeCertificates(certificates?.certificates ?? []);
  const certificateTotal = certificates?.certificates.length ?? 0;
  const certificateKnown = Boolean(certificates?.available && certificateTotal > 0 && !certificatesStale);
  const sshCount = brokers.filter(b => b.hostMetrics?.status === 'connected').length;
  const jmxCount = brokers.filter(b => jmxAvailability?.statuses[String(b.id)] === 'connected').length;
  const rows: { key: string; value: string; state: DetailState; note?: string }[] = [
    { key: 'brokerAvailability', value: hasBrokers ? ratio(data?.onlineBrokers, total) : label('notAvailable'), state: !hasBrokers || !count(data?.onlineBrokers) ? 'unknown'
      : data.onlineBrokers === total ? 'healthy' : data?.networkProblems > 0 ? 'critical' : 'unknown' },
    { key: 'replication', value: ratio(data?.isr?.inSync, data?.isr?.total), state: !count(data?.isr?.total) || !count(data?.isr?.inSync) || data.isr.inSync > data.isr.total || (data.isr.total === 0 && data.status !== 'healthy') ? 'unknown'
      : data.offlinePartitions > 0 || data.underMinIsr > 0 ? 'critical' : data.isr.inSync < data.isr.total ? 'warning' : 'healthy' },
    { key: 'certificates', value: certificateKnown ? ratio(certificateCounts.valid, certificateTotal) : label('notAvailable'),
      state: !certificateKnown ? 'unknown' : certificateCounts.expired > 0 ? 'critical' : certificateCounts.expiring > 0 ? 'warning'
        : certificateCounts.unknown > 0 ? 'unknown' : 'healthy', note: certificatesStale ? 'staleDetails' : undefined },
    { key: 'sshCoverage', value: hasBrokers ? ratio(sshCount, total) : label('notAvailable'),
      state: !hasBrokers || sshCount === 0 ? 'unknown' : sshCount === total ? 'healthy' : 'warning' },
    { key: 'jmxCoverage', value: hasBrokers && jmxAvailability && !jmxAvailability.stale ? ratio(jmxCount, total) : label('notAvailable'),
      state: !hasBrokers || !jmxAvailability || jmxAvailability.stale || jmxCount === 0 ? 'unknown' : jmxCount === total ? 'healthy' : 'warning',
      note: jmxAvailability?.stale ? 'staleDetails' : undefined },
    { key: 'coordinators', value: label('notAvailable'), state: 'unknown', note: 'coordinatorsUnknown' },
  ];
  const reasons = [
    ['networkProblems', 'critical'], ['offlinePartitions', 'critical'], ['underMinIsr', 'critical'], ['underReplicated', 'warning'],
    ['deadGroups', 'critical'], ['rebalancingGroups', 'warning'], ['emptyGroups', 'warning'],
  ].flatMap(([key, severity]) => count(data?.[key]) && data[key] > 0
    ? [{ key, value: new Intl.NumberFormat(i18n.language).format(data[key]), state: severity as DetailState }] : []);
  // Общие пояснения дополняются по состоянию, без дублирования строк показателей.
  const contextualHints = ['monitoringOnly', ...(count(data?.underMinIsr) && data.underMinIsr > 0 ? ['underMinIsrHint'] : []), ...(data && !count(data.underMinIsr) ? ['underMinIsrUnavailable'] : []), ...(state === 'unknown' ? ['incompleteKafkaData'] : [])];
  const detailIcons = { healthy: FiCheckCircle, warning: FiAlertCircle, critical: FiXCircle, unknown: FiHelpCircle };

  return <div className="header-cluster-status" aria-live="polite">
    <button type="button" className={'header-cluster-state is-' + state} ref={triggerRef}
      aria-expanded={expanded} aria-controls={statusTooltipId} aria-haspopup="dialog"
      onClick={() => setExpanded(!expanded)}>
      <span className="header-cluster-state-icon" aria-label={statusTooltip}>
        <StatusIcon aria-hidden="true" />
      </span>
      <span className="header-cluster-state-copy">
        <strong>{label(state)}</strong>
        <small className="header-cluster-uptime" data-tooltip-id={uptimeTooltipId}>
          {shortestUptime === undefined
            ? `${label('uptimeLabel')}: ${label('notAvailable')}`
            : `${label('shortestBrokerUptime')}: ${formatKafkaUptime(shortestUptime, i18n.language)}`}
        </small>
      </span>
      <FiChevronDown className="header-cluster-chevron" aria-hidden="true" />
    </button>
    <OdysseyTooltip id={uptimeTooltipId} place="bottom" content={label(shortestUptime === undefined
      ? 'uptimeUnavailableDescription' : 'shortestBrokerUptimeDescription')} />
    {expanded && createPortal(<div id={statusTooltipId} ref={popupRef} role="dialog" aria-label={label('statusTitle')}
      className="header-health-popup" style={position}>
      {reasons.length > 0 && <><strong className="header-health-reasons-title">{label('reasons')}</strong><dl className="header-health-details header-health-reasons">
        {reasons.map(row => { const Icon = detailIcons[row.state]; return <div key={row.key} className={'is-' + row.state}>
          <dt><Icon aria-hidden="true" /><span>{label(row.key)}</span></dt><dd>{row.value}</dd>
        </div>; })}
      </dl></>}
      <div className="header-health-hints">{contextualHints.map(key =>
        <p key={key} className="header-health-monitoring-note">{label(key)}</p>)}
      </div>
      <dl className="header-health-details">
        {rows.map(row => { const Icon = detailIcons[row.state]; return <div key={row.key} className={'is-' + row.state}>
          <dt><Icon aria-hidden="true" /><span>{label(row.key)}</span></dt><dd>{row.value}</dd>
          {row.note && <small>{label(row.note)}</small>}
        </div>; })}
      </dl>
    </div>, document.body)}
    {currentCluster && <><span className={'header-cluster-version is-' + versionState} tabIndex={0}
      data-tooltip-id={versionTooltipId}
      aria-label={`${label('versionTitle')}: ${version}. ${details}`}>
      <SiApachekafka className="header-cluster-version-logo" aria-hidden="true" />
      <span>{version}</span>
      {(versionState === 'different' || versionState === 'partial') &&
        <FiAlertTriangle className="header-cluster-version-warning" aria-hidden="true" />}
    </span>
      <OdysseyTooltip id={versionTooltipId} place="bottom" clickable>
        <strong className="odyssey-tooltip-title">{label('versionsTitle')}</strong>
        <div className="odyssey-tooltip-scroll header-kafka-tooltip-scroll" tabIndex={0} role="region" aria-label={label('versionsTitle')}>
          {entries.length ? <table aria-label={label('versionsTitle')}>
            <tbody>{entries.map((broker, index) => <tr key={`${broker.id}-${broker.address}-${index}`}>
              <th scope="row"><span>{label('broker')} {broker.id}</span><small>{broker.address}</small></th>
              <td>{isKnown(broker.version) ? broker.version : label('notAvailable')}</td>
            </tr>)}</tbody>
          </table> : <span>{label('versionsAbsent')}</span>}
        </div>
      </OdysseyTooltip>
    </>}
  </div>;
}
