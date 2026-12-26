import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FiChevronDown, FiDatabase, FiRefreshCw } from 'react-icons/fi';
import { ownerFetch } from './ownerSession';

const path = '/api/metrics/storage';
const MiB = 2 ** 20;
type Options = {enabled: boolean; retentionHours: number; diskBytes: number};
type Config = {settings: Options; restartRequired: boolean; canEdit: boolean};
type Status = {
  state: 'healthy'|'degraded'|'disabled'|'error'; active: Options; recovery?: string;
  pending?: number; queueLimit: number; freeBytes?: number; fileBytes?: number; lowSpace?: boolean;
  lastCleanup?: string; dropped?: number; deleted?: number; aggregated?: number; writeErrors?: number;
};

export default function MetricStorageSettings() {
  const { t, i18n } = useTranslation();
  const label = (name: string) => t('metricStorage.' + name);
  const [config, setConfig] = useState<Config>();
  const [draft, setDraft] = useState<Options>();
  const [status, setStatus] = useState<Status>();
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const reducing = !!config && !!draft && draft.retentionHours < config.settings.retentionHours;
  const changed = config && draft && (draft.enabled !== config.settings.enabled ||
    draft.retentionHours !== config.settings.retentionHours || draft.diskBytes !== config.settings.diskBytes);
  async function load(save = false) {
    request.current?.abort();
    request.current = new AbortController();
    const { signal } = request.current;
    setBusy(true);
    setNotice('');
    try {
      const response = await ownerFetch(path, {signal, cache:'no-store', ...(save ? {
        method:'PUT', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({settings:draft, expected:config?.settings, confirmReduction:confirmed})
      } : {})});
      if (!response.ok) {
        if (!save && !signal.aborted) {setConfig(undefined);setStatus(undefined);}
        if (!signal.aborted) setNotice(response.status === 409 ? 'conflict' : save ? 'failed' : 'unavailable');
        return;
      }
      const next: Config = await response.json();
      const legacy = !Number.isInteger(next.settings.retentionHours);
      if (legacy) {
        next.canEdit = false;
        next.settings.retentionHours = Math.min(72, ((next.settings as Options & {retentionDays?: number}).retentionDays ?? 3)*24);
      }
      if (signal.aborted) return;
      setConfig(next);
      setDraft(next.settings);
      setConfirmed(false);
      if (legacy) setNotice('legacy');
      else if (save) setNotice('saved');
      const health = await ownerFetch(path + '/status', {signal, cache:'no-store'}).then(r => r.ok ? r.json() : undefined).catch(() => undefined);
      if (!signal.aborted) setStatus(health);
    } catch {
      if (!signal.aborted) setNotice(save ? 'failed' : 'unavailable');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const na = label('unavailableValue');
  const number = new Intl.NumberFormat(i18n.language, {maximumFractionDigits:2});
  const size = (n?: number) => n == null ? na : number.format(n/MiB) + ' ' + label('mib');
  const hours = (count: number) => t('metricStorage.hours', {count});
  const fields = status && {
    state: label(status.state), active: status.active.retentionHours ? hours(status.active.retentionHours) : na,
    used: size(status.fileBytes) + ' / ' + size(status.active.diskBytes), free:size(status.freeBytes),
    queue: status.pending == null ? na : number.format(status.pending) + ' / ' + number.format(status.queueLimit),
    dropped:status.dropped, writeErrors:status.writeErrors, deleted:status.deleted, aggregated:status.aggregated,
    lastCleanup:status.lastCleanup ? new Date(status.lastCleanup).toLocaleString(i18n.language) : na,
    recovery:status.recovery ? label(status.recovery) : na
  };
  return <details className="settings-block monitoring-settings metric-storage" onToggle={event => {
    if (event.currentTarget.open && !config && !busy) void load();
  }}>
    <summary className="monitoring-settings-summary"><FiDatabase aria-hidden/>
      <span className="monitoring-settings-heading"><strong>{label('title')}</strong><small>{label('hint')}</small></span>
      <FiChevronDown className="monitoring-chevron" aria-hidden/>
    </summary>
    <form className="monitoring-form" onSubmit={event => {event.preventDefault(); if(config?.canEdit && changed && !busy && (!reducing || confirmed)) void load(true);}}>
      {config && draft && <>
        <fieldset disabled={busy || !config.canEdit} className="storage-controls">
          <label><input type="checkbox" role="switch" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/> {label('enabled')}</label>
          <div className="monitoring-field" role="radiogroup" aria-label={label('days')}>{label('days')}
            <div className="storage-period">{[1,6,24,72].map(n=><label key={n}>
              <input type="radio" name="retention" checked={draft.retentionHours===n} onChange={()=>{setDraft({...draft,retentionHours:n});setConfirmed(false);}}/>{hours(n)}
            </label>)}
            </div>
          </div>
          <label className="monitoring-field">{label('budget')}<input type="number" min={64} max={2**30} required
            value={draft.diskBytes/MiB || ''} onChange={e=>setDraft({...draft,diskBytes:Number(e.target.value)*MiB})}/></label>
        </fieldset>
        <p>{label('resolution')}</p>
        {reducing && <label><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {label('confirm')}</label>}
        {config.restartRequired && <p role="status">{label('restart')}</p>}
        {status?.lowSpace && <p role="alert">{label('low')}</p>}
        {fields ? <dl className="storage-health" data-state={status?.state}>{Object.entries(fields).map(([name,value]) =>
          <div key={name}><dt>{label(name)}</dt><dd>{value ?? na}</dd></div>)}</dl> : !busy && <p role="status">{label('noStatus')}</p>}
      </>}
      <div className="monitoring-form-actions">
        <span role="status">{busy ? label('load') : notice ? label(notice) : ''}</span>
        <button type="button" className="settings-action-button" disabled={busy} onClick={()=>void load()}><FiRefreshCw aria-hidden/>{label('refresh')}</button>
        {config && (config.canEdit ? <button className="settings-action-button primary" disabled={!changed || busy || (reducing && !confirmed)}>{label('save')}</button> : <span>{label('readonly')}</span>)}
      </div>
    </form>
  </details>;
}
