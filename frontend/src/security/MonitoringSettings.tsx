import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FiChevronDown, FiPlus, FiRefreshCw, FiSave, FiTerminal, FiTrash2 } from 'react-icons/fi';
import { useCluster, type KafkaCluster } from '../contexts/ClusterContext';
import { ownerFetch } from '../security/ownerSession';

interface Target { brokerId: number; endpoint: string; hostKey: string }
interface MonitorConfig {
  publicKey: string;
  targets: Target[];
  history: Record<string, { status: string }[]>;
}

const probeStatuses = new Set(['connected', 'unavailable', 'timeout', 'authenticationFailed', 'hostKeyMismatch',
  'forbidden', 'permissionDenied', 'handlerError', 'notConfigured']);

function ProfileMonitoring({ profile }: { profile: KafkaCluster }) {
  const { t } = useTranslation();
  const { applyProfileRevision } = useCluster();
  const [config, setConfig] = useState<MonitorConfig>();
  const [targets, setTargets] = useState<Target[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState<number>();
  const [diagnostics, setDiagnostics] = useState<Record<number, string>>({});
  const probeRequest = useRef<AbortController>(null);
  const targetListId = useId();
  const targetList = useRef<HTMLDivElement>(null);
  const focusNewTarget = useRef(false);
  const id = profile.id;
  const revision = profile.revision;
  useEffect(() => () => probeRequest.current?.abort(), []);

  useEffect(() => {
    const request = new AbortController();
    ownerFetch('/api/monitoring/ssh', { signal: request.signal, headers: {
      'X-Kafka-Profile-ID': id, 'X-Kafka-Profile-Revision': String(revision),
    }}).then(async response => {
      if (!response.ok) throw new Error();
      const data: MonitorConfig = await response.json();
      if (!request.signal.aborted) { setConfig(data); setTargets(data.targets); }
    }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [id, revision]);

  useEffect(() => {
    if (!focusNewTarget.current) return;
    focusNewTarget.current = false;
    targetList.current?.lastElementChild?.querySelector('input')?.focus();
  }, [targets.length]);

  function change(index: number, update: Partial<Target>) {
    setTargets(rows => rows.map((row, i) => i === index ? { ...row, ...update } : row));
  }

  async function check(brokerId: number) {
    if (probeRequest.current) return;
    const request = new AbortController();
    probeRequest.current = request;
    setChecking(brokerId);
    let status = 'unavailable';
    try {
      const response = await ownerFetch('/api/monitoring/ssh', {
        method: 'POST', signal: request.signal, body: JSON.stringify({ brokerId }),
        headers: { 'Content-Type': 'application/json', 'X-Kafka-Profile-ID': id, 'X-Kafka-Profile-Revision': String(revision) },
      });
      if (response.ok) {
        const data = await response.json();
        if (probeStatuses.has(data.status)) status = data.status;
      } else if (response.status === 429) status = 'checkBusy';
      else if (response.status === 409) status = 'checkRevision';
    } catch {
      // Отображаем безопасный статус без текста сетевой ошибки.
    } finally {
      probeRequest.current = null;
      if (!request.signal.aborted) {
        setChecking(undefined);
        setDiagnostics(previous => ({ ...previous, [brokerId]: status }));
      }
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFailed(false);
    try {
      const response = await ownerFetch('/api/monitoring/ssh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Kafka-Profile-ID': id, 'X-Kafka-Profile-Revision': String(revision) },
        body: JSON.stringify({ targets }),
      });
      if (!response.ok) throw new Error();
      const metadata = await response.json();
      if (metadata.id !== id || metadata.revision !== (revision ?? 0) + 1) throw new Error();
      applyProfileRevision(id, metadata.revision);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }

  return <details className="settings-block monitoring-settings">
    <summary className="monitoring-settings-summary">
      <FiTerminal className="monitoring-settings-icon" aria-hidden />
      <span className="monitoring-settings-heading">
        <strong>{t('monitoring.title')}</strong>
        <small>{profile.name}</small>
      </span>
      <FiChevronDown className="monitoring-settings-chevron" aria-hidden />
    </summary>
    {failed && <p className="version-update-error" role="alert">{t('monitoring.error')}</p>}
    {config && <form className="monitoring-form" onSubmit={save}>
      <p>{t('monitoring.hint')}</p>
      {config.publicKey && <label className="monitoring-field">
        <span>{t('monitoring.publicKey')}</span>
        <textarea className="monitoring-key" rows={2} readOnly value={config.publicKey} spellCheck={false} />
      </label>}
      <div className="monitoring-targets-heading">
        <h4 id={targetListId}>{t('monitoring.targets')}</h4>
        <span>{targets.length}</span>
      </div>
      {targets.length === 0 && <p>{t('monitoring.noTargets')}</p>}
      {targets.length > 0 && <div className="monitoring-targets" ref={targetList} role="region" aria-labelledby={targetListId} tabIndex={0}>
      {targets.map((row, index) => {
        const saved = config.targets.some(target => target.brokerId === row.brokerId && target.endpoint === row.endpoint && target.hostKey === row.hostKey);
        const latest = saved ? config.history[row.brokerId]?.at(-1) : undefined;
        const lastStatus = diagnostics[row.brokerId] ?? latest?.status;
        const status = !saved ? 'unsaved' : checking === row.brokerId ? 'checking'
          : diagnostics[row.brokerId] ?? (lastStatus && probeStatuses.has(lastStatus) ? lastStatus : latest ? 'unavailable' : 'pending');
        return <fieldset className="monitoring-target" key={index} disabled={saving}>
          <div className="monitoring-target-fields">
            <label className="monitoring-field">
              <span>{t('monitoring.brokerId')}</span>
              <input type="number" min="0" step="1" required
                value={Number.isFinite(row.brokerId) ? row.brokerId : ''}
                onChange={event => change(index, { brokerId: event.currentTarget.valueAsNumber })} />
            </label>
            <label className="monitoring-field">
              <span>{t('monitoring.endpoint')}</span>
              <input required value={row.endpoint} placeholder="broker.example:22" autoComplete="off" spellCheck={false}
                onChange={event => change(index, { endpoint: event.currentTarget.value })} />
            </label>
          </div>
          <label className="monitoring-field">
            <span>{t('monitoring.hostKey')}</span>
            <textarea className="monitoring-key" rows={2} required value={row.hostKey}
              placeholder="ssh-ed25519 AAAA…" spellCheck={false}
              onChange={event => change(index, { hostKey: event.currentTarget.value })} />
          </label>
          <div className="monitoring-target-footer">
            <span className="monitoring-status" data-status={status} role="status">{t('monitoring.' + status)}</span>
            <div className="monitoring-target-actions">
            <button className="settings-action-button" type="button" disabled={!saved || checking !== undefined} onClick={() => void check(row.brokerId)}>
              <FiRefreshCw aria-hidden /> {t('monitoring.check')}
            </button>
            <button className="settings-action-button" type="button" onClick={() => setTargets(rows => rows.filter((_, i) => i !== index))}>
              <FiTrash2 aria-hidden /> {t('monitoring.remove')}
            </button>
            </div>
          </div>
        </fieldset>;
      })}
      </div>}
      <div className="monitoring-form-actions">
        <button className="settings-action-button" type="button" disabled={saving || targets.length >= 64}
          onClick={() => {
            focusNewTarget.current = true;
            setTargets(rows => [...rows, { brokerId: NaN, endpoint: '', hostKey: '' }]);
          }}>
          <FiPlus aria-hidden /> {t('monitoring.add')}
        </button>
        <button className="settings-action-button primary" type="submit" disabled={saving || JSON.stringify(targets) === JSON.stringify(config.targets)}>
          <FiSave aria-hidden /> {t('monitoring.save')}
        </button>
      </div>
    </form>}
  </details>;
}

export default function MonitoringSettings() {
  const { currentCluster } = useCluster();
  return currentCluster && <ProfileMonitoring key={currentCluster.id + ':' + currentCluster.revision} profile={currentCluster} />;
}
