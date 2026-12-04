import { useTranslation } from 'react-i18next';
import { jmxUnit, type JmxSample } from '../jmx';
import { MetricSparkline } from './BrokerAnalytics';

export default function JmxMetrics({ samples, brokerId }: { samples: JmxSample[]; brokerId:number }) {
  const {t,i18n}=useTranslation();
  const rows=samples.filter(p=>p.brokerId===brokerId).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const last=rows.at(-1);
  const format=new Intl.NumberFormat(i18n.language,{maximumFractionDigits:2});
  return <>{['Kafka','JVM'].map(group=>{
    const prefix=group==='Kafka'?'kafka.':'jvm.';
    const keys=Object.keys(last?.values ?? {}).filter(k=>k.startsWith(prefix)).sort();
    return <details key={group} className="brokers-drawer-section"><summary>{group} · JMX</summary>
      {last && <small>{new Date(last.at).toLocaleString(i18n.language)} · {t('jmx.'+last.status)}</small>}
      {group==='JVM' && last?.vmVersion && <p>Java VM · {last.vmVersion}</p>}
      {keys.length ? <dl className="brokers-detail-fields">{keys.map(k=>{
        const ratio=k.endsWith('IdlePercent') || k==='jvm.ProcessCpuLoad';
        const convert=(n:number)=>ratio?n*100:n;
        return <div key={k}><dt>{k.slice(prefix.length)}</dt><dd>{k==='jvm.StartTime' ? new Date(last!.values![k]).toLocaleString(i18n.language)
          :format.format(convert(last!.values![k]))+' '+(ratio?'%':jmxUnit(k))}
          {k!=='jvm.StartTime' && <MetricSparkline percentage={ratio} values={rows.map(p=>({at:Date.parse(p.at),value:p.values?.[k]==null?null:convert(p.values[k])}))} />}</dd></div>;
      })}</dl>:<p className="brokers-empty">{t('jmx.noSamples')}</p>}</details>;
  })}</>;
}
