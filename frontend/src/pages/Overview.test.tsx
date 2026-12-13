// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELATIVE_TIME_RANGES } from '../components/page-header/constants';
import type { TimeRange } from '../components/page-header/types';
import Overview from './Overview';
import EventsPanel from './overview/components/EventsPanel';
import type { JmxSample } from './brokers/jmx';

const { cluster, dashboard, jmxSource, throughput } = vi.hoisted(() => ({
  cluster: { id: 'test-cluster', brokers: 'kafka.test:9092' },
  jmxSource: { samples: [] as JmxSample[] },
  throughput: vi.fn(),
  dashboard: {
    timeRange: { type: 'relative', id: '15m', label: '15 минут' } as TimeRange,
    registerRefreshHandler: vi.fn(),
    setPageLoading: vi.fn(),
  },
}));

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../security/ownerSession', () => ({ ownerFetch: vi.fn() }));
vi.mock('../contexts/ClusterContext', () => ({
  useCluster: () => ({ currentCluster: cluster }),
}));
vi.mock('../contexts/DashboardControlsContext', () => ({
  useDashboardControls: () => dashboard,
}));

vi.mock('./brokers/jmx', async original => ({ ...await original<typeof import('./brokers/jmx')>(), useJmxHistory: () => jmxSource.samples }));
vi.mock('./overview/components/ThroughputPanel', () => ({ default: (props: unknown) => { throughput(props); return null; } }));
vi.mock('./overview/components/TopicsPanel', () => ({ default: () => null }));
vi.mock('./overview/components/ConsumerLagPanel', () => ({ default: () => null }));
vi.mock('./overview/components/ClusterHealthPanel', () => ({ default: () => null }));
vi.mock('./overview/components/BrokersPanel', () => ({ default: () => null }));
vi.mock('./overview/components/CertificatesPanel', () => ({ default: () => null }));

const eventsPath = '/api/overview/events';
const request = vi.mocked(axios.get);
const unexpectedPaths: string[] = [];
const headers = { 'X-Kafka-Profile-ID': cluster.id };

function eventsResponse(message = 'Тестовое событие') {
  return { data: { events: [{ time: '12:00', level: 'INFO', message, source: 'Kafka' }] } };
}

beforeEach(() => {
  request.mockReset();
  throughput.mockClear();
  jmxSource.samples = [];
  request.mockImplementation(async (url) => {
    const { pathname } = new URL(url, 'http://odyssey.test');
    switch (pathname) {
      case eventsPath:
        return eventsResponse();
      case '/api/overview':
        return { data: {} };
      case '/api/overview/consumer-groups':
        return { data: { groups: [] } };
      case '/api/overview/throughput':
        return { data: { points: [] } };
      default:
        unexpectedPaths.push(pathname);
        throw new Error(`Неожиданный путь запроса: ${pathname}`);
    }
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  expect(unexpectedPaths.splice(0)).toEqual([]);
});

describe('Диапазон событий Overview', () => {
  it.each(RELATIVE_TIME_RANGES)('отправляет относительный диапазон $id', async (range) => {
    dashboard.timeRange = range;
    render(<Overview />);

    await screen.findByText('Тестовое событие');
    expect(request).toHaveBeenCalledWith(`${eventsPath}?range=${range.id}`, { headers });
  });

  it('передаёт обе абсолютные границы с часовым смещением', async () => {
    const from = '2026-11-14T23:30:00+10:00';
    const to = '2026-11-15T01:30:00+10:00';
    dashboard.timeRange = { type: 'absolute', from, to };
    render(<Overview />);

    await screen.findByText('Тестовое событие');
    const eventsCalls = request.mock.calls.filter(([url]) => url.startsWith(`${eventsPath}?`));
    expect(eventsCalls.length).toBeGreaterThan(0);
    for (const [requestUrl, options] of eventsCalls) {
      const url = new URL(requestUrl, 'http://odyssey.test');
      expect(url.pathname).toBe(eventsPath);
      expect(url.searchParams.getAll('from')).toEqual([from]);
      expect(url.searchParams.getAll('to')).toEqual([to]);
      expect(options?.headers).toEqual(headers);
    }
  });
});

it('перезапрашивает события при изменении refreshKey', async () => {
  request.mockResolvedValueOnce(eventsResponse('Первое событие'));
  request.mockResolvedValueOnce(eventsResponse('Обновлённое событие'));
  const { rerender } = render(<EventsPanel refreshKey={0} timeRange="range=15m" />);
  await screen.findByText('Первое событие');

  rerender(<EventsPanel refreshKey={1} timeRange="range=15m" />);

  await screen.findByText('Обновлённое событие');
  expect(screen.queryByText('Первое событие')).toBeNull();
  expect(request.mock.calls).toEqual([
    [`${eventsPath}?range=15m`, { headers }],
    [`${eventsPath}?range=15m`, { headers }],
  ]);
});

it('обновляет панели, даже если запрос списка групп завершился ошибкой', async () => {
  const fallback = request.getMockImplementation()!;
  request.mockImplementation((url, config) => url === '/api/overview/consumer-groups'
    ? Promise.reject(new Error('Группы недоступны'))
    : fallback(url, config));
  const event = vi.fn()
    .mockReturnValueOnce(eventsResponse('Событие до обновления'))
    .mockReturnValue(eventsResponse('Событие после обновления'));
  const existing = request.getMockImplementation()!;
  request.mockImplementation((url, config) => url.startsWith(eventsPath)
    ? Promise.resolve(event())
    : existing(url, config));
  dashboard.timeRange = { type: 'relative', id: '15m', label: '15 минут' };

  render(<Overview />);

  expect(await screen.findByText('Событие после обновления')).toBeTruthy();
});

const ioSample = (brokerId: number, second: number, values: Record<string, number>): JmxSample => ({
  brokerId, at: new Date(second * 1000).toISOString(), status: 'connected', values,
});
it.each([
  { name: 'без JMX', samples: [], jmx: false },
  { name: 'только метрики JVM', samples: [ioSample(1, 1, { 'jvm.Uptime': 1000 })], jmx: false },
  { name: 'метрики In и Out у разных брокеров', samples: [ioSample(1, 1, { 'kafka.BytesInPerSec': 10 }), ioSample(2, 1, { 'kafka.BytesOutPerSec': 20 })], jmx: false },
  { name: 'обе метрики у одного брокера, включая реальные нули', samples: [ioSample(1, 1, { 'kafka.BytesInPerSec': 0, 'kafka.BytesOutPerSec': 0 })], jmx: true },
  { name: 'есть исторический замер, в последнем интервале данных нет', samples: [ioSample(1, 1, { 'kafka.BytesInPerSec': 10, 'kafka.BytesOutPerSec': 20 }), ioSample(1, 31, { 'jvm.Uptime': 1000 })], jmx: true },
])('выбирает источник пропускной способности: $name', async scenario => {
  jmxSource.samples = scenario.samples;
  render(<Overview />);
  await screen.findByText('Тестовое событие');
  await waitFor(() => expect(throughput.mock.lastCall?.[0].jmx).toBe(scenario.jmx));
  if (scenario.jmx) expect(throughput.mock.lastCall?.[0].data.some((point: { covered: number }) => point.covered > 0)).toBe(true);
});
