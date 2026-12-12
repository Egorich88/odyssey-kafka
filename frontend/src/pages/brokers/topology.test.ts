import { expect, it } from 'vitest';
import { activePlatformScale, brokerPlatformScale, radialBrokerLayout, replicationPairs, replicationSources, rimY, topologyLink } from './topology';

it('строит связи только по назначениям с известным лидером, без петель и дублей', () => {
  const partition = { topic: 'a', id: 0, isr: [2] };
  expect(replicationPairs([
    { ...partition, leader: 2, replicas: [2, 4, 9] },
    { ...partition, leader: 4, replicas: [4, 2] },
    { ...partition, leader: null, replicas: [1, 4] },
  ], new Set([1, 2, 4]))).toEqual([[2, 4]]);
  expect(replicationPairs([], new Set([1, 2]))).toEqual([]);
});

it('расставляет брокеры детерминированно по кольцам без наложения карточек', () => {
  for (let count = 1; count <= 100; count++) {
    const ids = Array.from({ length: count }, (_, id) => id);
    const layout = radialBrokerLayout(ids);
    expect(layout).toEqual(radialBrokerLayout(ids));
    const points = [layout.center, ...layout.points.values()];
    expect(layout.points.size).toBe(count);
    expect(points.some((point, index) => points.slice(index + 1).some(other =>
      Math.abs(point.x - other.x) < 144 && Math.abs(point.y - other.y) < 113
    ))).toBe(false);
  }
});

it('привязывает горизонтальные и диагональные линии к контуру с учётом масштаба контроллера', () => {
  const layout = radialBrokerLayout([1, 3, 4, 5, 6, 7]);
  layout.points.set(2, layout.center);
  const right = topologyLink(2, 5, layout, 2);
  expect(right.start.y).toBeCloseTo(layout.center.y + rimY);
  expect(right.end.y).toBeCloseTo(right.start.y);
  expect(right.start.x - layout.center.x).toBeCloseTo(53 * activePlatformScale);
  expect(layout.points.get(5)!.x - right.end.x).toBeCloseTo(53 * brokerPlatformScale);
  const diagonal = topologyLink(2, 7, layout, 2);
  expect(diagonal.start.x - layout.center.x).toBeCloseTo(27 * activePlatformScale);
  expect(diagonal.start.y - layout.center.y - rimY).toBeCloseTo(12.6 * activePlatformScale);
  expect(activePlatformScale / brokerPlatformScale).toBeCloseTo(1.30);
});

it('пускает по периметру только реальные пары из соседних секторов кольца', () => {
  const layout = radialBrokerLayout([1, 3, 4, 5, 6, 7]);
  expect(topologyLink(3, 5, layout).perimeter).toBe(true);
  expect(topologyLink(5, 3, layout).perimeter).toBe(true);
  expect(topologyLink(1, 7, layout).perimeter).toBe(false);
});

it('выделяет источник репликации только для однозначных назначений', () => {
  const p = { topic: 'a', id: 0, isr: [1,2], leader: 1, replicas: [1,2,3] };
  const sources = replicationSources([p, { ...p, leader: 2, replicas: [2,3] }]);
  expect(sources.get(2)).toBe(1);
  expect(sources.get(3)).toBeNull();
  expect(replicationSources([{ ...p, replicas: null }]).size).toBe(0);
});
