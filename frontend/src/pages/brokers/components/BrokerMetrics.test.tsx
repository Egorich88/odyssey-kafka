// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../../i18n';
import type { Broker } from '../types';
import { BrokerMetrics } from './BrokerAnalytics';

afterEach(cleanup);

it('показывает четыре карточки на брокер только при увеличении и разделяет их значения и историю', async () => {
  await i18n.changeLanguage('en');
  const base = { brokerStatus: 'online', leaderCount: 0, replicaCount: 0, isrCount: 0, diskUsage: 10, diskTotal: 100 } as const;
  const brokers: Broker[] = [
    { ...base, id: 1, address: 'one:9092', hostMetrics: {
      hostId: 'one', logicalCpus: 2, cpu: 25, ramUsed: 75, ramTotal: 100,
      rxBytesPerSecond: 0, txBytesPerSecond: 0,
      filesystems: { disk: { total_bytes: 100 * 2 ** 30, used_bytes: 20 * 2 ** 30, available_bytes: 80 * 2 ** 30 } },
    } },
    { ...base, id: 2, address: 'two:9092' },
  ];
  render(<BrokerMetrics brokers={brokers} stale={false}
    history={{ 1: [{ batch: '2026-11-30T00:00:00Z', hostId: 'one', logicalCpus: 2, cpu: 15 }] }}
    range={{ type: 'absolute', from: '2026-11-29T23:00:00Z', to: '2026-11-30T01:00:00Z' }} />);
  expect(screen.queryByRole('region', { name: 'Broker #1' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
  const first = screen.getByRole('region', { name: 'Broker #1' });
  const second = screen.getByRole('region', { name: 'Broker #2' });
  expect([...first.querySelectorAll('strong')].map(cell => cell.textContent)).toEqual(['25%', '75%', '21.5 / 107.4 GB', '0 MiB/s']);
  expect([...second.querySelectorAll('strong')].map(cell => cell.textContent)).toEqual(['N/A', 'N/A', '10.7 / 107.4 GB', 'N/A']);
  expect(first.querySelectorAll('.brokers-metric-sparkline')).toHaveLength(1);
  expect(second.querySelectorAll('.brokers-metric-sparkline')).toHaveLength(0);
  expect(within(second).getByText('two:9092')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'Broker #1' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Cluster metrics' })).toBeTruthy();
});
