import { expect, test } from 'vitest';
import { monitorTimeline, type MonitorHistory } from './monitorHistory';

test('история фильтруется по брокеру и диапазону, сохраняя нулевые замеры', () => {
  const now = Date.parse('2026-01-01T00:15:00Z');
  const batch = '2026-01-01T00:14:00Z';
  const history: MonitorHistory = {
    1: [
      { batch: '2026-01-01T00:05:00Z', hostId: 'one', cpu: 20, logicalCpus: 2 },
      { batch, hostId: 'one', cpu: 0, logicalCpus: 2, rxBytesPerSecond: 0, txBytesPerSecond: 1048576 },
    ],
    2: [{ batch, hostId: 'two', cpu: 80, logicalCpus: 2 }],
  };
  expect(monitorTimeline(history, [1], { type: 'relative', id: '5m', label: '' }, now))
    .toMatchObject([{ at: Date.parse(batch), cpu: 0, networkIn: 0, networkOut: 1 }]);
  expect(monitorTimeline(history, [2], { type: 'absolute', from: batch, to: batch }))
    .toMatchObject([{ cpu: 80 }]);
  expect(monitorTimeline(history, [3], { type: 'relative', id: '15m', label: '' }, now)).toEqual([]);
});
