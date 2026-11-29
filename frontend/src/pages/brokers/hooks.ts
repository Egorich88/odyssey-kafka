import { useEffect, useState } from 'react';
import { useDashboardControls } from '../../contexts/DashboardControlsContext';
import { loadBrokerConfig, loadBrokerEvents, type BrokerProfile } from './services';
import type { Broker } from './types';

export function useBrokerDetails(profile: BrokerProfile, broker: Broker, tab: string) {
  const { timeRange, refreshPulse } = useDashboardControls();
  const [events, setEvents] = useState<Awaited<ReturnType<typeof loadBrokerEvents>> | null>();
  const [config, setConfig] = useState<Record<string, string> | null>();

  useEffect(() => {
    if (tab !== 'overview') return;
    const request = new AbortController();
    void loadBrokerEvents(profile, timeRange, request.signal).then(
      value => { if (!request.signal.aborted) setEvents(value); },
      () => { if (!request.signal.aborted) setEvents(null); },
    );
    return () => request.abort();
  }, [profile, timeRange, refreshPulse, tab]);

  useEffect(() => {
    if (tab !== 'config') return;
    const request = new AbortController();
    void loadBrokerConfig(profile, broker.id, request.signal).then(
      value => { if (!request.signal.aborted) setConfig(value); },
      () => { if (!request.signal.aborted) setConfig(null); },
    );
    return () => request.abort();
  }, [profile, broker.id, tab, refreshPulse]);

  return {
    events: events ? events.events.filter(event => event.source === broker.address).slice().sort((a, b) => b.timestamp - a.timestamp) : events,
    config,
  };
}
