import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FiCopy, FiServer, FiX } from 'react-icons/fi';
import BrokerResourceRing from '../../overview/components/BrokerResourceRing';
import { controllerRole } from '../../overview/controllerRole';
import { useBrokerDetails } from '../hooks';
import type { BrokerProfile } from '../services';
import type { Broker, BrokerSnapshot } from '../types';
import { diskCapacity } from '../utils';
import { PartitionTable, PendingActions } from './BrokerInventory';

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

export function BrokerDrawer({ snapshot, broker, profile, onClose }: {
  snapshot: BrokerSnapshot; broker: Broker; profile: BrokerProfile; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<'overview' | 'metrics' | 'partitions' | 'config'>('overview');
  const [copied, setCopied] = useState<boolean>();
  const { events, config } = useBrokerDetails(profile, broker, tab);
  const role = controllerRole(broker.id, snapshot);
  const usage = diskCapacity([broker]);
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const noData = t('brokersPage.na');
  const version = broker.version && /^\d+\.\d+/.test(broker.version) ? broker.version : noData;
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
        <div><dt>{t('brokersPage.version')}</dt><dd>{version}</dd></div>
        <div><dt>{t('brokersPage.uptime')}</dt><dd>{noData}</dd></div>
      </dl>
      {copied !== undefined && <small role="status">{t(copied ? 'brokersPage.copied' : 'brokersPage.copyFailed')}</small>}
      <h3>{t('brokersPage.currentLoad')}</h3>
      <div className="brokers-detail-rings">
        {(['cpu', 'memory', 'disk'] as const).map(metric => {
          const value = metric === 'disk' ? usage.percent : null;
          const label = value === null ? noData : `${number.format(value)}%`;
          return <div key={metric} title={value === null ? t('brokersPage.missing') : `${number.format(usage.used)} / ${number.format(usage.total)} GiB`}>
            <svg viewBox="0 0 100 100" aria-hidden="true"><BrokerResourceRing metric={metric} value={value} center={50} radius={42} strokeWidth={9} /></svg>
            <div><strong>{label}</strong><small>{t(`brokersPage.${metric}`)}</small></div>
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
    {tab === 'metrics' && <p className="brokers-empty">{t('brokersPage.noHistory')}</p>}
    {tab === 'partitions' && <PartitionTable rows={assign} partial={snapshot.assignmentsPartial} />}
    {tab === 'config' && (config && Object.keys(config).length
      ? <dl className="brokers-detail-fields">{Object.entries<string>(config).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      : <p className="brokers-empty">{t(config === undefined ? 'brokersPage.loading' : 'brokersPage.configUnavailable')}</p>)}
  </Drawer>;
}
