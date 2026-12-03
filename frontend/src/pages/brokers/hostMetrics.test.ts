import { expect, it } from 'vitest';
import { summarizeHostMetrics } from './hostMetrics';

it('исключает повторный учёт хоста и его файловых систем', () => {
  const first = { hostId: 'a', cpu: 20, logicalCpus: 2, ramUsed: 10, ramTotal: 100, rxBytesPerSecond: 0, txBytesPerSecond: 0,
    filesystems: { device: { used_bytes: 50, total_bytes: 100, available_bytes: 50 } } };
  const second = { hostId: 'b', cpu: 60, logicalCpus: 6, ramUsed: 90, ramTotal: 100,
    filesystems: { device: { used_bytes: 0, total_bytes: 100, available_bytes: 100 } } };
  const summary = summarizeHostMetrics([{ id: 1, hostMetrics: first }, { id: 2, hostMetrics: first }, { id: 3, hostMetrics: second }]);
  expect(summary.cpu).toBe(50);
  expect(summary.memory).toBe(50);
  expect(summary.network).toBe(0);
  expect(summary.storage.percent).toBe(25);
  expect(summary.storage.covered).toBe(3);
});
