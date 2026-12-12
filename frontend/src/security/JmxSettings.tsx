import MonitoringHeading from './MonitoringHeading';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FiPlus, FiSave, FiTrash2 } from 'react-icons/fi';
import { useCluster, type KafkaCluster } from '../contexts/ClusterContext';
import { ownerFetch } from './ownerSession';

type Target = { brokerId: number; host: string; registryPort: number; serverPort: number };
type Config = {
  enabled: boolean; username: string; ca: string; clientCert?: string; intervalSeconds: number;
  timeoutSeconds: number; registryPort: number; serverPort: number; targets: Target[];
};
type ResponseConfig = Config & { available: boolean; hasPassword: boolean; hasClientKey: boolean; revision: number; statuses:Record<number,string> };

function ProfileJmxSettings({ profile }: { profile: KafkaCluster }) {
  const { t } = useTranslation();
  const { applyProfileRevision } = useCluster();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<ResponseConfig>();
  const [form, setForm] = useState<Config>();
  const [password, setPassword] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [readingKey, setReadingKey] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const active = useRef<AbortController | null>(null);
  const [checks,setChecks]=useState<Record<number,string>>({});
  const headers = { 'Content-Type': 'application/json', 'X-Kafka-Profile-ID': profile.id,
    'X-Kafka-Profile-Revision': String(profile.revision) };
  useEffect(() => { const request=new AbortController(); active.current=request; return ()=>request.abort(); }, []);
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    ownerFetch('/api/monitoring/jmx', { headers, signal: request.signal }).then(async response => {
      if (!response.ok) throw Error();
      const data: ResponseConfig = await response.json();
      if (request.signal.aborted) return;
      const { available, hasPassword, hasClientKey, revision, statuses, ...config } = data;
      setSaved(data); setForm(config);
    }).catch(() => { if (!request.signal.aborted) setStatus('error'); });
    return () => request.abort();
  }, [open, profile.id, profile.revision]);
  function change<K extends keyof Config>(field: K, value: Config[K]) {
    setStatus('');
    setChecks({});
    setForm(old => old && ({ ...old, [field]: value }));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form || busy || readingKey) return;
    if (form.enabled && !form.targets?.length) { setStatus('needTarget'); return; }
    if (form.timeoutSeconds >= form.intervalSeconds) { setStatus('badTimeout'); return; }
    if (form.clientCert?.trim() && !key && !saved?.hasClientKey) { setStatus('needKey'); return; }
    if (key && !form.clientCert?.trim()) { setStatus('needCert'); return; }
    if (key && !key.trimStart().startsWith('-----BEGIN PRIVATE KEY-----')) { setStatus('badKey'); return; }
    if (new Set(form.targets?.map(v=>v.brokerId)).size !== (form.targets?.length ?? 0)) { setStatus('duplicateId'); return; }
    setStatus('');
    setBusy(true);
    try {
      const response = await ownerFetch('/api/monitoring/jmx', { method:'PUT', headers, signal:active.current!.signal,
        body: JSON.stringify({ ...form, password: password || undefined, clientKey: form.clientCert ? key || undefined : '' }) });
      if (!response.ok) { setStatus(response.status === 409 ? 'conflict' : response.status === 400 ? 'invalid' : 'error'); return; }
      const data = await response.json();
      if (data.id !== profile.id || data.revision !== (profile.revision ?? 0)+1) throw Error();
      setPassword(''); setKey(''); setChecks({}); setStatus('savedOk');
      if (keyInput.current) keyInput.current.value = '';
      applyProfileRevision(profile.id,data.revision);
    } catch { if (!active.current!.signal.aborted) setStatus('error'); }
    finally { if (!active.current!.signal.aborted) setBusy(false); }
  }
  async function check(id:number) {
    setBusy(true);
    try {
      const response = await ownerFetch('/api/monitoring/jmx', { method:'POST',headers, signal:active.current!.signal,body:JSON.stringify({brokerId:id}) });
      const result=response.ok ? (await response.json()).status : response.status===429?'busy':'error';
      if (!active.current!.signal.aborted) setChecks(old=>({...old,[id]:result}));
    } catch { if (!active.current!.signal.aborted) setStatus('error'); }
    finally { if (!active.current!.signal.aborted) setBusy(false); }
  }
  const targets = form?.targets ?? [];
  function row(i:number, patch:Partial<Target>) { change('targets',targets.map((v,k)=>i===k?{...v,...patch}:v)); }
  return <details className="settings-block monitoring-settings" onToggle={e => { if (e.currentTarget.open) setOpen(true); }}>
    <MonitoringHeading source="jmx" profile={profile.name} />
    <p className="monitoring-active-profile">{t('cluster')}: <strong>{profile.name}</strong></p>
    {!form && status && <p role="status">{t('jmx.'+status)}</p>}
    {saved && !saved.available && <p>{t('jmx.variant')}</p>}
    {saved?.available && form && <form className="monitoring-form" onSubmit={submit}>
      <label><input type="checkbox" checked={form.enabled} onChange={e=>change('enabled',e.target.checked)} /> {t('jmx.enabled')}</label>
      <div className="monitoring-target-fields">
        {(['registryPort','serverPort','intervalSeconds','timeoutSeconds'] as const).map(k=><label className="monitoring-field" key={k}>{t('jmx.'+k)}
          <input type="number" min={k==='intervalSeconds'?15:1} max={k==='intervalSeconds'?600:k==='timeoutSeconds'?30:65535}
            required value={form[k] || ''} onChange={e=>change(k,Number(e.target.value))} /></label>)}
      </div>
      <label className="monitoring-field">{t('jmx.user')}<input value={form.username} required={form.enabled} onChange={e=>change('username',e.target.value)} /></label>
      <label className="monitoring-field">{t('jmx.password')}<input type="password" autoComplete="new-password" value={password}
        required={form.enabled && !saved.hasPassword} placeholder={saved.hasPassword?t('jmx.saved'):''} onChange={e=>setPassword(e.target.value)} /></label>
      <label className="monitoring-field">{t('jmx.ca')}<textarea required={form.enabled} rows={2} value={form.ca} onChange={e=>change('ca',e.target.value)} /></label>
      <label className="monitoring-field">{t('jmx.cert')}<textarea rows={2} value={form.clientCert ?? ''} onChange={e=>change('clientCert',e.target.value)} /></label>
      <label className="monitoring-field">{t('jmx.key')}<input ref={keyInput} type="file" accept=".pem,.key" disabled={readingKey || busy} onChange={async e=>{
        const file=e.target.files?.[0]; setKey(''); setStatus('');
        if (!file) return;
        if (file.size > 32768) { setStatus('badKey'); return; }
        setReadingKey(true);
        try { setKey(await file.text()); } catch { setStatus('badKey'); }
        finally { setReadingKey(false); }
      }} />{saved.hasClientKey && <small>{t('jmx.saved')}</small>}</label>
      <p>{t('jmx.defaults')}</p>
      <div className="monitoring-targets">{targets.map((target,i)=>{
        const connectionStatus = checks[target.brokerId] ?? saved.statuses?.[target.brokerId] ?? 'pending';
        return <fieldset key={i} className="monitoring-target" disabled={busy}>
        <div className="monitoring-target-fields">
          <label className="monitoring-field">{t('monitoring.brokerId')}<input type="number" required min={0} value={target.brokerId}
            onChange={e=>row(i,{brokerId:e.target.valueAsNumber})} /></label>
          <label className="monitoring-field">{t('jmx.host')}<input required value={target.host} onChange={e=>row(i,{host:e.target.value})} /></label>
          {(['registryPort','serverPort'] as const).map(k=><label key={k} className="monitoring-field">{t('jmx.'+k)}
            <input type="number" min={1} max={65535} value={target[k]||''} placeholder={String(form[k])} onChange={e=>row(i,{[k]:Number(e.target.value)})} /></label>)}
        </div><div className="monitoring-target-footer"><span className="monitoring-status" data-status={connectionStatus} role="status">{t('jmx.' + connectionStatus)}</span><div className="monitoring-target-actions">
          <button className="settings-action-button" type="button" disabled={!saved.enabled || password!=='' || key!=='' ||
            readingKey || saved.revision !== profile.revision || JSON.stringify(targets)!==JSON.stringify(saved.targets) || Object.entries(form).some(([k,v])=>k!=='targets' && v!==saved[k as keyof Config])}
            onClick={()=>void check(target.brokerId)}>{t('monitoring.check')}</button>
          <button className="settings-action-button" type="button" onClick={()=>change('targets',targets.filter((_,k)=>k!==i))}><FiTrash2 />{t('monitoring.remove')}</button>
        </div></div></fieldset>;
      })}</div>
      <div className="monitoring-form-actions"><button type="button" className="settings-action-button" disabled={busy || targets.length>=64}
        onClick={()=>change('targets',[...targets,{brokerId:Math.max(-1,...targets.map(v=>v.brokerId))+1,host:'',registryPort:0,serverPort:0}])}><FiPlus />{t('monitoring.add')}</button>
        <button className="settings-action-button primary" disabled={busy || readingKey || saved.revision !== profile.revision}><FiSave />{t('monitoring.save')}</button></div>
      {status && <p role="status">{t('jmx.'+status)}</p>}
    </form>}
  </details>;
}
export default function JmxSettings() {
  const { currentCluster } = useCluster();
  return !currentCluster ? <MonitoringHeading source="jmx" /> : <ProfileJmxSettings key={currentCluster.id} profile={currentCluster} />;
}
