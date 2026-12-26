import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCluster } from '../contexts/ClusterContext';
import { useClusterHealth } from '../contexts/ClusterHealthContext';
import { useDashboardControls } from '../contexts/DashboardControlsContext';
import { useMonitorHistory } from './brokers/monitorHistory';
import { useJmxHistory } from './brokers/jmx';
import { BrokerDistribution, BrokerLatency, BrokerMetrics, BrokerSummary } from './brokers/components/BrokerAnalytics';
import { BrokerTopology } from './brokers/components/BrokerTopology';
import { BrokerDrawer, Drawer } from './brokers/components/BrokerDrawer';
import { BrokerInventory, PartitionTable } from './brokers/components/BrokerInventory';
import type { BrokerProfile } from './brokers/services';
import type { BrokerSnapshot } from './brokers/types';
import { partitionDistribution } from './brokers/utils';
import './brokers/styles.css';

function BrokersWorkspace({ profile, snapshot, stale }: { profile: BrokerProfile; snapshot: BrokerSnapshot; stale: boolean }) {
  const { t } = useTranslation();
  const { timeRange } = useDashboardControls();
  const { history, configured: sshConfigured } = useMonitorHistory(profile, timeRange);
  const { jmxAvailability } = useClusterHealth();
  const jmx = useJmxHistory(profile, timeRange, snapshot);
  const [selection, setSelection] = useState<{ brokerId: number } | { topic: string } | null>(null);
  const brokers = useMemo(() => [...(snapshot.brokers ?? [])].sort((a, b) => a.id - b.id), [snapshot.brokers]);
  const { topics, urpByBroker } = useMemo(() => partitionDistribution(snapshot.assignments ?? []), [snapshot.assignments]);
  const brokerId = selection && 'brokerId' in selection ? selection.brokerId : undefined;
  const topic = selection && 'topic' in selection ? selection.topic : null;
  const broker = brokers.find(row => row.id === brokerId);
  const selectBroker = ({ id }: { id: number }) => {
    setSelection({ brokerId: id });
  };
  const close = () => setSelection(null);
  return <div className="brokers-page">
    {stale && <p className="brokers-stale" role="status">{t('brokersPage.stale')}</p>}
    <BrokerSummary snapshot={snapshot} brokers={brokers} />
    <div className="brokers-page-grid">
      <div className="brokers-page-column brokers-page-column--inventory">
        <BrokerTopology samples={stale || timeRange.type !== 'relative' ? undefined : jmx} snapshot={snapshot} brokers={brokers} urpByBroker={urpByBroker} selected={brokerId} onSelect={selectBroker} />
        <BrokerInventory snapshot={snapshot} brokers={brokers} topics={topics} urpByBroker={urpByBroker} selected={brokerId}
          onBroker={selectBroker} onTopic={name => setSelection({ topic: name })} />
      </div>
      <div className="brokers-page-column brokers-page-column--metrics">
        <BrokerMetrics history={history} range={timeRange} sshPending={sshConfigured === true && !Object.values(history).some(points => points.length > 0)} sshConfigured={sshConfigured} jmxAvailability={jmxAvailability} samples={jmx} brokers={brokers} stale={stale} />
        <BrokerLatency samples={jmx} />
        <BrokerDistribution brokers={brokers} available={Boolean(snapshot.brokerCountsComplete)} selected={brokerId} onSelect={selectBroker} />
      </div>
    </div>
    {broker && <BrokerDrawer stale={stale} sshConfigured={sshConfigured} jmxAvailability={jmxAvailability} key={broker.id} snapshot={snapshot} broker={broker} profile={profile}
      history={history} jmx={jmx} range={timeRange} onClose={close} />}
    {topic && <Drawer key={topic} title={topic} onClose={close}>
      <PartitionTable rows={snapshot.assignments?.filter(row => row.topic === topic)} partial={snapshot.assignmentsPartial} />
    </Drawer>}
  </div>;
}

export default function Brokers() {
  const { t } = useTranslation();
  const { currentCluster } = useCluster();
  const { data, loading } = useClusterHealth();
  const profileKey = currentCluster ? JSON.stringify([currentCluster.id, currentCluster.revision]) : '';
  const live = Array.isArray(data?.brokers) && data.brokers.length > 0 ? data as BrokerSnapshot : null;
  const [cache, setCache] = useState(() => new Map<string, BrokerSnapshot>());
  useEffect(() => {
    if (!profileKey || !live) return;
    setCache(old => {
      const next = new Map(old);
      next.delete(profileKey);
      next.set(profileKey, live);
      if (next.size > 12) next.delete(next.keys().next().value!);
      return next;
    });
  }, [profileKey, live]);
  const snapshot = live ?? cache.get(profileKey);
  if (!currentCluster || !snapshot) return <div className="brokers-page">
    <p className="dashboard-panel brokers-empty" role="status">{t(!currentCluster ? 'brokersPage.noCluster' : loading ? 'brokersPage.loading' : 'brokersPage.missing')}</p>
  </div>;
  return <BrokersWorkspace key={JSON.stringify([profileKey, snapshot.clusterId])} profile={currentCluster} snapshot={snapshot} stale={!live} />;
}
