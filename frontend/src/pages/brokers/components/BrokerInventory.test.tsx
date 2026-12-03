// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../../i18n';
import { partitionDistribution } from '../utils';
import { BrokerInventory } from './BrokerInventory';

afterEach(cleanup);

it('показывает баланс лидеров только для топиков с полными данными', async () => {
  await i18n.changeLanguage('en');
  const replicas = [1, 2];
  const assignments = [
    { topic: 'even', id: 0, leader: 1, replicas, isr: replicas },
    { topic: 'uneven', id: 0, leader: 1, replicas, isr: replicas },
    { topic: 'uneven', id: 1, leader: 1, replicas, isr: replicas },
    { topic: 'offline', id: 0, leader: null, replicas, isr: replicas },
  ];
  const props = { ...partitionDistribution(assignments), brokers: [], onBroker: vi.fn(), onTopic: vi.fn() };
  const { rerender } = render(<BrokerInventory {...props} snapshot={{ assignments }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Topics' }));
  const balance = (topic: string) => within(screen.getByRole('row', { name: new RegExp('^' + topic) })).getAllByRole('cell').at(-1)?.textContent;
  expect(balance('even')).toBe('Balanced');
  expect(balance('uneven')).toBe('Imbalanced');
  expect(balance('offline')).toBe('N/A');
  rerender(<BrokerInventory {...props} snapshot={{ assignments, assignmentsPartial: true }} />);
  expect(balance('even')).toBe('N/A');
});
