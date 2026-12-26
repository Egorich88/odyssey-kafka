import { useTranslation } from 'react-i18next';
import { jmxUnit, type JmxSample } from '../jmx';
import PanelInfo from '../../../components/common/PanelInfo';
import { MetricSparkline, SourceCoverage } from './BrokerAnalytics';

export default function JmxMetrics({ samples, brokerId, configured, status, kafkaVersion }: { samples: JmxSample[]; brokerId: number; configured?: boolean; status?: string; kafkaVersion?: string }) {
  const {t,i18n}=useTranslation();
  const rows=samples.filter(p=>p.brokerId===brokerId).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const latestStatus = rows.at(-1)?.status;
  const format=new Intl.NumberFormat(i18n.language,{maximumFractionDigits:2});
  return <>{(['JVM', 'Kafka'] as const).map(group=>{
    const prefix=group==='Kafka'?'kafka.':'jvm.';
    const last = rows.findLast(point => point.status === 'connected' && Object.keys(point.values ?? {}).some(key => key.startsWith(prefix)));
    const keys=Object.keys(last?.values ?? {}).filter(k=>k.startsWith(prefix)).sort();
    return <details key={group} className="brokers-drawer-section"><summary className="broker-metric-summary">{t('brokerMetrics.' + group + 'Title')}
      <PanelInfo title={t('brokerMetrics.' + group + 'Title')} description={t('brokerMetrics.' + (group === 'JVM' ? 'jvmInfo' : 'kafkaInfo'))} />
      <SourceCoverage name="JMX" count={(status ?? (configured === undefined ? latestStatus : undefined)) === 'connected' ? 1 : 0} total={1} configured={configured} />
    </summary>
      {last && <small className="broker-jmx-updated">{t('brokerMetrics.updated', { time: new Date(last.at).toLocaleString(i18n.language) })}</small>}
      <p className="broker-jmx-version"><strong>{t(group === 'JVM' ? 'brokersPage.javaVersion' : 'brokersPage.version')}</strong> · {group === 'JVM' ? last?.vmVersion || t('brokersPage.na') : kafkaVersion || t('brokersPage.na')}</p>
      {keys.length ? <dl className="brokers-detail-fields broker-jmx-fields">{keys.map(k=>{
        const ratio=k.endsWith('IdlePercent') || k==='jvm.ProcessCpuLoad';
        const convert=(n:number)=>ratio?n*100:n;
        return <div key={k}><dt><strong>{k.slice(prefix.length)}</strong><small>{describeMetric(k, t)}</small></dt><dd>{k==='jvm.StartTime' ? new Date(last!.values![k]).toLocaleString(i18n.language)
          :format.format(convert(last!.values![k]))+' '+(ratio?'%':jmxUnit(k))}
          {k!=='jvm.StartTime' && <MetricSparkline percentage={ratio} values={rows.map(p=>({at:Date.parse(p.at),stat:p.statistics?.[k],factor:ratio?100:1,value:p.values?.[k]==null?null:convert(p.values[k])}))} />}</dd></div>;
      })}</dl>:<p className="brokers-empty">{t('jmx.noSamples')}</p>}</details>;
  })}</>;
}

function describeMetric(key: string, t: ReturnType<typeof useTranslation>['t']) {
  const [, ...parts] = key.split('.');
  const last = parts.at(-1)!;
  const [operation, phase, percentile] = parts;
  if (percentile && /^p(50|95|99)$/.test(percentile)) {
    return t('brokerMetrics.percentile', {
      percentile: percentile.slice(1), operation: t('brokerMetrics.operation.' + operation),
      phase: t('brokerMetrics.parameter.' + phase),
    });
  }
  if (phase === 'RequestsPerSec') {
    return t('brokerMetrics.operationRate', { operation: t('brokerMetrics.operation.' + operation) });
  }
  if (['heap', 'nonHeap', 'pool'].includes(operation)) {
    return t('brokerMetrics.memoryMeasure', {
      measure: t('brokerMetrics.parameter.' + last),
      area: operation === 'pool' ? parts.slice(1, -1).join('.') : t('brokerMetrics.parameter.' + operation),
    });
  }
  return t('brokerMetrics.parameter.' + last, { defaultValue: t('brokerMetrics.jmxMeasure') });
}
