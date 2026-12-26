// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import i18n from '../i18n';
import MetricStorageSettings from './MetricStorageSettings';
import {MetricSparkline} from '../pages/brokers/components/BrokerAnalytics';
import {summaryText} from '../pages/historical';
import {setOwnerCSRF} from './ownerSession';

afterEach(()=>{
  cleanup(); vi.unstubAllGlobals(); setOwnerCSRF('');
  delete document.documentElement.dataset.theme;
});
const options={enabled:false,retentionHours:72,diskBytes:2**31};
const text=(name:string)=>i18n.t('metricStorage.'+name);
async function open(edit=true,available=true) {
  setOwnerCSRF('fixture');
  const fetch=vi.fn(async (url:string,init:RequestInit)=>{
    const update=init.method==='PUT';
    const status=url.endsWith('/status');
    return {ok:!status||available,json:async()=>status
      ? {state:'degraded',active:options,lowSpace:true,dropped:0}
      : {settings:update ? JSON.parse(String(init.body)).settings : options,canEdit:edit,restartRequired:update}};
  });
  vi.stubGlobal('fetch',fetch);
  const {container}=render(<MetricStorageSettings/>);
  const details=container.querySelector('details')!;
  details.open=true;
  fireEvent(details,new Event('toggle'));
  await screen.findByRole('switch');
  return fetch;
}

it.each([['ru','dark'],['en','light'],['ru','light'],['en','dark']])('хранение и пики %s %s',async(lang,theme)=>{
  document.documentElement.dataset.theme=theme;
  await i18n.changeLanguage(lang);
  const fetch=await open();
  expect(await screen.findByText(text('degraded'))).toBeTruthy();
  expect(screen.getByText(text('low'))).toBeTruthy();
  expect(screen.getByText(text('free')).nextElementSibling?.textContent).toBe(text('unavailableValue'));
  expect(screen.getByText(text('dropped')).nextElementSibling?.textContent).toBe('0');
  expect(screen.getAllByRole('radio').map(r=>r.matches(':disabled'))).toEqual([false,false,false,false]);
  expect(screen.queryByText(/Enterprise/)).toBeNull();
  expect(screen.getAllByRole('radio')[3].matches(':checked')).toBe(true);
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getAllByRole('radio')[0]);
  const save=screen.getByRole('button',{name:text('save')}) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(save);
  await screen.findByText(text('restart'));
  const put=fetch.mock.calls.find(([,init])=>init.method==='PUT')![1];
  expect(new Headers(put.headers).get('X-CSRF-Token')).toBe('fixture');
  expect(JSON.parse(String(put.body))).toMatchObject({settings:{enabled:true,retentionHours:1},confirmReduction:true});
  const stat={min:0,max:99,last:12,avg:38,count:3};
  const {container}=render(<MetricSparkline values={[{at:1,value:12,stat}]} percentage/>);
  expect(container.querySelector('title')?.textContent).toBe(summaryText(stat));
  expect(Number(container.querySelector('circle')?.getAttribute('cy'))).toBeCloseTo(3.3);
  expect(summaryText(undefined)).toBe('');
});

it('диагностика недоступна, изменение запрещено',async()=>{
  await open(false,false);
  await waitFor(()=>expect(screen.getByText(text('noStatus'))).toBeTruthy());
  expect(screen.queryByRole('button',{name:text('save')})).toBeNull();
  expect(screen.getByRole('switch').matches(':disabled')).toBe(true);
});
