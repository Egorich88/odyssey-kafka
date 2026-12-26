import MetricStorageSettings from "../security/MetricStorageSettings";
import { useLanguage } from '../contexts/LanguageContext';
import MonitoringSettings from "../security/MonitoringSettings";
import HttpsSettings from '../security/HttpsSettings';
import odysseyI18n from '../i18n';
/*
 * Copyright 2026 Egor Khomenko (Egorich88)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * @file Settings.tsx
 * @project Odyssey new 4.2.36
 * @description Настройки темы, языка и обновления приложения.
 * @changes Источник метрик заменён проверкой версии и запуском обновления с SSE-прогрессом.
 */

import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { documentationUrl } from '../services/documentationUrl';
import { LuPalette, LuScale } from 'react-icons/lu';
import { FiBox, FiGlobe } from 'react-icons/fi';
import { FiInfo, FiBookOpen, FiGithub, FiClipboard, FiMonitor, FiServer, FiChevronDown, FiExternalLink, FiFileText, FiCheckCircle, FiDownloadCloud, FiRefreshCw, FiAlertTriangle } from 'react-icons/fi';
import { useTheme } from '../contexts/ThemeContext';
import Dropdown from '../components/common/Dropdown';
import ThemeDropdown from '../components/common/ThemeDropdown';
import { useTranslation } from 'react-i18next';
import packageJson from '../../package.json';
import '../styles/settings.css';

const productTabs = [
  { id: 'description', Icon: FiFileText }, { id: 'changes', Icon: FiClipboard },
  { id: 'docs', Icon: FiBookOpen }, { id: 'license', Icon: LuScale }, { id: 'github', Icon: FiGithub },
] as const;

const THEMES_LIST = [
  { id: 'dark', name: 'Dark' },
  { id: 'light', name: 'Light' },
  { type: 'divider' },
  { id: 'github-dark', name: 'GitHub Dark' },
  { id: 'github-light', name: 'GitHub Light' },
  { id: 'dracula', name: 'Dracula' },
  { id: 'nord', name: 'Nord' },
  { id: 'material', name: 'Material' },
  { id: 'monokai-pro', name: 'Monokai Pro' },
  { id: 'solarized-dark', name: 'Solarized Dark' },
  { id: 'solarized-light', name: 'Solarized Light' },
  { id: 'deep-ocean', name: 'Deep Ocean' },
  { type: 'divider' },
  { id: 'mac', name: 'Mac' },
  { id: 'linux', name: 'Linux' },
  { type: 'divider' },
  { id: 'coffee', name: 'Coffee' },
  { id: 'kitty', name: 'Kitty' },
  { id: 'rainbow', name: 'Rainbow' },
];

const LANGUAGES = [
  { id: 'ru', get name() { return odysseyI18n.t('interface.russian'); } },
  { id: 'en', name: 'English' },
];

interface VersionInfo {
  currentVersion: string;
  latestVersion?: string;
  updateAvailable: boolean;
  checked: boolean;
  message?: string;
  releaseUrl?: string;
}

function ReleaseNotes({ version }: { version: string }) {
  const { t } = useTranslation();
  const [lines, setLines] = useState<string[]>();
  const base = 'https://github.com/Egorich88/odyssey-kafka/releases';
  useEffect(() => {
    const request = new AbortController();
    void fetch(`https://api.github.com/repos/Egorich88/odyssey-kafka/releases/tags/v${version}`, {
      signal: request.signal, credentials: 'omit',
    }).then(async response => {
      if (!response.ok) throw new Error();
      const release = await response.json();
      if (release.tag_name !== `v${version}` || release.draft || release.prerelease || typeof release.body !== 'string') throw new Error();
      const body = release.body.split(/^###\s+(?:📝\s*)?Что нового\s*$/m);
      const notes = body.length > 1 ? body[1].split(/^#{1,3} /m)[0] : body[0];
      setLines(notes.split(/\r?\n/).flatMap(line => {
        const match = /^\s*[-*+]\s+(.+)$/.exec(line);
        return match && !/^Merge (pull request #|(?:remote-tracking )?branch )/.test(match[1]) ? [match[1]] : [];
      }));
    }).catch(() => { if (!request.signal.aborted) setLines([]); });
    return () => request.abort();
  }, [version]);
  return <div className="settings-release-notes">
    {lines?.length ? <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
      : <p role="status">{t(lines ? 'versionSettings.notesUnavailable' : 'interface.checking')}</p>}
    <a target="_blank" rel="noopener noreferrer" href={base}>{t('settings.history')} <FiExternalLink aria-hidden /></a>
  </div>;
}

export default function Settings() {
  const { changeLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const { t, i18n } = useTranslation();
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const location = useLocation();
  const [aboutOpen, setAboutOpen] = useState(location.hash === '#about');
  const [tab, setTab] = useState<typeof productTabs[number]['id']>('description');
  useEffect(() => {
    if (location.hash === '#about') {
      setAboutOpen(true);
      setTab('description');
      document.getElementById('about-toggle')?.focus();
    }
  }, [location.key, location.hash]);
  const [attempted, setAttempted] = useState(false);
  const isCurrent = Boolean(versionInfo?.checked && !versionInfo.updateAvailable
    && versionInfo.currentVersion === packageJson.version && versionInfo.latestVersion === packageJson.version);
  const updateStatus = checking ? 'checking' : !attempted ? 'idle' : !versionInfo?.checked ? 'failed'
    : versionInfo.updateAvailable ? 'available' : isCurrent ? 'current' : 'unconfirmed';
  const themeItems = THEMES_LIST.map(item => {
    if (item.id === 'dark') return { ...item, name: t('settings.darkTheme') };
    if (item.id === 'light') return { ...item, name: t('settings.lightTheme') };
    return item;
  });
  const currentThemeObj = themeItems.find((item) => item.id === theme) || themeItems[0];
  const currentLanguageObj = LANGUAGES.find((item) => item.id === i18n.language) || LANGUAGES[0];

  const handleLanguageSelect = (selected: { id: string }) => {
    changeLanguage(selected.id);

  };

  const handleThemeSelect = (selected: { id: string }) => setTheme(selected.id);

  const checkVersion = async () => {
    setChecking(true);
    setAttempted(true);
    try {
      const response = await fetch('/api/version/check', { cache: 'no-store' });
      const result = await response.json();
      setVersionInfo(response.ok ? result : null);
    } catch {
      setVersionInfo(null);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkVersion();
  }, []);

  return (
    <div className="settings-page">
      <h1 className="settings-accessible-title">{t('settings.title')}</h1>
      <div className="settings-card">
        <div className="settings-block">
          <LuPalette aria-hidden /><div className="settings-block-info">
            <h3>{t('settings.themeLabel')}</h3>
            <p>{t('settings.themeHint')}</p>
          </div>
          <ThemeDropdown selectedItem={currentThemeObj} items={themeItems} onSelect={handleThemeSelect} />
        </div>

        <div className="settings-block">
          <FiGlobe aria-hidden /><div className="settings-block-info">
            <h3>{t('settings.languageLabel')}</h3>
            <p>{t('settings.languageHint')}</p>
          </div>
          <Dropdown
            floating
            selectedItem={currentLanguageObj}
            items={LANGUAGES.filter((item) => item.id !== i18n.language)}
            onSelect={handleLanguageSelect}
            addLabel=""
            onAdd={() => undefined}
            statusResolver={null}
            searchable={false}
          />
        </div>

        <HttpsSettings />
        <MonitoringSettings />
        <JmxSettings />
        <MetricStorageSettings />
      <section className="settings-release-section" aria-labelledby="release-title">
        <div className="settings-release-row">
          <div className="release-heading">
            <FiBox aria-hidden />
            <div>
              <h2 id="release-title">{t('settings.release')}</h2>
              <small>{t('settings.releaseHint')}</small>
            </div>
          </div>
          <div className="release-versions">
            <span>{t('about.version')} <b className="release-notes-version">{packageJson.version}</b></span>
            <span><FiMonitor aria-hidden />{t('settings.frontend')} <strong>{packageJson.version}</strong></span>
            <span><FiServer aria-hidden />{t('settings.backend')} <strong>{versionInfo?.currentVersion || t('settings.na')}</strong></span>
            {versionInfo?.currentVersion && versionInfo.currentVersion !== packageJson.version && (
              <span><b className="release-notes-version">{t('settings.mismatch')}</b></span>
            )}
          </div>
          <div className="release-value" role="status" data-state={updateStatus}>
            {checking ? null : updateStatus === 'current' ? <FiCheckCircle aria-hidden /> : updateStatus === 'available' ? <FiDownloadCloud aria-hidden /> : updateStatus === 'failed' ? <FiAlertTriangle aria-hidden /> : <FiInfo aria-hidden />}
            <div><strong>{checking ? t('interface.checkingVersion')
              : !attempted ? t('interface.versionNotChecked') : !versionInfo?.checked ? t('settings.checkFailed')
              : versionInfo.updateAvailable ? t('versionSettings.available', {version: versionInfo.latestVersion})
              : t(isCurrent ? 'interface.upToDate2' : 'versionSettings.versionUnconfirmed')}</strong></div>
          </div>
          <button type="button" className="settings-action-button" disabled={checking} onClick={checkVersion}><FiRefreshCw aria-hidden className={checking ? 'is-spinning' : ''} />{t('versionSettings.check')}</button>

        </div>
        {versionInfo?.checked && versionInfo.updateAvailable && <p>{t('versionSettings.manualInstall')}</p>}
      </section>
      <section id="about" className="product-about">
        <button type="button" id="about-toggle" className="release-toggle" aria-expanded={aboutOpen} aria-controls="about-content" onClick={() => setAboutOpen(!aboutOpen)}>
          <FiInfo className="product-about-icon" aria-hidden /><span><strong>{t('about.title')}</strong><small>{t('about.hint')}</small></span><FiChevronDown aria-hidden />
        </button>
        <div id="about-content" hidden={!aboutOpen}>
          <div className="product-tabs" role="tablist" aria-label={t('about.title')}>
            {productTabs.map(({ id, Icon }, index) => <button type="button" key={id} id={'tab-' + id} role="tab"
              aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} aria-controls="product-panel"
              onClick={() => setTab(id)} onKeyDown={event => {
                const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: productTabs.length - 1 }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                const target = productTabs[(next + productTabs.length) % productTabs.length].id;
                setTab(target);
                document.getElementById('tab-' + target)?.focus();
              }}><Icon aria-hidden />{t('about.' + id)}</button>)}
          </div>
          <div className="product-panel" id="product-panel" role="tabpanel" aria-labelledby={'tab-' + tab} tabIndex={0}>
            {tab === 'changes' ? <><strong>{t('about.version')} {packageJson.version}</strong><ReleaseNotes version={packageJson.version} /></>
              : <><p>{t('about.' + tab + 'Text')}</p>
                {tab !== 'description' && <a target="_blank" rel="noopener noreferrer" href={tab === 'docs' ? documentationUrl(i18n.resolvedLanguage)
                  : tab === 'license' ? 'https://www.apache.org/licenses/LICENSE-2.0' : 'https://github.com/Egorich88/odyssey-kafka'}>
                  {t('about.' + tab + 'Link')} <FiExternalLink aria-hidden /></a>}</>}
          </div>
        </div>
      </section>
      </div>
    </div>
  );
}
import JmxSettings from '../security/JmxSettings';
