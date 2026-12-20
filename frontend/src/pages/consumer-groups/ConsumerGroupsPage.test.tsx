// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import ConsumerGroupsPage from './ConsumerGroupsPage';

const { list, detail } = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn() }));
vi.mock('./services/consumer-groups.api', () => ({
  fetchConsumerGroups: list, fetchConsumerGroupDetails: detail,
}));
vi.mock('../../contexts/ClusterContext', () => ({
  useCluster: () => ({ currentCluster: { id: 'test', brokers: 'test.invalid:9092' } }),
}));
vi.mock('../../contexts/DashboardControlsContext', () => ({
  useDashboardControls: () => ({ setPageLoading: vi.fn() }),
}));
vi.mock('./components/ConsumerLagChart', () => ({ default: () => null }));
vi.mock('./components/ConsumerDonutCharts', () => ({ default: () => null }));
afterEach(cleanup);

it('обновляет открытую вкладку Offsets один раз для списка и для строки', async () => {
  let offset = 4;
  const group = () => ({ name: 'test-group', state: 'Stable', members: 1, topics: ['test-topic'], lag: 10 - offset });
  list.mockImplementation(async () => [group()]);
  detail.mockImplementation(async () => ({
    ...group(), membersDetail: [],
    offsets: [{ topic: 'test-topic', partition: 0, currentOffset: offset, endOffset: 10, lag: 10 - offset }],
  }));
  render(<ConsumerGroupsPage />);
  fireEvent.click(await screen.findByText('Offsets (1)'));
  const check = async () => {
    const row = await screen.findByRole('row', { name: 'test-topic 0 ' + offset + ' 10 ' + (10 - offset) });
    expect(row).toBeTruthy();
  };
  await check();
  for (const action of ['interface.refreshGroupList', 'interface.refreshGroupData']) {
    offset += 3;
    fireEvent.click(screen.getByTitle(i18n.t(action)));
    await check();
  }
  expect(list).toHaveBeenCalledTimes(3);
  expect(detail).toHaveBeenCalledTimes(3);
});
