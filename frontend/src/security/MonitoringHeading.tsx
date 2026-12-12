import { useTranslation } from 'react-i18next';
import { FiBarChart2, FiChevronDown, FiTerminal } from 'react-icons/fi';

export default function MonitoringHeading({ source, profile }: { source: 'ssh' | 'jmx'; profile?: string }) {
  const { t } = useTranslation();
  const Icon = source === 'ssh' ? FiTerminal : FiBarChart2;
  const content = <>
    <Icon aria-hidden />
    <span className="monitoring-settings-heading"><strong>{t(source === 'ssh' ? 'monitoring.title' : 'jmx.title')}</strong>
      <small>{t(source === 'ssh' ? 'settings.sshHint' : 'settings.jmxHint')}</small></span>
    {profile ? <FiChevronDown className="monitoring-chevron" aria-hidden /> : <span className="settings-profile-name">{t('settings.noProfile')}</span>}
  </>;
  return profile ? <summary className="monitoring-settings-summary">{content}</summary>
    : <div className="settings-block">{content}</div>;
}
