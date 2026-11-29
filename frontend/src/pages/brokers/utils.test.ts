import { expect, it } from 'vitest';
import { diskCapacity, partitionDistribution } from './utils';
import type { Broker } from './types';

it('взвешивает ёмкость и исключает неизвестные диски', () => {
  const brokers = [{ diskUsage: 50, diskTotal: 100 }, { diskUsage: 0, diskTotal: 900 }, { diskUsage: 0, diskTotal: 0 }] as Broker[];
  expect(diskCapacity(brokers)).toEqual({ covered: 2, used: 50, total: 1000, percent: 5 });
  expect(diskCapacity(brokers.slice(2)).percent).toBeNull();
});

it('различает лидеров, назначенные реплики, ISR и партицию без лидера', () => {
  const { topics, urpByBroker } = partitionDistribution([
    { topic: 'example', id: 0, leader: 1, replicas: [1, 2], isr: [1, 2] },
    { topic: 'example', id: 1, leader: null, replicas: [1, 2], isr: [2] },
  ]);
  expect(topics[0]).toMatchObject({ partitions: 2, factors: [2], leaders: [[1, 1]], replicas: 4, inSync: 3, leaderSpread: 1, underReplicated: 1, withoutLeader: 1 });
  expect([...urpByBroker]).toEqual([[1, 1], [2, 1]]);
});
