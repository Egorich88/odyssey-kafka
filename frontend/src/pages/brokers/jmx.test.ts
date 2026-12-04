import { expect, it } from 'vitest';
import {jmxBuckets, type JmxSample} from './jmx';

it('оставляет один замер брокера в окне и сохраняет пропуски',()=>{
  const sample=(id:number,sec:number,values:Record<string,number>):JmxSample=>({
    brokerId:id,at:new Date(sec*1000).toISOString(),status:'connected',values
  });
  const points=jmxBuckets([sample(1,1,{'kafka.Produce.TotalTimeMs.p95':3}),
    sample(1,2,{'kafka.Produce.TotalTimeMs.p95':5,'kafka.BytesInPerSec':0,'kafka.BytesOutPerSec':0}),
    sample(2,3,{'kafka.Produce.TotalTimeMs.p95':10,'topic.orders.MessagesInPerSec':2}),
    sample(1,31,{})]);
  expect(points[0]).toMatchObject({produce:10,covered:1,incoming:0,outgoing:0,fetch:null});
  expect(points[0].topics.get('orders')).toBe(2);
  expect(points[1]).toMatchObject({incoming:null,produce:null,covered:0});
});
