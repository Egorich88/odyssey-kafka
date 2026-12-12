/*
 * Copyright 2026 Egor Khomenko (Egorich88)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { brokerDisk, formatDiskGB, summarizeHostMetrics } from '../../brokers/hostMetrics';
import type { BrokerHostMetrics } from '../../brokers/types';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FiAlertTriangle, FiGitBranch, FiLayers, FiUsers, FiTrendingUp } from 'react-icons/fi';
import { LuChartNoAxesColumnIncreasing, LuCrown } from 'react-icons/lu';
import PanelInfo from '../../../components/common/PanelInfo';
import PanelFullscreenButton from './PanelFullscreenButton';
import BrokerDetails, { BrokerDetailsBoundary } from './BrokerDetails';
import BrokerResourceRing from './BrokerResourceRing';
import { BrokerIcon } from '../../../components/common/BrokerIcon';
import { controllerRole, type ControllerQuorum } from '../controllerRole';
import { fitBrokerTableViewport } from '../brokerTableViewport';
import '../styles/brokers-overview.css';

export interface Broker {
  id: number;
  address?: string;
  name?: string;
  rack?: string;
  version?: string;
  uptime?: string;
  brokerStatus?: string;
  controller?: boolean;
  cpu?: number | null;
  memory?: number | null;
  memoryTotal?: number;
  hostMetrics?: BrokerHostMetrics;
  leaderCount?: number;
  replicaCount?: number;
  isrCount?: number;
  underReplicated?: number;
  diskUsage?: number;
  diskTotal?: number;
}

export interface BrokersPanelProps {
  data?: {
    clusterId?: string;
    controllerQuorum?: ControllerQuorum;
    brokers?: Broker[];
    status?: string;
    version?: string;
    uptime?: string;
    coordinators?: number;
    leaders?: number;
    replicasTotal?: number;
    isr?: { inSync: number; total: number };
    underReplicated?: number;
  } | null;
  loading?: boolean;
}

const hasValue = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const statusOf = (broker: Broker) =>
  broker.brokerStatus === 'online' || broker.brokerStatus === 'offline' ? broker.brokerStatus : 'unknown';

export default function BrokersPanel({ data, loading = false }: BrokersPanelProps): JSX.Element {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const brokerListRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (brokerListRef.current) return fitBrokerTableViewport(brokerListRef.current);
  }, [data?.brokers, expanded, loading, i18n.language]);
  const controlsRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    const control = controlsRef.current?.querySelector('button');
    if (expanded || restoreFocus.current) control?.focus();
    restoreFocus.current = expanded;
  }, [expanded]);

  function trapFocus(event: KeyboardEvent<HTMLElement>) {
    if (!expanded || event.key !== 'Tab') return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]'
    ));
    const active = document.activeElement;
    if (!controls.length || !controls.includes(active as HTMLElement) ||
        active === (event.shiftKey ? controls[0] : controls.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }

  const label = (key: string) => t('brokerOverview.' + key);
  const unavailable = label('unavailable');
  const format = new Intl.NumberFormat(i18n?.language, { maximumFractionDigits: 1 });
  const number = (value?: number | null) => hasValue(value) ? format.format(value) : unavailable;
  const percent = (value: number | null) => value === null ? unavailable : number(Math.round(value)) + '%';
  const volume = (used: number, total: number) => number(used) + ' / ' + number(total) + ' GiB';
  const brokers = loading ? [] : data?.brokers ?? [];
  const rows = brokers.map(broker => ({ broker, disk: brokerDisk(broker) }));
  const system = summarizeHostMetrics(brokers);
  const validDisks = rows.flatMap(({ disk }) => disk ? [disk] : []);
  const peakDisk = validDisks.reduce<(typeof validDisks)[number] | undefined>((peak, disk) =>
    !peak || disk.used / disk.total > peak.used / peak.total ? disk : peak, undefined);
  const diskCoverage = system.storage.percent !== null ? system.storage.covered : validDisks.length;
  const measured = brokers.flatMap(broker => hasValue(broker.cpu) ? [{ id: broker.id, cpu: broker.cpu }] : []);
  const peak = measured.reduce<typeof measured[number] | null>((max, entry) =>
    !max || entry.cpu > max.cpu ? entry : max, null);
  const peakBroker = peak ? rows.find(({ broker }) => broker.id === peak.id) : undefined;
  const sortedRows = [...rows].sort((a, b) => {
    const rank = (broker: Broker) => broker.id === peak?.id ? 0
      : controllerRole(broker.id, data) === 'active' ? 1
      : controllerRole(broker.id, data) === 'standby' ? 2 : 3;
    return rank(a.broker) - rank(b.broker) || a.broker.id - b.broker.id;
  });
  const diskText = (disk: { used: number; total: number } | null) => disk
    ? formatDiskGB(disk.used, format) + ' / ' + formatDiskGB(disk.total, format) + ' GB'
    : unavailable;
  const metrics = [
    { key: 'cpu', value: system.cpu ?? (measured.length ? measured.reduce((sum, entry) => sum + entry.cpu, 0) / measured.length : null),
      detail: peak ? t('brokerOverview.cpuPeak', { value: percent(peak.cpu), id: peak.id }) : null },
    { key: 'memory', value: system.memory, detail: null },
    { key: 'disk', value: system.storage.percent ?? (peakDisk ? peakDisk.used / peakDisk.total * 100 : null),
      detail: null },
  ];
  const summary = [
    { key: 'leaders', icon: FiTrendingUp, value: number(data?.leaders) },
    { key: 'replicas', icon: FiLayers, value: number(data?.replicasTotal) },
    { key: 'isr', icon: FiGitBranch, value: data?.isr ? number(data.isr.inSync) + ' / ' + number(data.isr.total) : unavailable },
    { key: 'urp', icon: FiAlertTriangle, value: number(data?.underReplicated) },
    { key: 'coordinators', icon: FiUsers, value: number(data?.coordinators) },
  ];

  return (
    <section className="dashboard-panel brokers-overview-panel"
      role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined}
      aria-label={expanded ? t('brokerDetails.title') : t('brokers')} onKeyDown={trapFocus}>
      {expanded ? (
        <BrokerDetailsBoundary message={t('brokerDetails.error')}>
          <BrokerDetails data={data} loading={loading} />
        </BrokerDetailsBoundary>
      ) : <>
      <div className="panel-header">
        <div className="panel-title-with-info">
          <BrokerIcon aria-hidden="true" />
          <span>{t('brokers')}</span>
          <PanelInfo title={t('brokers')} description={label('description')} />
        </div>
      </div>
      {loading || !brokers.length ? (
        <p className="cluster-broker-empty" role="status">{label(loading ? 'loading' : 'empty')}</p>
      ) : (
        <div className="broker-overview-content">
          <div className="broker-overview-resources">
            <div className="broker-overview-gauge">
              <svg viewBox="0 0 180 180" aria-hidden="true">
                {metrics.map(({ key, value }, index) => (
                  <BrokerResourceRing key={key} metric={key as 'cpu' | 'memory' | 'disk'} value={value}
                    center={90} radius={80 - index * 17} openArc />
                ))}
              </svg>
              <div className="broker-overview-count">
                <strong>{number(brokers.length)}</strong>
                <span>{label('count')}</span>
                <small className="broker-overview-online">{t('brokerOverview.onlineCount', { count: brokers.filter(broker => statusOf(broker) === 'online').length })}</small>
              </div>
            </div>
            <dl className="broker-overview-legend">
              {metrics.map(({ key, value, detail }) => (
                <div key={key} className={'broker-metric-' + key}>
                  <dt>{label(key)}</dt>
                  <dd className="broker-overview-legend-value"><strong className={value === null ? 'is-unavailable' : undefined}>{key === 'disk' ? diskText(system.storage.percent !== null ? system.storage : peakDisk ?? null) : percent(value)}</strong></dd>
                  {key === 'disk' && <dd className="broker-overview-legend-detail"><small>{t('brokerOverview.usedAvailable')}</small></dd>}
                  {detail && <dd className="broker-overview-legend-detail"><small>{detail}</small></dd>}
                  {key === 'disk' && diskCoverage < brokers.length && (
                    <dd className="broker-overview-legend-detail">
                      <small>{t('brokerOverview.coverage', { available: diskCoverage, total: brokers.length })}</small>
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          </div>
          <div className="broker-overview-table-wrap" tabIndex={0} aria-label={t('brokers')} ref={brokerListRef}>
            <table className="broker-overview-table">
              <thead><tr>
                <th scope="col">{label('broker')}</th>
                {metrics.map(({ key }) => <th key={key} scope="col">{label(key)}</th>)}
              </tr></thead>
              <tbody>{sortedRows.map(({ broker, disk }) => {
                const status = statusOf(broker);
                const statusLabel = t('brokerStatus.' + status);
                const address = broker.address?.trim() || String(broker.id);
                const values = [hasValue(broker.cpu) ? broker.cpu : null, hasValue(broker.memory) && hasValue(broker.memoryTotal) && broker.memoryTotal > 0 ? broker.memory / broker.memoryTotal * 100 : null, disk ? disk.used / disk.total * 100 : null];
                return (
                  <tr key={broker.id}>
                    <th scope="row">
                      <span className={'broker-overview-identity broker-' + status}>
                        <i aria-hidden="true" title={statusLabel} />
                        <span title={address}>{address}</span>
                      </span>
                      <small className={'broker-' + status}>{statusLabel}</small>
                      {controllerRole(broker.id, data) && <small className="broker-controller"><LuCrown className="broker-controller-crown" aria-hidden />{label(controllerRole(broker.id, data) === 'active' ? 'controller' : 'standbyController')}</small>}
                    </th>
                    {metrics.map(({ key }, index) => {
                      const value = values[index];
                      return <td key={key} className={'broker-metric-' + key}
                        title={key === 'disk' ? (disk ? [t('monitoring.' + disk.source), volume(disk.used, disk.total),
                          ...(disk.available === null ? [] : [t('monitoring.diskAvailable', { size: number(disk.available) })])].join(' · ')
                          : t('brokerResources.diskUnavailable'))
                          : value === null && key === 'cpu' ? t('brokerResources.cpuUnavailable') : undefined}>
                        <span className={value === null ? 'broker-overview-meter is-unavailable' : 'broker-overview-meter'}>
                          {value !== null && key !== 'disk' && <span className="broker-overview-meter-track" aria-hidden="true">
                            <span style={{ width: Math.min(value, 100) + '%' }} />
                          </span>}
                          <b>{key === 'disk' ? diskText(disk) : percent(value)}</b>
                        </span>
                      </td>;
                    })}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <dl className="broker-overview-kpis">
            {summary.map(({ key, icon: Icon, value }) => (
              <div key={key}><dt><Icon aria-hidden="true" />{label(key)}<PanelInfo title={label(key)} description={t('brokerOverview.' + key + 'Info')} /></dt><dd>{value}</dd></div>
            ))}
          </dl>
        </div>
      )}
      </>}
      {!expanded && (
        <div className="broker-overview-footer">
          <span><LuChartNoAxesColumnIncreasing aria-hidden="true" />{label('peak')}</span>
          {peak && peakBroker ? (
            <span className="broker-overview-peak-values">
              <strong>{label('broker')} {peak.id}</strong>
              <span className="broker-metric-cpu">{label('cpu')}: <b>{percent(peak.cpu)}</b></span>
              <span className="broker-metric-memory">{label('memory')}: <b className={summarizeHostMetrics([peakBroker.broker]).memory === null ? 'is-unavailable' : undefined}>{percent(summarizeHostMetrics([peakBroker.broker]).memory)}</b></span>
              <span className="broker-metric-disk">{label('disk')}: <b className={peakBroker.disk ? undefined : 'is-unavailable'}>
                {diskText(peakBroker.disk)}
              </b></span>
            </span>
          ) : <strong>{unavailable}</strong>}
        </div>
      )}
      <div ref={controlsRef} className={expanded ? 'broker-details-controls' : 'broker-overview-expand'}>
        <PanelFullscreenButton expandLabel={label('expandPanel')} collapseLabel={label('collapse')}
          onFullscreenChange={setExpanded} />
      </div>
    </section>
  );
}
