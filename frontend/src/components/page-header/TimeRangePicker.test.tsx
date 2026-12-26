// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import TimeRangePicker from './TimeRangePicker';
import { DEFAULT_TIME_RANGE, RELATIVE_TIME_RANGES } from './constants';
import ConsumerLagChart from '../../pages/consumer-groups/components/ConsumerLagChart';

const dashboard = vi.hoisted(() => ({timeRange: {type:'relative'} as {type:string,from?:string,to?:string}, setTimeRange:vi.fn()}));
vi.mock('../../contexts/DashboardControlsContext', () => ({useDashboardControls:()=>dashboard}));
vi.mock('../../contexts/ClusterContext', () => ({
  useCluster: () => ({currentCluster:{id:'test', revision:1, brokers:['test']}}),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); dashboard.timeRange={type:"relative"}; });

function mockHistory(days: number, state = 'healthy') {
  const request = vi.fn(async (url:string) => ({
    ok:true, json:async () => url.endsWith('/status')
      ? {state, active:{enabled:days>0, retentionHours:days||72}}
      : {points:[]}
  }));
  vi.stubGlobal('fetch',request);
  return request;
}

it.each(['ru','en'])('Community, Enterprise и абсолютные границы (%s)', async language => {
  await i18n.changeLanguage(language);
  vi.spyOn(Date,'now').mockReturnValue(new Date('2026-03-02T11:00').getTime());
  mockHistory(72);
  const change = vi.fn();
  const {container} = render(<TimeRangePicker value={DEFAULT_TIME_RANGE} onChange={change}/>);
  const toggle = screen.getByRole('button',{name:i18n.t('headerControls.period')});
  expect(RELATIVE_TIME_RANGES.map(r=>r.id)).toEqual(['5m','15m','30m','1h','3h','6h','12h','24h','72h']);
  expect(RELATIVE_TIME_RANGES.some(r=>String(r.id)==='1d')).toBe(false);
  fireEvent.click(toggle);
  expect(screen.queryByText(/Enterprise|(?:7|30) (?:дней|days)/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:language==='ru'?'72 ч':'72 h'}));
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({type:'relative',id:'72h'}));
  fireEvent.click(toggle);
  const inputs = container.querySelectorAll('input[type=datetime-local]');
  await waitFor(()=>expect(inputs[0].matches(':disabled')).toBe(false));
  fireEvent.change(inputs[0],{target:{value:'2026-03-01T10:00'}});
  fireEvent.change(inputs[1],{target:{value:'2026-03-02T10:00'}});
  fireEvent.click(screen.getByRole('button',{name:i18n.t('interface.apply')}));
  expect(change).toHaveBeenLastCalledWith({type:'absolute',from:new Date('2026-03-01T10:00').toISOString(),to:new Date('2026-03-02T10:00').toISOString()});
});

it.each([0,1,6,24,72])('периоды доступны при глубине %i, включая режим RAM',async days=>{
  await i18n.changeLanguage('ru');
  mockHistory(days,days?'healthy':'disabled');
  render(<TimeRangePicker value={DEFAULT_TIME_RANGE} onChange={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:i18n.t('headerControls.period')}));
  const button=screen.getByRole('button',{name:'72 ч'}) as HTMLButtonElement;
  await waitFor(()=>expect(button.title).toContain(days===0?'отключено':days+' ч'));
  expect(button.disabled).toBe(false);
});

it('Consumer Lag передаёт 72h и сохраняет пустую историю',async()=>{
  const request=mockHistory(7);
  render(<ConsumerLagChart group={{name:'test'} as React.ComponentProps<typeof ConsumerLagChart>['group']}/>);
  expect(screen.queryByRole('option',{name:/Enterprise|(?:7|30) (?:дней|days)/})).toBeNull();
  for(const id of ['72h']) {
    fireEvent.change(screen.getByRole('combobox'),{target:{value:id}});
    await waitFor(()=>expect(request.mock.calls.some(([url])=>url.endsWith('consumer-lag?range='+id))).toBe(true));
    await screen.findByText(i18n.t('interface.noLagHistoryYet'));
  }
});

it.each([0,1,6,24,72])('границы календаря при глубине %i ч',async hours=>{
  const now=new Date('2026-03-05T12:00');
  vi.spyOn(Date,'now').mockReturnValue(now.getTime());
  mockHistory(hours,hours?'healthy':'disabled');
  const change=vi.fn();
  const {container}=render(<TimeRangePicker value={DEFAULT_TIME_RANGE} onChange={change}/>);
  fireEvent.click(screen.getByRole('button',{name:i18n.t('headerControls.period')}));
  const [start,end]=Array.from(container.querySelectorAll<HTMLInputElement>('input[type=datetime-local]'));
  await waitFor(()=>expect(start.disabled).toBe(false));
  expect(Date.parse(start.min)).toBe(now.getTime()-(hours||72)*3600000);
  expect(end.max).toBe('2026-03-05T12:00');
  const apply=screen.getByRole('button',{name:i18n.t('interface.apply')});
  fireEvent.change(start,{target:{value:'2026-03-01T12:00'}});
  expect(apply.matches(':disabled')).toBe(true);
  fireEvent.change(start,{target:{value:start.min}});
  fireEvent.change(end,{target:{value:end.max}});
  fireEvent.click(apply);
  expect(change).toHaveBeenCalledOnce();
});

it('Consumer Lag получает абсолютный диапазон из шапки',async()=>{
  const request=mockHistory(72);
  const from='2026-03-01T10:00:00Z',to='2026-03-03T10:00:00Z';
  dashboard.timeRange={type:'absolute',from,to};
  render(<ConsumerLagChart group={{name:'test'} as React.ComponentProps<typeof ConsumerLagChart>['group']}/>);
  await waitFor(()=>expect(request.mock.calls.some(([url])=>url.endsWith('consumer-lag?'+new URLSearchParams({from,to})))).toBe(true));
});

it.each([false,true])('границы зависят от страницы и источника, persistence=%s',async enabled=>{
  const now=new Date('2026-03-05T12:00').getTime();
  vi.spyOn(Date,'now').mockReturnValue(now);
  const span=(hours:number)=>({first:now-hours*3600000,last:now-60000});
  const fetch=vi.fn(async (url:string)=>({ok:true,json:async()=>url.endsWith('/status')
    ? {active:{enabled,retentionHours:72},state:enabled?'healthy':'disabled'}
    : {ram:{lag:span(2),ssh:span(4)},disk:enabled?{lag:span(27),ssh:span(36)}:{},partial:false}}));
  vi.stubGlobal('fetch',fetch);
  const saved=location.pathname;
  try {
    for(const [path,hours] of [['/groups',enabled?27:2],['/brokers',enabled?36:4],['/overview',enabled?36:4]] as const){
      history.replaceState(null,'',path);
      const view=render(<TimeRangePicker value={DEFAULT_TIME_RANGE} onChange={vi.fn()}/>);
      fireEvent.click(screen.getByRole('button',{name:i18n.t('headerControls.period')}));
      const input=view.container.querySelector<HTMLInputElement>('input[type=datetime-local]')!;
      await waitFor(()=>expect(Date.parse(input.min)).toBe(now-hours*3600000));
      view.unmount();
    }
  } finally {history.replaceState(null,'',saved);}
});
