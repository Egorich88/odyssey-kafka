import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FiLayers } from 'react-icons/fi';
import PanelInfo from '../../../components/common/PanelInfo';
import { brokerKRaftRole } from '../../overview/controllerRole';
import type { Broker, BrokerSnapshot, PartitionAssignment, TopicDistribution } from '../types';
import { BrokerPanel } from './BrokerAnalytics';
import { brokerDisk, formatDiskVolume } from '../hostMetrics';

export function PendingActions({ broker = false }: { broker?: boolean }) {
  const { t } = useTranslation();
  return <div className="brokers-actions">
    {(broker ? ['restart', 'editConfig', 'rebalance', 'elect', 'logs'] : ['rebalance', 'elect']).map(action =>
      <button type="button" aria-disabled="true" key={action} title={t('brokersPage.actionUnavailable')}>{t(`brokersPage.${action}`)}</button>
    )}
    <small>{t('brokersPage.actionUnavailable')}</small>
  </div>;
}

export function BrokerInventory({ snapshot, brokers, topics, urpByBroker, selected, onBroker, onTopic }: {
  snapshot: BrokerSnapshot; brokers: Broker[]; topics: TopicDistribution[]; urpByBroker: Map<number, number>;
  selected?: number; onBroker: (broker: Broker) => void; onTopic: (topic: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<'brokers' | 'topics'>('brokers');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [rack, setRack] = useState('');
  const [sort, setSort] = useState('id');
  const [page, setPage] = useState(0);
  const noData = t('brokersPage.na');
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const percent = (value?: number | null) => value != null && Number.isFinite(value) ? number.format(value) + '%' : noData;
  const available = Boolean(snapshot.assignments && !snapshot.assignmentsPartial);
  const countsAvailable = Boolean(snapshot.brokerCountsComplete);
  const racks = [...new Set(brokers.flatMap(broker => broker.rack ? [broker.rack] : []))].sort();
  const term = query.trim().toLowerCase();
  const brokerRows = brokers.filter(broker =>
    (!status || broker.brokerStatus === status) && (!rack || broker.rack === rack) &&
    [String(broker.id), broker.address, broker.rack ?? ''].some(value => value.toLowerCase().includes(term))
  ).sort((a, b) => (sort === 'leaders' && countsAvailable ? b.leaderCount - a.leaderCount :
      sort === 'replicas' && countsAvailable ? b.replicaCount - a.replicaCount : 0) || a.id - b.id);
  const topicRows = topics.filter(topic => topic.name.toLowerCase().includes(term));
  const rowCount = view === 'brokers' ? brokerRows.length : topicRows.length;
  const pageCount = Math.max(1, Math.ceil(rowCount / 40));
  const index = Math.min(page, pageCount - 1);
  const start = index * 40;
  return <BrokerPanel title={t('brokersPage.inventory')} description={t('brokersPage.inventoryInfo')} icon={<FiLayers aria-hidden />}
    controls={<div className="brokers-toolbar brokers-heading-controls">
      {(['brokers', 'topics'] as const).map(mode => <button type="button" key={mode} aria-pressed={view === mode} onClick={() => { setView(mode); setPage(0); }}>{t(`brokersPage.${mode}`)}</button>)}
      <input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} placeholder={t('brokersPage.search')} aria-label={t('brokersPage.search')} />
      {view === 'brokers' && <>
        <select aria-label={t('brokersPage.status')} value={status} onChange={event => { setStatus(event.target.value); setPage(0); }}>
          <option value="">{t('brokersPage.allStatuses')}</option>
          {['online', 'offline', 'unknown'].map(value => <option key={value} value={value}>{t(`brokersPage.${value}`)}</option>)}
        </select>
        {racks.length > 0 && <select aria-label={t('brokersPage.rack')} value={rack} onChange={event => { setRack(event.target.value); setPage(0); }}>
          <option value="">{t('brokersPage.allRacks')}</option>
          {racks.map(value => <option key={value}>{value}</option>)}
        </select>}
        <select aria-label={t('brokersPage.sort')} value={sort} onChange={event => { setSort(event.target.value); setPage(0); }}>
          <option value="id">ID ↑</option>
          {['leaders', 'replicas'].map(value => <option key={value} value={value} disabled={!countsAvailable}>{t(`brokersPage.${value}`)} ↓</option>)}
        </select>
      </>}
    </div>}>
    <div className="brokers-inventory-body">
    {snapshot.assignmentsPartial && <p className="brokers-empty" role="status">{t('brokersPage.partial')}</p>}
    {view === 'topics' && <PendingActions />}
    <div className="brokers-table-scroll" tabIndex={0} aria-label={t('brokersPage.inventory')}>
      {view === 'brokers' ? <table>
        <thead><tr>
          <th scope="col">ID</th>
          {['address', 'status', 'kraftRole', 'cpu', 'memory', 'disk'].map(key => <th scope="col" key={key}>{t(`brokersPage.${key}`)}</th>)}
          <th scope="col"><div className="brokers-table-heading-with-info">{t('brokersPage.rack')}
            <PanelInfo title={t('brokersPage.rack')} description={t('brokersPage.rackInfo')} />
          </div></th>
          {['leaders', 'replicas', 'isr', 'urp'].map(key => <th scope="col" key={key}>{t(`brokersPage.${key}`)}</th>)}
        </tr></thead>
        <tbody>{brokerRows.slice(start, start + 40).map(broker => {
          const role = brokerKRaftRole(broker.id, snapshot);
          const disk = brokerDisk(broker);
          const memory = broker.memory != null && broker.memoryTotal && broker.memoryTotal > 0
            ? 100 * broker.memory / broker.memoryTotal : null;
          return <tr key={broker.id} className="brokers-selectable-row" data-selected={selected === broker.id} onClick={event => {
            if ((event.target as Element).closest('button')) return;
            if (window.getSelection()?.toString()) return;
            event.currentTarget.querySelector('button')?.focus();
            onBroker(broker);
          }}>
            <th scope="row"><button type="button" onClick={() => onBroker(broker)}>{t('brokersPage.brokerNumber', { id: broker.id })}</button></th>
            <td>{broker.address}</td><td><span className="brokers-status" data-status={broker.brokerStatus}>{t(`brokersPage.${broker.brokerStatus}`)}</span></td>
            <td>{role ? t(`brokersPage.${role}`) : noData}</td>
            <td>{percent(broker.cpu)}</td><td>{percent(memory)}</td>
            <td title={disk ? t('monitoring.' + disk.source) : undefined}>
              {disk ? formatDiskVolume(disk, number) : noData}
            </td>
            <td>{broker.rack || '—'}</td>
            <td>{countsAvailable ? broker.leaderCount : noData}</td><td>{countsAvailable ? broker.replicaCount : noData}</td><td>{countsAvailable ? broker.isrCount : noData}</td>
            <td>{available ? urpByBroker.get(broker.id) ?? 0 : noData}</td>
          </tr>;
        })}</tbody>
      </table> : <table>
        <thead><tr>
          {['topic', 'partitions', 'factor', 'leaderAllocation', 'isr', 'replication'].map(key => <th scope="col" key={key}>{t(`brokersPage.${key}`)}</th>)}
          <th scope="col"><div className="brokers-table-heading-with-info">{t('brokersPage.balance')}
            <PanelInfo title={t('brokersPage.balance')} description={t('brokersPage.balanceInfo')} />
          </div></th>
        </tr></thead>
        <tbody>{topicRows.slice(start, start + 40).map(topic => {
          const balanceKnown = available && topic.withoutLeader === 0 && topic.replicas > 0;
          const balanced = topic.leaderSpread <= 1;
          return <tr key={topic.name}>
            <th scope="row"><button type="button" onClick={() => onTopic(topic.name)}>{topic.name}</button></th>
            <td>{topic.partitions}</td><td>{topic.factors.join(', ') || noData}</td>
            <td>{topic.leaders.map(([id, count]) => `${t('brokersPage.brokerNumber', { id })}: ${count}`).join(' · ') || noData}</td>
            <td>{topic.inSync} / {topic.replicas}</td>
            <td>{!available ? noData : t('brokersPage.replicationCounts', { urp: topic.underReplicated, offline: topic.withoutLeader })}</td>
            <td>{balanceKnown ? <span className="brokers-status" data-status={balanced ? 'online' : 'skewed'}
              title={t('brokersPage.balanceSpread', { count: topic.leaderSpread })}>
              {t(balanced ? 'brokersPage.balanced' : 'brokersPage.skewed')}
            </span> : noData}</td>
          </tr>;
        })}</tbody>
      </table>}
    </div>
    {rowCount === 0 && <p className="brokers-empty">{t(view === 'topics' && !snapshot.assignments ? 'brokersPage.missing' : 'brokersPage.noResults')}</p>}
    {pageCount > 1 && <div className="brokers-toolbar brokers-pagination">
      <button type="button" disabled={index === 0} onClick={() => setPage(index - 1)}>{t('brokersPage.previous')}</button>
      <span>{index + 1} / {pageCount}</span>
      <button type="button" disabled={index + 1 === pageCount} onClick={() => setPage(index + 1)}>{t('brokersPage.next')}</button>
    </div>}
    </div>
  </BrokerPanel>;
}

export function PartitionTable({ rows, partial }: { rows: PartitionAssignment[] | undefined; partial?: boolean }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil((rows?.length ?? 0) / 40));
  const index = Math.min(page, pageCount - 1);
  if (!rows) return <p className="brokers-empty">{t('brokersPage.missing')}</p>;
  return <>
    {partial && <p className="brokers-empty">{t('brokersPage.partial')}</p>}
    {rows.length ? <div className="brokers-table-scroll" tabIndex={0} aria-label={t('brokersPage.partitions')}>
      <table>
        <thead><tr><th scope="col">{t('brokersPage.topic')}</th><th scope="col">ID</th>{['leader', 'replicas', 'isr'].map(key => <th key={key} scope="col">{t(`brokersPage.${key}`)}</th>)}</tr></thead>
        <tbody>{rows.slice(index * 40, index * 40 + 40).map(row => <tr key={JSON.stringify([row.topic, row.id])}>
          <td>{row.topic}</td><td>{row.id}</td><td>{row.leader ?? t('brokersPage.na')}</td><td>{row.replicas?.join(', ') || '—'}</td><td>{row.isr?.join(', ') || '—'}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="brokers-empty">{t('brokersPage.noResults')}</p>}
    {pageCount > 1 && <div className="brokers-toolbar">
      <button type="button" disabled={index === 0} onClick={() => setPage(index - 1)}>{t('brokersPage.previous')}</button>
      <span>{index + 1} / {pageCount}</span>
      <button type="button" disabled={index + 1 === pageCount} onClick={() => setPage(index + 1)}>{t('brokersPage.next')}</button>
    </div>}
  </>;
}
