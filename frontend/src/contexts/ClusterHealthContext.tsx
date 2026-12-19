import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import axios from 'axios';
import { useCluster } from './ClusterContext';
import { useDashboardControls } from './DashboardControlsContext';
import { isSameHealthProfile } from '../pages/overview/clusterHealthProfile';
import { ownerFetch } from '../security/ownerSession';
import { useJmxAvailability, type JmxAvailability } from '../pages/brokers/jmx';
import type { CertificatesResponse } from '../pages/overview/certificateSpectrum';

interface ClusterHealthValue {
  data: any; loading: boolean; status?: 'loading' | 'connected' | 'disconnected' | 'error'; certificates?: CertificatesResponse; certificatesStale?: boolean; jmxAvailability?: JmxAvailability;
}
const ClusterHealthContext = createContext<ClusterHealthValue>({ data: null, loading: true });

// Один запрос health обслуживает Header и Overview через общий цикл обновления.
export function ClusterHealthProvider({ children, includeAssignments = false }: { children: ReactNode; includeAssignments?: boolean }) {
  const { currentCluster } = useCluster();
  const { refreshPulse } = useDashboardControls();
  const [snapshots, setSnapshots] = useState(new Map<string, { profile: typeof currentCluster; data: any }>());
  const [certificateSnapshots, setCertificateSnapshots] = useState(new Map<string, { data: CertificatesResponse; stale: boolean }>());
  const profileKey = JSON.stringify([currentCluster?.id, currentCluster?.revision, currentCluster?.brokers, currentCluster?.bootstrapServers]);
  const snapshot = snapshots.get(profileKey);
  const [loading, setLoading] = useState(true);
  const connected = currentCluster?.connectionStatus === 'connected';
  const matches = snapshot && isSameHealthProfile(snapshot.profile, currentCluster);
  const jmxAvailability = useJmxAvailability(connected ? currentCluster : null, refreshPulse);
  const certificateSnapshot = connected ? certificateSnapshots.get(profileKey) : undefined;

  // Сертификаты читаются один раз для шапки и панели Overview на всех страницах.
  useEffect(() => {
    if (!currentCluster || !connected) return;
    const request = new AbortController();
    void ownerFetch('/api/overview/certificates', { signal: request.signal,
      headers: { 'X-Kafka-Profile-ID': currentCluster.id } }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!Array.isArray(result.certificates)) throw new Error();
      if (!request.signal.aborted) setCertificateSnapshots(previous => new Map(previous).set(profileKey, { data: result, stale: false }));
    }).catch(() => {
      if (!request.signal.aborted) setCertificateSnapshots(previous => {
        const saved = previous.get(profileKey);
        return saved ? new Map(previous).set(profileKey, { ...saved, stale: true }) : previous;
      });
    });
    return () => request.abort();
  }, [profileKey, connected, refreshPulse]);

  useEffect(() => {
    if (!currentCluster || !connected) return;
    const request = new AbortController();
    setLoading(true);
    void axios.get(includeAssignments ? '/api/overview/health?include=assignments' : '/api/overview/health', {
      headers: { 'X-Kafka-Profile-ID': currentCluster.id, ...(includeAssignments && { 'X-Kafka-Profile-Revision': String(currentCluster.revision) }) },
      signal: request.signal, timeout: 15000,
    }).then(response => {
      if (!request.signal.aborted) setSnapshots(previous => new Map(previous).set(profileKey, { profile: currentCluster, data: response.data }));
    }).catch(() => {
      if (!request.signal.aborted) setSnapshots(previous => new Map(previous).set(profileKey, { profile: currentCluster, data: null }));
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [currentCluster, connected, refreshPulse, includeAssignments, profileKey]);

  const value = useMemo<ClusterHealthValue>(() => ({
    data: connected && matches ? snapshot.data : null,
    certificates: certificateSnapshot?.data,
    certificatesStale: certificateSnapshot?.stale,
    jmxAvailability,
    status: !currentCluster ? 'disconnected' : currentCluster.connectionStatus === 'error' ? 'error'
        : currentCluster.connectionStatus === 'disconnected' ? 'disconnected'
        : !connected || !matches || loading ? 'loading' : snapshot.data == null ? 'error' : 'connected',
    loading: Boolean(currentCluster && (connected ? !matches || loading : ['checking', 'unknown'].includes(currentCluster.connectionStatus ?? 'checking'))),
  }), [connected, matches, snapshot, loading, currentCluster, certificateSnapshot, jmxAvailability]);
  return <ClusterHealthContext.Provider value={value}>{children}</ClusterHealthContext.Provider>;
}

export const useClusterHealth = () => useContext(ClusterHealthContext);
