import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ownerFetch } from '../../security/ownerSession';

// Срок хранения ограничивает глубину чтения, но не гарантирует наличие точек.
// Не подменяем выбранный диапазон и не блокируем доступ к короткой истории.
type Bounds = Record<string, { first: number; last: number }>;
const families: Record<string,string[]> = {
  '/groups': ['lag'],
  '/brokers': ['events', 'ssh', 'jmx'],
  '/': ['throughput','topic','lag','events','ssh','jmx'],
};

export function useHistoryHint(open: boolean, profile?: {id:string;revision?:number} | null) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'memory' | 'partial' | 'available'>('available');
  const [hours, setHours] = useState<number>();
  const [first, setFirst] = useState<number>();
  const id = profile?.id, revision = profile?.revision;
  const path = window.location.pathname;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setMode('available');
    setHours(undefined);
    setFirst(undefined);
    void ownerFetch('/api/metrics/storage/status', { signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) return;
        const { active, state } = await response.json();
        if (signal.aborted) return;
        const memory = active?.enabled === false || state === 'disabled';
        const limit = active?.retentionHours ?? active?.retentionDays * 24;
        const retention = Math.min(72, Number.isInteger(limit) && limit > 0 ? limit : 72);
        if (id && revision && active?.retentionHours) {
          try {
            const result = await ownerFetch('/api/overview/history-bounds', {
              signal, cache:'no-store', headers: {
                'X-Kafka-Profile-ID':id, 'X-Kafka-Profile-Revision':String(revision)
              }
            });
            if (result.status === 409) return;
            if (result.ok) {
              const {ram,disk,partial}: {ram:Bounds;disk:Bounds;partial:boolean} = await result.json();
              // Объединение, а не пересечение: короткая серия не скрывает длинную.
              const relevant = families[path === '/overview' ? '/' : path] ?? [];
              const starts = relevant.flatMap(f => [ram?.[f]?.first, disk?.[f]?.first])
                .filter((n): n is number => Number.isFinite(n) && n > 0);
              if (!signal.aborted && !partial && starts.length) setFirst(Math.min(...starts));
            }
          } catch { /* При недоступной диагностике используем только срок хранения. */ }
        }
        if (signal.aborted) return;
        setHours(retention);
        if (memory) setMode('memory');
        else if (state !== 'healthy') setMode('partial');
      }).catch(() => { /* При ошибке оставляем абсолютный выбор закрытым. */ });
    return () => controller.abort();
  }, [open,id,revision,path]);

  const hint = (id: string) => {
    if (id !== '72h' && id !== '24h' && id !== '6h') return undefined;
    if (mode === 'memory') return t('historyRange.memory');
    if (!hours) return t('historyRange.available');
    const period = t('metricStorage.hours', { count: hours });
    return t(mode === 'partial' ? 'historyRange.partial' : 'historyRange.limit', { period });
  };
  return {hint, hours, first};
}
