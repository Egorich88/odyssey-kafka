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
import { FiCheckCircle, FiDownloadCloud, FiRefreshCw, FiAlertTriangle } from 'react-icons/fi';
import { useTheme } from '../contexts/ThemeContext';
import Dropdown from '../components/common/Dropdown';
import ThemeDropdown from '../components/common/ThemeDropdown';
import { useTranslation } from 'react-i18next';
import packageJson from '../../package.json';
import '../styles/settings.css';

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
  const base = 'https://github.com/Egorich88/odyssey-kafka/releases/tag/v';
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
      }).slice(0, 20));
    }).catch(() => { if (!request.signal.aborted) setLines([]); });
    return () => request.abort();
  }, [version]);
  return <div className="settings-release-notes">
    {lines?.length ? <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
      : <p role="status">{t(lines ? 'versionSettings.notesUnavailable' : 'interface.checking')}</p>}
    <a target="_blank" rel="noopener noreferrer" href={base + version}>{t('versionSettings.releaseNotes', { version })}</a>
  </div>;
}

export default function Settings() {
  const { changeLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const { i18n } = useTranslation();
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const isCurrent = Boolean(versionInfo?.checked && !versionInfo.updateAvailable
    && versionInfo.currentVersion === packageJson.version && versionInfo.latestVersion === packageJson.version);
  const showNotes = isCurrent && /^\d+\.\d+\.\d+$/.test(packageJson.version);
  const currentThemeObj = THEMES_LIST.find((item) => item.id === theme) || THEMES_LIST[0];
  const currentLanguageObj = LANGUAGES.find((item) => item.id === i18n.language) || LANGUAGES[0];

  const handleLanguageSelect = (selected: { id: string }) => {
    changeLanguage(selected.id);

  };

  const handleThemeSelect = (selected: { id: string }) => setTheme(selected.id);

  const checkVersion = async () => {
    setChecking(true);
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
      <div className="settings-card">
        <div className="settings-block">
          <div className="settings-block-info">
            <h3>{odysseyI18n.t('interface.theme')}</h3>
            <p>{odysseyI18n.t('interface.chooseTheOdysseyInterfaceTheme')}</p>
          </div>
          <ThemeDropdown selectedItem={currentThemeObj} items={THEMES_LIST} onSelect={handleThemeSelect} />
        </div>

        <div className="settings-block">
          <div className="settings-block-info">
            <h3>{odysseyI18n.t('interface.language')}</h3>
            <p>{odysseyI18n.t('interface.applicationDisplayLanguage')}</p>
          </div>
          <Dropdown
            floating
            selectedItem={currentLanguageObj}
            items={LANGUAGES.filter((item) => item.id !== i18n.language)}
            onSelect={handleLanguageSelect}
            addLabel=""
            onAdd={() => undefined}
            statusResolver={() => null}
            searchable={false}
          />
        </div>

        <HttpsSettings />
        <MonitoringSettings />
        <JmxSettings />
        <div className="settings-block version-settings-block">
          <div className="settings-block-info">
            <h3>{odysseyI18n.t('interface.versionUpdates')}</h3>
            <p>{odysseyI18n.t('versionSettings.interfaceVersion', { version: packageJson.version })}
              {versionInfo?.currentVersion && versionInfo.currentVersion !== packageJson.version &&
                <> · {odysseyI18n.t('versionSettings.serverVersion', { version: versionInfo.currentVersion })}</>}
            </p>
            {!checking && versionInfo?.checked && versionInfo.updateAvailable &&
              <p>{odysseyI18n.t('versionSettings.manualInstall')}</p>}
          </div>
          <div className="version-update-actions">
            <div className="settings-version-status" data-current={!checking && isCurrent} role="status">
              {checking ? null
                : !versionInfo?.checked ? <FiAlertTriangle aria-hidden />
                : versionInfo.updateAvailable ? <FiDownloadCloud aria-hidden /> : isCurrent ? <FiCheckCircle aria-hidden /> : <FiAlertTriangle aria-hidden />}
              <strong>{checking ? odysseyI18n.t('interface.checkingVersion')
                : !versionInfo?.checked ? odysseyI18n.t('interface.versionNotChecked')
                : versionInfo.updateAvailable ? odysseyI18n.t('versionSettings.available', { version: versionInfo.latestVersion })
                : odysseyI18n.t(isCurrent ? 'interface.upToDate2' : 'versionSettings.versionUnconfirmed')}</strong>
            </div>
            <button type="button" className="dropdown-selected settings-version-check" onClick={() => void checkVersion()} disabled={checking}>
              <FiRefreshCw aria-hidden className={checking ? 'is-spinning' : ''} />
              <span>{checking ? odysseyI18n.t('interface.checking') : odysseyI18n.t('versionSettings.check')}</span>
            </button>
          </div>
          {showNotes && <details className="settings-version-notes" onToggle={event => {
            if (event.currentTarget.open) setNotesOpen(true);
          }}>
            <summary>{odysseyI18n.t('versionSettings.whatsNew')}</summary>
            {notesOpen && <ReleaseNotes version={packageJson.version} />}
          </details>}
        </div>
      </div>
    </div>
  );
}
import JmxSettings from '../security/JmxSettings';
