import i18n from '../i18n';

export type Summary = { min:number; max:number; avg:number; last:number; count:number };
export type Historical = { statistics?: Record<string, Summary>; resolution?: number };

// Символ не пересекается с именами топиков и групп в данных Recharts.
export const summaryKey = Symbol('history');

export function summaryText(stat?: Summary, factor = 1) {
  if (!stat || !Number.isFinite(stat.count) || stat.count <= 0 ||
    ![stat.min,stat.max,stat.avg,stat.last].every(Number.isFinite)) return '';
  const fmt = new Intl.NumberFormat(i18n.language,{maximumFractionDigits:2});
  const show = (n:number) => fmt.format(n*factor);
  return i18n.t('metricStorage.stats',{min:show(stat.min),max:show(stat.max),avg:show(stat.avg),last:show(stat.last),count:stat.count});
}

// Независимые экстремумы брокеров нельзя складывать как синхронные замеры.
export function brokerSummary(rows: (Historical & {brokerId:number})[] | undefined, key:string) {
  return rows?.flatMap(row=>{
    const text=summaryText(row.statistics?.[key]);
    return text ? ['#'+row.brokerId+' · '+text] : [];
  }).join('\n') ?? '';
}
