// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../../i18n';
import type { Broker } from '../types';
import { BrokerDistribution } from './BrokerAnalytics';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('использует общую шкалу, сортирует брокеров и открывает выбранную строку', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  await i18n.changeLanguage('en');
  const base = { brokerStatus: 'online', address: 'broker:9092', isrCount: 0, diskUsage: 0, diskTotal: 0 } as const;
  const brokers: Broker[] = [
    { ...base, id: 7, leaderCount: 6, replicaCount: 10 },
    { ...base, id: 3, leaderCount: 0, replicaCount: 20 },
  ];
  const onSelect = vi.fn();
  const { rerender } = render(<BrokerDistribution brokers={brokers} available selected={7} onSelect={onSelect} />);
  const list = screen.getByRole('list', { name: 'Partition distribution' });
  const rows = () => within(list).getAllByRole('button');
  expect(rows().map(row => row.getAttribute('aria-label'))).toEqual([
    '#3 · Leaders: 0 · Replicas: 20', '#7 · Leaders: 6 · Replicas: 10',
  ]);
  expect(rows()[1].getAttribute('aria-pressed')).toBe('true');
  const bars = [...list.querySelectorAll<HTMLElement>('.brokers-distribution-measure')];
  expect(bars.map(bar => bar.style.height)).toEqual(['0%', '100%', '30%', '50%']);
  expect(bars.map(bar => bar.dataset.hasValue)).toEqual(['false', 'true', 'true', 'true']);
  fireEvent.click(within(screen.getByRole('group', { name: 'Sort' })).getByRole('button'));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Leaders ↓' }));
  expect(rows()[0].getAttribute('aria-label')).toContain('#7');
  fireEvent.click(rows()[1]);
  expect(onSelect).toHaveBeenCalledWith(brokers[1]);
  fireEvent.click(within(screen.getByRole('group', { name: 'Sort' })).getByRole('button'));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Replicas ↓' }));
  expect(rows()[0].getAttribute('aria-label')).toContain('#3');
  rerender(<BrokerDistribution brokers={brokers} available={false} onSelect={onSelect} />);
  expect(screen.queryByRole('list')).toBeNull();
});
