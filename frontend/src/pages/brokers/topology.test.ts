import { expect, it } from 'vitest';
import { replicationPairs } from './topology';

it('строит связи только по назначениям с известным лидером, без петель и дублей', () => {
  const partition = { topic: 'a', id: 0, isr: [2] };
  expect(replicationPairs([
    { ...partition, leader: 2, replicas: [2, 4, 9] },
    { ...partition, leader: 4, replicas: [4, 2] },
    { ...partition, leader: null, replicas: [1, 4] },
  ], new Set([1, 2, 4]))).toEqual([[2, 4]]);
  expect(replicationPairs([], new Set([1, 2]))).toEqual([]);
});
