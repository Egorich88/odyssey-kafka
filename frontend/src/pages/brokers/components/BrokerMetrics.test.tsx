// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../../i18n';
import type { Broker } from '../types';
import { BrokerHistory } from './BrokerDrawer';
import { BrokerMetrics, SourceCoverage } from './BrokerAnalytics';
import JmxMetrics from './JmxMetrics';

afterEach(cleanup);

it('различает частичный охват, сбой и отсутствие настроек', async () => {
  await i18n.changeLanguage('en');
  const { rerender } = render(<SourceCoverage name="JMX" count={5} total={7} configured />);
  expect(screen.getByText('JMX · 5/7').dataset.state).toBe('partial');
  rerender(<SourceCoverage name="JMX" count={0} total={7} configured />);
  expect(screen.getByText('JMX · 0/7').dataset.state).toBe('down');
  rerender(<SourceCoverage name="JMX" count={0} total={7} configured={false} />);
  expect(screen.getByText('JMX · Not configured').dataset.state).toBe('unconfigured');
});

it('сохраняет техническое имя и описывает именно локальное время запроса', async () => {
  await i18n.changeLanguage('en');
  render(<JmxMetrics brokerId={1} configured status="timeout" samples={[{
    brokerId: 1, at: '2026-12-07T00:01:00Z', status: 'connected',
    values: { 'jvm.DaemonThreadCount': 36, 'kafka.FetchConsumer.LocalTimeMs.p95': 10 },
  }, { brokerId: 1, at: '2026-12-07T00:02:00Z', status: 'timeout' }]} />);
  expect(screen.getByText('Number of JVM daemon threads')).toBeTruthy();
  expect(screen.getByText('FetchConsumer.LocalTimeMs.p95')).toBeTruthy();
  expect(screen.getByText(/95th percentile · Local request processing/)).toBeTruthy();
  expect(screen.getAllByText('JMX · 0/1')).toHaveLength(2);
});

it('показывает три группы метрик каждого брокера при увеличении', async () => {
  await i18n.changeLanguage('en');
  const base = { brokerStatus: 'online', leaderCount: 0, replicaCount: 0, isrCount: 0, diskUsage: 10, diskTotal: 100 } as const;
  const brokers: Broker[] = [
    { ...base, id: 1, address: 'one:9092', hostMetrics: {
      hostId: 'one', logicalCpus: 2, cpu: 25, ramUsed: 75, ramTotal: 100,
      rxBytesPerSecond: 0, txBytesPerSecond: 0,
      filesystems: { disk: { total_bytes: 100 * 2 ** 30, used_bytes: 20 * 2 ** 30, available_bytes: 80 * 2 ** 30 } },
    } },
    { ...base, id: 2, address: 'two:9092' },
  ];
  render(<BrokerMetrics brokers={brokers} stale={false} samples={[
    { brokerId: 1, at: '2026-11-30T00:00:00Z', status: 'connected', vmVersion: '17.0.21', values: {
      'jvm.ThreadCount': 123, 'kafka.Produce.TotalTimeMs.p95': 42,
    } },
    { brokerId: 1, at: '2026-11-30T00:01:00Z', status: 'timeout' },
  ]} />);
  expect(screen.queryByRole('region', { name: 'Broker #1' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
  const first = screen.getByRole('region', { name: 'Broker #1' });
  const second = screen.getByRole('region', { name: 'Broker #2' });
  expect(first.querySelectorAll('.broker-source-grid > section')).toHaveLength(3);
  expect(second.querySelectorAll('.broker-source-grid > section')).toHaveLength(3);
  expect(within(first).getByText('25%')).toBeTruthy();
  expect(within(first).getByTitle('Disk · 20%')).toBeTruthy();
  expect(within(first).getByText('123')).toBeTruthy();
  expect(within(first).getByText('42 ms')).toBeTruthy();
  expect(within(second).queryByText('123')).toBeNull();
  expect(within(second).queryByText('42 ms')).toBeNull();
  expect(within(second).getByText('two:9092')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'Broker #1' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Cluster metrics' })).toBeTruthy();
});

it('показывает объём из снимка Kafka без выдуманной SSH-истории', async () => {
  await i18n.changeLanguage('en');
  const { container } = render(<BrokerHistory brokerId={2} range={{ type: 'relative', id: '15m' }} history={{}}
    snapshotDisk={{ used: 4, total: 16, percent: 25, available: null, source: 'peakDisk' }} />);
  expect(screen.getByText('4.3 / 17.2 GB · 25%')).toBeTruthy();
  expect(screen.getByText(/DescribeLogDirs/)).toBeTruthy();
  expect(container.querySelector('.brokers-metric-sparkline')).toBeNull();
  expect(container.querySelector<HTMLElement>('.brokers-disk-meter > span')?.style.width).toBe('25%');
});

it('для исторического диска использует объём и процент одного SSH-замера брокера', async () => {
  await i18n.changeLanguage('en');
  const batch = '2026-12-07T00:01:00Z';
  const history = { 2: [{ batch, hostId: 'two', filesystems: {
    disk: { used_bytes: 2e9, total_bytes: 8e9, available_bytes: 6e9 },
  } }] };
  render(<BrokerHistory brokerId={2} history={history} snapshotDisk={null}
    range={{ type: 'absolute', from: '2026-12-07T00:00:00Z', to: '2026-12-07T01:00:00Z' }} />);
  expect(screen.getByText('2 / 8 GB · 25%')).toBeTruthy();
});

it('отличает ожидание первого измерения от сбоя и полного подключения', async () => {
  await i18n.changeLanguage('en');
  const { rerender } = render(<SourceCoverage name="JMX" count={0} total={7} configured pending />);
  expect(screen.getByText('JMX · Configured, awaiting data').dataset.state).toBe('configured');
  rerender(<SourceCoverage name="JMX" count={7} total={7} configured />);
  expect(screen.getByText('JMX · 7/7').dataset.state).toBe('full');
  rerender(<SourceCoverage name="JMX" count={0} total={7} />);
  expect(screen.getByText('JMX · Status unknown').dataset.state).toBe('unknown');
});

it('размещает статусы в заголовках и показывает версии Kafka без SSH/JMX', async () => {
  await i18n.changeLanguage('en');
  const base = { brokerStatus: 'online', leaderCount: 0, replicaCount: 0, isrCount: 0, diskUsage: 0, diskTotal: 0 } as const;
  const { container } = render(<BrokerMetrics brokers={[
    { ...base, id: 1, address: 'one:9092', version: '4.3.2' },
    { ...base, id: 2, address: 'two:9092', version: '4.2.0' },
  ]} stale={false} sshConfigured={false} jmxAvailability={{ id: 'one', revision: 1, configured: false, statuses: {} }} />);
  expect(container.querySelectorAll('.broker-source-heading > .broker-source-coverage')).toHaveLength(3);
  expect(container.querySelectorAll('.broker-source-heading h3 .panel-info-trigger')).toHaveLength(3);
  expect(screen.getByText('4.3.2').previousElementSibling?.textContent).toBe('№1');
  expect(screen.getByText('4.2.0').previousElementSibling?.textContent).toBe('№2');
  expect(screen.getAllByText('JMX · Not configured')).toHaveLength(2);
});

it('суммирует свежие JVM разных брокеров по обе стороны границы окна графика', async () => {
  await i18n.changeLanguage('en');
  const base = { brokerStatus: 'online', leaderCount: 0, replicaCount: 0, isrCount: 0, diskUsage: 0, diskTotal: 0 } as const;
  render(<BrokerMetrics brokers={[1, 2, 3].map(id => ({ ...base, id, address: 'broker-' + id }))} stale={false}
    samples={[
      { brokerId: 1, at: '2026-12-13T00:00:29Z', status: 'connected', vmVersion: '17', values: { 'jvm.ThreadCount': 100, 'kafka.Produce.RequestsPerSec': 10 } },
      { brokerId: 2, at: '2026-12-13T00:00:31Z', status: 'connected', vmVersion: '17', values: { 'jvm.ThreadCount': 200, 'kafka.Produce.RequestsPerSec': 20 } },
      { brokerId: 3, at: '2026-12-12T23:58:00Z', status: 'connected', values: { 'jvm.ThreadCount': 999 } },
    ]} />);
  expect(screen.getByText('300')).toBeTruthy();
  expect(screen.getByText('30 requests/s')).toBeTruthy();
  expect(screen.queryByText('999')).toBeNull();
});

it('не выдумывает максимум Non-Heap и нормализует GC только в пределах одной JVM', async () => {
  await i18n.changeLanguage('en');
  const broker={id:1,address:'one:9092',brokerStatus:'online',leaderCount:0,replicaCount:0,isrCount:0,diskUsage:0,diskTotal:0} as Broker;
  const prior={brokerId:1,at:'2026-12-13T00:00:00Z',status:'connected',values:{'jvm.StartTime':1000,'jvm.gc.test.CollectionTime':100}};
  const sample={brokerId:1,at:'2026-12-13T00:00:10Z',status:'connected',values:{'jvm.StartTime':1000,'jvm.gc.test.CollectionTime':120,'jvm.heap.used':5e8,'jvm.heap.max':1e9,'jvm.nonHeap.used':420e6,'jvm.nonHeap.max':-1}};
  const {container,rerender}=render(<BrokerMetrics brokers={[broker]} stale={false} samples={[prior,sample]}/>);
  expect(screen.getByText('420 MB / N/A')).toBeTruthy();
  expect(screen.queryByRole('progressbar',{name:'Non-Heap memory'})).toBeNull();
  expect(screen.getByText('2 ms/s')).toBeTruthy();
  rerender(<BrokerMetrics brokers={[broker]} stale={false} samples={[prior,{...sample,values:{...sample.values,'jvm.StartTime':2000,'jvm.nonHeap.max':840e6}}]}/>);
  expect(screen.getByText('420 / 840 MB (50%)')).toBeTruthy();
  expect(screen.getByRole('progressbar',{name:'Non-Heap memory'}).getAttribute('max')).toBe('840000000');
  expect(screen.getByText('Garbage collection time (GC)').closest('.broker-source-row')?.textContent).toContain('N/A');
  expect(container.querySelector('.broker-threads .brokers-metric-sparkline')).toBeTruthy();
});

it('группирует версии Java диапазоном и показывает реальную историю обоих видов трафика', async () => {
  await i18n.changeLanguage('en');
  const base={brokerStatus:'online',leaderCount:0,replicaCount:0,isrCount:0,diskUsage:0,diskTotal:0} as const;
  const brokers=[2,3,4,5,6,7].map(id=>({...base,id,address:'broker-'+id,hostMetrics:{hostId:'host-'+id,rxBytesPerSecond:2**20,txBytesPerSecond:2**21}}));
  const samples=[0,10].flatMap(second=>brokers.map(broker=>({brokerId:broker.id,at:new Date(Date.UTC(2026,11,13,0,0,second)).toISOString(),status:'connected',vmVersion:'17.0.21',values:{'jvm.ThreadCount':100,'kafka.BytesInPerSec':2**20,'kafka.BytesOutPerSec':2**21}})));
  const history=Object.fromEntries(brokers.map(broker=>[broker.id,[0,10].map(second=>({batch:new Date(Date.UTC(2026,11,13,0,0,second)).toISOString(),...broker.hostMetrics}))]));
  const {container}=render(<BrokerMetrics brokers={brokers} stale={false} samples={samples} history={history} range={{type:'absolute',from:'2026-12-13T00:00:00Z',to:'2026-12-13T00:01:00Z'}}/>);
  expect(screen.getByText('№2–7')).toBeTruthy();
  expect(screen.getAllByText('6 MiB/s')).toHaveLength(2);
  expect(screen.getAllByText('12 MiB/s')).toHaveLength(2);
  expect(container.querySelectorAll('.broker-traffic-cards')).toHaveLength(2);
  expect(container.querySelectorAll('.broker-traffic-cards polyline').length).toBeGreaterThan(0);
});
