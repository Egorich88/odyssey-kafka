import { FiShield, FiUpload, FiRefreshCw } from 'react-icons/fi';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Receipt { type: 'local' | 'custom' | 'letsencrypt'; expires: string }

export default function HttpsSettings() {
  const { t, i18n } = useTranslation();
  const [project, setProject] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [action, setAction] = useState<'renew' | 'replace' | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' as const };
    async function load() {
      const context = await fetch('/setup/context.json', options);
      if (!context.ok) return;
      const { project: name } = await context.json();
      if (typeof name === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(name)) setProject(name);
      else if (!import.meta.env.DEV || name !== null) return;
      const response = await fetch('/setup/status.json', options);
      if (response.ok) setReceipt(await response.json());
    }
    void load().catch(() => {});
    return () => controller.abort();
  }, []);
  const date = receipt && new Date(receipt.expires);
  const known = date && Number.isFinite(date.getTime()) && receipt && ['local', 'custom', 'letsencrypt'].includes(receipt.type);
  return <section className="settings-block https-settings">
    <FiShield aria-hidden /><div className="settings-block-info">
      <h3>{t('settings.httpsLabel')}</h3>
      <p>{t('settings.httpsHint')}</p>
    </div>
    <div className="version-update-actions">
      <span className="settings-cert-status">{known && date.getTime() > Date.now() && <FiShield aria-hidden />}{known ? t('https.details', {type:t('https.' + receipt.type), expires:date.toLocaleDateString(i18n.language)}) : t('settings.certUnknown')}{known && date.getTime() <= Date.now() && <> · {t('settings.expired')}</>}</span>
      <button className="settings-action-button" type="button" disabled={!project} onClick={() => setAction('replace')}><FiUpload aria-hidden />{t('https.replace')}</button>
      {project && receipt?.type !== 'custom' && <button className="settings-action-button" type="button" onClick={() => setAction('renew')}><FiRefreshCw aria-hidden />{t('https.renew')}</button>}
    </div>
    {action && <div className="https-settings-instructions settings-block-info" role="status">
      <p>{t('https.localAction')}</p>
      <code>python3 docker/https_setup.py --project {project} {action === 'replace' ? '--mode custom --cert /path/to/fullchain.pem --key /path/to/key.pem' : '--renew'}</code>
    </div>}
  </section>;
}
