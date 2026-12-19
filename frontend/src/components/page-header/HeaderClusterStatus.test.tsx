// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HeaderClusterStatus from './HeaderClusterStatus';
import PageHeader from './PageHeader';
import ru from '../../locales/ru/common.json';
import en from '../../locales/en/common.json';

const { source, controls } = vi.hoisted(() => ({
  source: { cluster: null as any, data: null as any, loading: false, language: 'ru', certificates: undefined as any, jmxAvailability: undefined as any },
  controls: { refreshNow: vi.fn(), timeRange: {}, refreshInterval: 0, isRefreshing: false, pageLoading: false },
}));
vi.mock('../../contexts/ClusterContext', () => ({ useCluster: () => ({ currentCluster: source.cluster }) }));
vi.mock('../../contexts/ClusterHealthContext', () => ({ useClusterHealth: () => source }));
vi.mock('../../contexts/DashboardControlsContext', () => ({ useDashboardControls: () => controls }));
vi.mock('./TimeRangePicker', () => ({ default: () => <span>Диапазон</span> }));
vi.mock('./RefreshIntervalPicker', () => ({ default: () => <span>Автообновление</span> }));
vi.mock('react-i18next', async (original) => ({ ...await original<typeof import('react-i18next')>(), useTranslation: () => ({
  t: (key: string) => key.split('.').reduce((value: any, part) => value?.[part], source.language === 'en' ? en : ru) ?? key,
  i18n: { language: source.language },
}) }));
// jsdom не рассчитывает геометрию; наблюдатель нужен библиотеке позиционирования tooltip.
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); source.cluster = null; source.data = null; source.loading = false; source.language = 'ru'; source.certificates = undefined; source.jmxAvailability = undefined; });

it('скрывает панель без выбора, показывает загрузку, недоступность и неизвестные данные', () => {
  const { rerender } = render(<HeaderClusterStatus />);
  expect(document.querySelector('.header-cluster-status')).toBeNull();
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  source.loading = true;
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Загрузка…')).toBeTruthy();
  source.cluster = { id: 'a', connectionStatus: 'error' };
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Недоступен')).toBeTruthy();
  source.loading = false;
  source.cluster.connectionStatus = 'connected';
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Состояние уточняется')).toBeTruthy();
  expect(screen.getByText('Версия неизвестна')).toBeTruthy();
  expect(screen.queryByText(/Брокеры:/)).toBeNull();
  expect(screen.getByLabelText(/Версия Apache Kafka/).getAttribute('aria-label'))
    .toContain('Данные о версиях брокеров отсутствуют');
});

it('различает версии брокеров и подтверждённые состояния', () => {
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  source.data = { status: 'warning', onlineBrokers: 6, brokerCount: 7, brokers: [
    { id: 1, address: 'broker-a:9092', version: '4.3.2' }, { id: 2, version: ' unknown ' },
  ] };
  const { rerender } = render(<HeaderClusterStatus />);
  expect(screen.getByText('Есть предупреждения')).toBeTruthy();
  expect(screen.getByText('Не у всех брокеров')).toBeTruthy();
  expect(screen.queryByText(/6\/7/)).toBeNull();
  expect(screen.getByLabelText(/Версия Apache Kafka/).getAttribute('aria-label'))
    .toContain('Брокер 1 (broker-a:9092): 4.3.2\nБрокер 2 (адрес неизвестен): версия неизвестна');
  expect(screen.getByLabelText(ru.headerCluster.warningDescription).querySelector('svg')).toBeTruthy();
  expect(screen.getByLabelText(/Версия Apache Kafka/).querySelector('.header-cluster-version-logo')).toBeTruthy();
  source.data.brokers[1].version = '3.9.0';
  source.data.status = 'critical';
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Разные версии')).toBeTruthy();
  expect(screen.getByText('Критическое состояние')).toBeTruthy();
  source.data.brokers[1].version = '4.3.2';
  source.data.status = 'healthy';
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Кластер стабилен')).toBeTruthy();
  expect(screen.getByText('4.3.2')).toBeTruthy();
  expect(screen.getByLabelText(ru.headerCluster.healthyDescription).getAttribute('aria-label'))
    .toBe(ru.headerCluster.healthyDescription);
});

it('сохраняет контролы только в прежнем мониторинговом режиме', () => {
  const { rerender } = render(<PageHeader title="Старый заголовок" description="Описание" mode="monitoring" />);
  expect(screen.queryByText('Старый заголовок')).toBeNull();
  expect(screen.getByText('Диапазон')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Обновить' })).toBeTruthy();
  rerender(<PageHeader title="Настройки" description="" mode="default" />);
  expect(screen.queryByText('Диапазон')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Обновить' })).toBeNull();
});

it('показывает показатели без повтора статуса и общего описания', async () => {
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  const { rerender, container } = render(<HeaderClusterStatus />);
  for (const state of ['healthy', 'warning', 'critical', 'unknown'] as const) {
    source.data = { status: state, brokers: [] };
    rerender(<HeaderClusterStatus />);
    const description = ru.headerCluster[`${state}Description`];
    const icon = screen.getByLabelText(description);
    fireEvent.click(icon.closest('button')!);
    const tooltip = await screen.findByRole('dialog');
    expect(tooltip.getAttribute('aria-label')).toBe('Состояние кластера');
    expect(within(tooltip).queryByText(ru.headerCluster[state])).toBeNull();
    expect(within(tooltip).queryByText(description)).toBeNull();
    expect(icon.closest('button')!.tabIndex).toBe(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(container.querySelector(`.header-cluster-state.is-${state} svg`)).toBeTruthy();
  }
});

it('переводит подписи и подробные сведения о версиях на английский', async () => {
  source.language = 'en';
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  source.data = { status: 'healthy', brokers: [{ id: 0, address: 'broker-a:9092', version: '4.3.2' }] };
  render(<HeaderClusterStatus />);
  expect(screen.getByText('Cluster is healthy')).toBeTruthy();
  const version = screen.getByLabelText(/Apache Kafka version/);
  fireEvent.mouseOver(version);
  const table = await screen.findByRole('table', { name: 'Broker details' });
  expect(within(table).getByRole('rowheader').textContent).toBe('Broker 0broker-a:9092');
  expect(within(table).getByRole('cell').textContent).toBe('4.3.2');
  expect(version.tabIndex).toBe(0);
});

it('показывает таблицу по числовым ID, неизвестные версии и обновляет строки при смене кластера', async () => {
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  source.data = { status: 'healthy', brokers: [
    { id: 10, address: 'broker-10:9092', version: 'unknown' },
    { id: 2, address: 'broker-2:9092', version: '4.3.2' },
    { id: 0, address: 'broker-0:9092', version: '' },
  ] };
  const { rerender } = render(<HeaderClusterStatus />);
  fireEvent.mouseOver(screen.getByLabelText(/Версия Apache Kafka/));
  const table = await screen.findByRole('table', { name: 'Сведения о брокерах' });
  expect(within(table).getAllByRole('rowheader').map(cell => cell.textContent))
    .toEqual(['Брокер 0broker-0:9092', 'Брокер 2broker-2:9092', 'Брокер 10broker-10:9092']);
  expect(within(table).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['Н/Д', '4.3.2', 'Н/Д']);
  expect(screen.getByRole('region', { name: 'Сведения о брокерах' }).tabIndex).toBe(0);
  source.cluster = { id: 'b', connectionStatus: 'connected' };
  source.data = { status: 'healthy', brokers: [{ id: 3, address: 'b:9092', version: '3.9.0' }] };
  rerender(<HeaderClusterStatus />);
  expect(screen.queryByText('broker-10:9092')).toBeNull();
  expect(within(table).getByRole('rowheader').textContent).toBe('Брокер 3b:9092');
});

it('открывает подсказку без данных и сохраняет таблицу при разных и неизвестных версиях', async () => {
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  const { rerender } = render(<HeaderClusterStatus />);
  fireEvent.mouseOver(screen.getByLabelText(/Версия Apache Kafka/));
  expect(await screen.findByText('Данные о версиях брокеров отсутствуют')).toBeTruthy();
  source.data = { brokers: [{ id: 1, version: '3.9.0' }, { id: 2, version: '4.3.2' }] };
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Разные версии')).toBeTruthy();
  const table = screen.getByRole('table', { name: 'Сведения о брокерах' });
  expect(within(table).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['3.9.0', '4.3.2']);
  source.data = { brokers: [{ id: 1, version: ' UNKNOWN ' }] };
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Версия неизвестна')).toBeTruthy();
  expect(within(table).getByRole('cell').textContent).toBe('Н/Д');
});

it('показывает недоступный uptime под статусом и поясняет отсутствие времени начала работы', async () => {
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  source.data = { status: 'healthy', uptime: '7 д. 12 ч. 26 мин.', brokers: [{ id: 1, uptime: '12 дней' }] };
  render(<HeaderClusterStatus />);
  const uptime = screen.getByText('Время работы: Н/Д');
  expect(uptime.closest('.header-cluster-state-copy')?.querySelector('strong')?.textContent).toBe('Кластер стабилен');
  expect(screen.queryByText('7 д. 12 ч. 26 мин.')).toBeNull();
  fireEvent.mouseOver(uptime);
  expect((await screen.findByRole('tooltip')).textContent).toBe(ru.headerCluster.uptimeUnavailableDescription);
});

it('не подставляет время подключения или брокера при переключении кластеров и отсутствии данных', () => {
  source.cluster = { id: 'a', connectionStatus: 'connected', connectedAt: '2026-11-01T00:00:00Z' };
  source.data = { status: 'healthy', brokers: [{ id: 1, uptime: '12 дней', startedAt: '2026-11-01T00:00:00Z' }] };
  const { rerender } = render(<HeaderClusterStatus />);
  expect(screen.getByText('Время работы: Н/Д')).toBeTruthy();
  source.cluster = { id: 'b', connectionStatus: 'error' };
  source.data = null;
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Недоступен')).toBeTruthy();
  expect(screen.getByText('Время работы: Н/Д')).toBeTruthy();
  source.cluster = null;
  rerender(<HeaderClusterStatus />);
  expect(document.querySelector('.header-cluster-status')).toBeNull();
  expect(screen.queryByText('Время работы: Н/Д')).toBeNull();
  source.language = 'en';
  rerender(<HeaderClusterStatus />);
  expect(screen.queryByText('Uptime: N/A')).toBeNull();
});

it('показывает версии из SSH и минимальное время процессов только при полном охвате', () => {
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  const broker = (id: number, seconds: number) => ({
    id, online: true, version: 'unknown',
    hostMetrics: { installedVersion: '4.3.2', process: { state: 'active', uptime_seconds: seconds } },
  });
  source.data = { status: 'healthy', brokerCount: 2, brokers: [broker(1, 7200), broker(2, 3600)] };
  const { rerender } = render(<HeaderClusterStatus />);
  expect(screen.getByText('4.3.2')).toBeTruthy();
  expect(screen.getByText(/^Мин\. время работы брокеров: 1/)).toBeTruthy();
  source.language = 'en';
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Min. broker uptime: 1 hr')).toBeTruthy();
  source.data.brokers[1].online = false;
  rerender(<HeaderClusterStatus />);
  expect(screen.getByText('Uptime: N/A')).toBeTruthy();
});

 it('раскрывает фактические причины и отличает неполное покрытие от неисправности Kafka', () => {
  source.cluster = { id: 'a', revision: 1, connectionStatus: 'connected' };
  source.data = { status: 'healthy', brokerCount: 2, onlineBrokers: 2, isr: { inSync: 6, total: 6 },
    brokers: [{ id: 1, online: true }, { id: 2, online: true }], underReplicated: 0 };
  source.jmxAvailability = { statuses: { 1: 'connected', 2: 'timeout' }, configured: true };
  source.certificates = { available: true, certificates: [{ name: 'CA', expiresAt: '2099-01-01', daysLeft: 100 }] };
  const { rerender } = render(<HeaderClusterStatus />);
  const button = screen.getByRole('button');
  fireEvent.click(button);
  let popup = screen.getByRole('dialog');
  expect(within(popup).queryByText('Кластер стабилен')).toBeNull();
  expect(within(popup).getByText('6/6')).toBeTruthy();
  expect(within(popup).getByText('Покрытие SSH').closest('div')?.textContent).toContain('0/2');
  expect(within(popup).getByText('Покрытие JVM/JMX').closest('div')?.textContent).toContain('1/2');
  expect(within(popup).getByText(ru.headerCluster.monitoringOnly)).toBeTruthy();
  fireEvent.click(button);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(button);
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
  source.data = { ...source.data, status: 'warning', underReplicated: 2 };
  rerender(<HeaderClusterStatus />);
  fireEvent.click(button);
  popup = screen.getByRole('dialog');
  expect(within(popup).getByText('Неполная репликация партиций').closest('div')?.textContent).toContain('2');
  source.cluster = { id: 'b', revision: 1, connectionStatus: 'connected' };
  rerender(<HeaderClusterStatus />);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('показывает Under Min ISR как подтверждённую причину и объясняет недоступные данные', () => {
  source.cluster = { id: 'a', revision: 1, connectionStatus: 'connected' };
  source.data = { status: 'critical', brokerCount: 1, onlineBrokers: 1, underMinIsr: 2,
    isr: { inSync: 1, total: 3 }, brokers: [{ id: 1, online: true }] };
  const { rerender } = render(<HeaderClusterStatus />);
  fireEvent.click(screen.getByRole('button'));
  let popup = screen.getByRole('dialog');
  expect(within(popup).getByText(ru.headerCluster.underMinIsr).closest('div')?.textContent).toContain('2');
  expect(within(popup).getByText(ru.headerCluster.underMinIsrHint)).toBeTruthy();
  source.data = { ...source.data, status: 'unknown', underMinIsr: null };
  rerender(<HeaderClusterStatus />);
  popup = screen.getByRole('dialog');
  expect(within(popup).queryByText(ru.headerCluster.underMinIsr)).toBeNull();
  expect(within(popup).getByText(ru.headerCluster.underMinIsrUnavailable)).toBeTruthy();
});

it.each(['ru', 'en'])('не дублирует статус и uptime, ставит причины первыми и сохраняет пояснение мониторинга при полном покрытии (%s)', language => {
  source.language = language;
  const locale = language === 'ru' ? ru : en;
  source.cluster = { id: 'a', revision: 1, connectionStatus: 'connected' };
  source.data = { status: 'warning', brokerCount: 1, onlineBrokers: 1, emptyGroups: 1, isr: { inSync: 3, total: 3 },
    brokers: [{ id: 1, online: true, hostMetrics: { status: 'connected', process: { state: 'active', uptime_seconds: 3600 } } }] };
  source.jmxAvailability = { statuses: { 1: 'connected' }, configured: true };
  render(<HeaderClusterStatus />);
  fireEvent.click(screen.getByRole('button'));
  const popup = screen.getByRole('dialog');
  expect(popup.firstElementChild?.textContent).toBe(locale.headerCluster.reasons);
  expect(within(popup).getByText(locale.headerCluster.emptyGroups)).toBeTruthy();
  expect(within(popup).queryByText(locale.headerCluster.warning)).toBeNull();
  expect(within(popup).queryByText(locale.headerCluster.warningDescription)).toBeNull();
  expect(within(popup).queryByText(locale.headerCluster.shortestBrokerUptime)).toBeNull();
  const hint = within(popup).getByText(locale.headerCluster.monitoringOnly);
  expect(hint.closest('.header-health-hints')?.previousElementSibling?.classList.contains('header-health-reasons')).toBe(true);
  expect(hint.closest('.header-health-hints')?.nextElementSibling?.classList.contains('header-health-details')).toBe(true);
  expect(screen.getByText(language === 'ru' ? 'Мин. время работы брокеров: 1 ч' : 'Min. broker uptime: 1 hr')).toBeTruthy();
});

it.each(['ru', 'en'])('дополняет общие пояснения контекстной подсказкой при недостатке данных Kafka (%s)', language => {
  source.language = language;
  const locale = language === 'ru' ? ru : en;
  source.cluster = { id: 'a', connectionStatus: 'connected' };
  source.data = { status: 'unknown', brokers: [] };
  render(<HeaderClusterStatus />);
  fireEvent.click(screen.getByRole('button'));
  const popup = screen.getByRole('dialog');
  expect(within(popup).getByText(locale.headerCluster.monitoringOnly)).toBeTruthy();
  expect(within(popup).getByText(locale.headerCluster.incompleteKafkaData)).toBeTruthy();
});
