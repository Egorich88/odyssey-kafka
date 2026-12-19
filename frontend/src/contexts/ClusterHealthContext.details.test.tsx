// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import axios from 'axios';
import { ownerFetch } from '../security/ownerSession';
import { ClusterHealthProvider, useClusterHealth } from './ClusterHealthContext';
const source = vi.hoisted(() => ({ profile: { id: 'a', revision: 1, connectionStatus: 'connected', brokers: 'a.test:9092' }, pulse: 0 }));
vi.mock('./ClusterContext', () => ({ useCluster: () => ({ currentCluster: source.profile }) }));
vi.mock('./DashboardControlsContext', () => ({ useDashboardControls: () => ({ refreshPulse: source.pulse }) }));
vi.mock('axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../security/ownerSession', () => ({ ownerFetch: vi.fn() }));
function Probe({ id }: { id: string }) {
  const { certificates, jmxAvailability } = useClusterHealth();
  return <output data-testid={id}>{certificates?.certificates[0]?.name ?? 'empty'}:{jmxAvailability?.configured ? 'jmx' : 'unknown'}</output>;
}
afterEach(() => { cleanup(); vi.resetAllMocks(); source.profile = { id: 'a', revision: 1, connectionStatus: 'connected', brokers: 'a.test:9092' }; source.pulse = 0; });
it('выполняет один общий запрос на сертификаты и JMX для всех потребителей', async () => {
  vi.mocked(axios.get).mockResolvedValue({ data: { status: 'healthy' } });
  vi.mocked(ownerFetch).mockImplementation(async url => ({ ok: true, json: async () => url.includes('certificates')
    ? { available: true, certificates: [{ name: 'CA-a' }] }
    : { revision: 1, enabled: true, targets: [{}], statuses: { 1: 'connected' } } }) as Response);
  render(<ClusterHealthProvider><Probe id="header" /><Probe id="panel" /></ClusterHealthProvider>);
  await waitFor(() => expect(screen.getByTestId('header').textContent).toBe('CA-a:jmx'));
  expect(screen.getByTestId('panel').textContent).toBe('CA-a:jmx');
  expect(vi.mocked(ownerFetch).mock.calls.filter(([url]) => url.includes('certificates'))).toHaveLength(1);
  expect(vi.mocked(ownerFetch).mock.calls.filter(([url]) => url === '/api/monitoring/jmx')).toHaveLength(1);
});
it('сохраняет снимок A при A → B → A и не применяет запоздалый ответ B', async () => {
  vi.mocked(axios.get).mockResolvedValue({ data: { status: 'healthy' } });
  let finishB!: (response: Response) => void;
  const pendingB = new Promise<Response>(resolve => { finishB = resolve; });
  vi.mocked(ownerFetch).mockImplementation(async (url, options) => {
    const id = (options?.headers as Record<string, string>)['X-Kafka-Profile-ID'];
    if (url.includes('certificates') && id === 'b') return pendingB;
    return { ok: true, json: async () => url.includes('certificates')
      ? { available: true, certificates: [{ name: 'CA-' + id }] }
      : { revision: 1, enabled: false, targets: [], statuses: {} } } as Response;
  });
  const { rerender } = render(<ClusterHealthProvider><Probe id="header" /></ClusterHealthProvider>);
  await waitFor(() => expect(screen.getByTestId('header').textContent).toContain('CA-a'));
  source.profile = { ...source.profile, id: 'b', brokers: 'b.test:9092' };
  rerender(<ClusterHealthProvider><Probe id="header" /></ClusterHealthProvider>);
  expect(screen.getByTestId('header').textContent).toContain('empty');
  source.profile = { ...source.profile, id: 'a', brokers: 'a.test:9092' };
  rerender(<ClusterHealthProvider><Probe id="header" /></ClusterHealthProvider>);
  expect(screen.getByTestId('header').textContent).toContain('CA-a');
  finishB({ ok: true, json: async () => ({ available: true, certificates: [{ name: 'CA-b' }] }) } as Response);
  await waitFor(() => expect(screen.getByTestId('header').textContent).toContain('CA-a'));
});

function StateProbe() {
  const { data, loading, status } = useClusterHealth();
  return <output data-testid="state">{status}:{String(loading)}:{data?.marker ?? 'empty'}</output>;
}
it.each(['error', 'disconnected'])('завершает загрузку при состоянии подключения %s', async connectionStatus => {
  source.profile = { ...source.profile, connectionStatus };
  render(<ClusterHealthProvider><StateProbe /></ClusterHealthProvider>);
  expect(screen.getByTestId('state').textContent).toBe(`${connectionStatus}:false:empty`);
  expect(axios.get).not.toHaveBeenCalled();
});
it('показывает данные после успешного подключения', async () => {
  vi.mocked(ownerFetch).mockRejectedValue(new Error());
  vi.mocked(axios.get).mockResolvedValue({ data: { marker: 'a' } });
  render(<ClusterHealthProvider><StateProbe /></ClusterHealthProvider>);
  await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('connected:false:a'));
});
it.each(['network', 'ECONNABORTED'])('завершает загрузку после ошибки запроса %s и допускает повтор', async code => {
  vi.mocked(ownerFetch).mockRejectedValue(new Error());
  vi.mocked(axios.get).mockRejectedValue(Object.assign(new Error(), { code }));
  const { rerender } = render(<ClusterHealthProvider><StateProbe /></ClusterHealthProvider>);
  await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('error:false:empty'));
  expect(axios.get).toHaveBeenCalledWith('/api/overview/health', expect.objectContaining({ timeout: 15000 }));
  vi.mocked(axios.get).mockResolvedValue({ data: { marker: 'retry' } });
  source.pulse++;
  rerender(<ClusterHealthProvider><StateProbe /></ClusterHealthProvider>);
  await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('connected:false:retry'));
});
it('не переносит данные и поздний ответ предыдущего профиля в новый', async () => {
  vi.mocked(ownerFetch).mockRejectedValue(new Error());
  let finish!: (value: any) => void;
  vi.mocked(axios.get).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ data: { marker: 'b' } });
  const { rerender } = render(<ClusterHealthProvider><StateProbe /></ClusterHealthProvider>);
  source.profile = { ...source.profile, id: 'b', brokers: 'b.test:9092' };
  rerender(<ClusterHealthProvider><StateProbe /></ClusterHealthProvider>);
  await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('connected:false:b'));
  finish({ data: { marker: 'a' } });
  await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('connected:false:b'));
});