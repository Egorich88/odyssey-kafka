import { serverMessage } from '../../../i18n/serverMessage';
import odysseyI18n from '../../../i18n';
import { useTranslation as useInterfaceLanguage } from 'react-i18next';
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
 * @file CertificatesPanel.tsx
 * @project Odyssey new 4.2.36
 * @description Панель отображения сертификатов Kafka.
 * @changes Убраны моковые данные и значок щита/фильтра в выпадающих фильтрах; данные берутся с API.
 */

/**
 * @file CertificatesPanel.tsx
 * Таблица сертификатов Kafka и связанных TLS-файлов.
 *
 * Refactor 4.2.35:
 * - фильтры сделаны частью заголовка в стиле Grafana;
 * - сортировка использует только react-icons;
 * - добавлены расположение, тип и Subject/Issuer (CN/SAN);
 * - статус срока действия визуально соответствует 30/7 дням.
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FiChevronDown, FiChevronUp, FiCheck, FiClock, FiFileText, FiKey, FiShield } from 'react-icons/fi';
import { LuShieldCheck } from 'react-icons/lu';
import PanelInfo from '../../../components/common/PanelInfo';
import PanelFullscreenButton from './PanelFullscreenButton';
import { useClusterHealth } from '../../../contexts/ClusterHealthContext';
import OdysseyTooltip from '../../../components/common/OdysseyTooltip';
import { certificateSegments, summarizeCertificates, type Certificate } from '../certificateSpectrum';

type SortKey = 'name' | 'type' | 'expiresAt' | 'daysLeft' | 'path' | 'subject';
type ExpiryFilter = 'ALL' | 'OK' | 'WARNING' | 'CRITICAL';
type TypeFilter = 'ALL' | string;

function expiryStatus(days: number): 'ok' | 'warning' | 'critical' | 'neutral' {
  if (days < 0) return 'neutral';
  if (days < 7) return 'critical';
  if (days < 30) return 'warning';
  return 'ok';
}

function expiryLabel(days: number): string {
  if (days < 0) return '—';
  return odysseyI18n.t('interface.days', { v0: days });
}

function formatDate(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(odysseyI18n.language, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}

export default function CertificatesPanel(_props: { refreshKey: number }): JSX.Element {
  useInterfaceLanguage();
  const { certificates: data } = useClusterHealth();
  const [expiryFilter, setExpiryFilter] = useState<ExpiryFilter>('ALL');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('daysLeft');
  const [sortAsc, setSortAsc] = useState(false);
  const [openFilter, setOpenFilter] = useState<'type' | 'expiry' | null>(null);
  // Общий контейнер обоих фильтров для определения клика снаружи.
  const filtersRef = useRef<HTMLDivElement | null>(null);

  // Закрываем любое из двух меню при клике за пределами фильтров.
  useEffect(() => {
    if (!openFilter) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (!filtersRef.current?.contains(event.target as Node)) {
        setOpenFilter(null);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [openFilter]);

  const spectrumRef = useRef<HTMLDivElement>(null);
  const spectrumTooltipId = useId();
  const [capacity, setCapacity] = useState(40);
  useEffect(() => {
    const node = spectrumRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const container = node.parentElement;
    if (!container) return;
    const update = () => {
      const expanded = node.closest('.is-panel-fullscreen') !== null;
      const reserved = expanded ? 180 : container.clientWidth <= 680 ? 58 : 255;
      setCapacity(Math.max(1, Math.min(128, Math.floor((container.clientWidth - reserved + 4) / 18))));
    };
    const observer = new ResizeObserver(update);
    observer.observe(container);
    update();
    return () => observer.disconnect();
  }, []);

  const realCertificates = data?.certificates ?? [];
  const certificates = realCertificates;
  const known = certificates.filter(c => !c.error && c.expiresAt && !Number.isNaN(Date.parse(c.expiresAt)));
  const { valid, expiring, expired, unknown } = summarizeCertificates(certificates);
  const segments = certificateSegments(certificates, capacity);
  const segmentDescription = (items: Certificate[], state: string) => {
    const heading = items.length === 1 ? items[0].name : odysseyI18n.t('certificateSummary.group', { count: items.length, state: odysseyI18n.t('certificateSummary.' + state) });
    const details = items.slice(0, 8).map(c => [c.name, c.type, formatDate(c.expiresAt), c.path].filter(Boolean).join(' · ')).join('\n');
    return heading + '\n' + details + (items.length > 8 ? '\n' + odysseyI18n.t('certificateSummary.more', { count: items.length - 8 }) : '');
  };
  const nearest = known.filter(c => Date.parse(c.expiresAt) >= Date.now() && c.daysLeft >= 0)
    .reduce<number | null>((min, c) => min === null ? c.daysLeft : Math.min(min, c.daysLeft), null);
  const typeCounts = [
    { label: 'CA', count: certificates.filter(c => /\/\s*CA$/i.test(c.type)).length },
    { label: 'Client', count: certificates.filter(c => /\/\s*client$/i.test(c.type)).length },
    { label: 'TLS', count: certificates.filter(c => /^TLS\b/i.test(c.type)).length },
  ];

  const types = useMemo(() => Array.from(new Set(certificates.map((item) => item.type).filter(Boolean))).sort(), [certificates]);

  const filteredCertificates = useMemo(() => {
    const result = certificates.filter((certificate) => {
      const status = expiryStatus(certificate.daysLeft);
      const expiryMatch = expiryFilter === 'ALL' || (expiryFilter === 'OK' && status === 'ok') || (expiryFilter === 'WARNING' && status === 'warning') || (expiryFilter === 'CRITICAL' && status === 'critical');
      const typeMatch = typeFilter === 'ALL' || certificate.type === typeFilter;
      return expiryMatch && typeMatch;
    });

    result.sort((a, b) => {
      const av = sortKey === 'daysLeft' ? a.daysLeft : sortKey === 'expiresAt' ? new Date(a.expiresAt || 0).getTime() : String(a[sortKey] || '').toLowerCase();
      const bv = sortKey === 'daysLeft' ? b.daysLeft : sortKey === 'expiresAt' ? new Date(b.expiresAt || 0).getTime() : String(b[sortKey] || '').toLowerCase();
      if (av < bv) return sortAsc ? -1 : 1;
      if (av > bv) return sortAsc ? 1 : -1;
      return 0;
    });
    return result;
  }, [certificates, expiryFilter, typeFilter, sortKey, sortAsc]);

  const changeSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((value) => !value);
    else { setSortKey(key); setSortAsc(true); }
  };

  const SortIcon = ({ column }: { column: SortKey }) => sortKey === column ? (sortAsc ? <FiChevronUp /> : <FiChevronDown />) : null;

  return (
    <div className="dashboard-panel certificate-panel">
      <div className="panel-header certificate-panel-header">
        <div className="panel-title-with-info">
          <LuShieldCheck aria-hidden="true" />
          <PanelInfo
            title={odysseyI18n.t('interface.certificates')}
            description={odysseyI18n.t('interface.tlsCertificatesAndAssociatedKafkaStoresShowsExpiration')}
          />
          <span>{odysseyI18n.t('interface.certificates')}</span>
        </div>
        <div className="certificate-header-controls">
          <div className="certificate-filters" ref={filtersRef}>
            <div className="certificate-filter-menu-wrap">
              <button type="button" className={`certificate-filter-trigger ${openFilter === 'type' ? 'is-open' : ''}`} aria-label={odysseyI18n.t('interface.selectCertificateType')} aria-expanded={openFilter === 'type'} onClick={() => setOpenFilter((value) => value === 'type' ? null : 'type')}><span>{typeFilter === 'ALL' ? odysseyI18n.t('interface.allTypes') : typeFilter}</span><FiChevronDown /></button>
              {openFilter === 'type' && <div className="certificate-dropdown-menu" role="listbox" aria-label={odysseyI18n.t('interface.certificateType')}>
                {[['ALL', odysseyI18n.t('interface.allTypes')], ...types.map((type) => [type, type])].map(([value, label]) => <button type="button" key={value} className={typeFilter === value ? 'selected' : ''} onClick={() => { setTypeFilter(value); setOpenFilter(null); }}><span>{label}</span>{typeFilter === value && <FiCheck />}</button>)}
              </div>}
            </div>
            <div className="certificate-filter-menu-wrap">
              <button type="button" className={`certificate-filter-trigger ${openFilter === 'expiry' ? 'is-open' : ''}`} aria-label={odysseyI18n.t('interface.selectExpirationRange')} aria-expanded={openFilter === 'expiry'} onClick={() => setOpenFilter((value) => value === 'expiry' ? null : 'expiry')}><span>{({ ALL: odysseyI18n.t('interface.anyExpiration'), OK: odysseyI18n.t('interface.moreThan30Days'), WARNING: odysseyI18n.t('interface.lessThan30Days'), CRITICAL: odysseyI18n.t('interface.lessThan7Days') } as Record<ExpiryFilter, string>)[expiryFilter]}</span><FiChevronDown /></button>
              {openFilter === 'expiry' && <div className="certificate-dropdown-menu" role="listbox" aria-label={odysseyI18n.t('interface.expirationStatus')}>
                {([['ALL', odysseyI18n.t('interface.anyExpiration')], ['OK', odysseyI18n.t('interface.moreThan30Days')], ['WARNING', odysseyI18n.t('interface.lessThan30Days')], ['CRITICAL', odysseyI18n.t('interface.lessThan7Days')]] as [ExpiryFilter, string][]).map(([value, label]) => <button type="button" key={value} className={expiryFilter === value ? 'selected' : ''} onClick={() => { setExpiryFilter(value); setOpenFilter(null); }}><span>{label}</span>{expiryFilter === value && <FiCheck />}</button>)}
              </div>}
            </div>
          </div>
          <PanelFullscreenButton />
        </div>
      </div>

      <div className="certificate-panel-body">
        <div className="certificate-spectrum-summary">
          <div className={certificates.length > 8 ? 'certificate-spectrum-overview has-many' : 'certificate-spectrum-overview'}>
            <div className="certificate-spectrum-bar" data-expanded={certificates.length > 8} ref={spectrumRef} role="group" aria-label={odysseyI18n.t('interface.certificates')}>
              {segments.map((segment, index) => <span key={segment.state + index} tabIndex={0} role="img"
                className={'certificate-spectrum-' + segment.state}
                aria-label={segmentDescription(segment.certificates, segment.state)}
                data-tooltip-id={spectrumTooltipId} data-tooltip-content={segmentDescription(segment.certificates, segment.state)} />)}
            </div>
            <OdysseyTooltip id={spectrumTooltipId} place="bottom" className="certificate-spectrum-tooltip" />
          <div className="certificate-spectrum-total"><small>{odysseyI18n.t('certificateSummary.total')}</small><strong>{data?.available ? certificates.length : '—'}</strong></div>
            <div className="certificate-spectrum-legend">
              {[[valid, 'valid'], [expiring, 'expiring'], [expired, 'expired'], ...(unknown ? [[unknown, 'unknown']] : [])].map(([value, state]) => <span key={state} className={`certificate-spectrum-${state}`}><strong>{value}</strong> {odysseyI18n.t('certificateSummary.' + state)}</span>)}
            </div>
          </div>
          <div className="certificate-spectrum-breakdown">
          <div className="certificate-spectrum-types">{typeCounts.map(item => <div key={item.label}>{item.label === 'CA' ? <FiShield aria-hidden="true" /> : item.label === 'Client' ? <FiKey aria-hidden="true" /> : <FiFileText aria-hidden="true" />}<small>{item.label}</small><strong>{data?.available ? item.count : '—'}</strong></div>)}</div>
          <div className="certificate-spectrum-nearest"><FiClock aria-hidden="true" /><small>{odysseyI18n.t('interface.nextExpiration')}</small><strong>{nearest === null ? '—' : odysseyI18n.t('interface.days', { v0: nearest })}</strong></div>
          </div>
        </div>
        <div className="certificate-table-wrap">
          <div className="certificate-table">
            <div className="certificate-table-row header">
              <button type="button" onClick={() => changeSort('name')}>{odysseyI18n.t('interface.certificate')} <SortIcon column="name" /></button>
              <button type="button" onClick={() => changeSort('type')}>{odysseyI18n.t('interface.type')}</button>
              <button type="button" onClick={() => changeSort('expiresAt')}>{odysseyI18n.t('interface.expires')} <SortIcon column="expiresAt" /></button>
              <button type="button" onClick={() => changeSort('daysLeft')}>{odysseyI18n.t('interface.remaining')} <SortIcon column="daysLeft" /></button>
              <button type="button" onClick={() => changeSort('path')}>{odysseyI18n.t('interface.location')}</button>
              <button type="button" onClick={() => changeSort('subject')}>Subject / Issuer</button>
            </div>

            {filteredCertificates.length === 0 && (
              <div className="certificate-empty-state">
                {data?.message || (data ? odysseyI18n.t('interface.noCertificates') : odysseyI18n.t('interface.couldNotRetrieveCertificatesCheckClusterAccess'))}
              </div>
            )}
            {filteredCertificates.map((certificate) => {
              const status = expiryStatus(certificate.daysLeft);
              return (
                <div className="certificate-table-row" key={`${certificate.name}-${certificate.path}`}>
                  <span title={certificate.name}>{certificate.name}</span>
                  <span title={certificate.type}>{certificate.type || '—'}</span>
                  <span className="certificate-expiry">{formatDate(certificate.expiresAt)}</span>
                  <span className={`certificate-days certificate-${status}`}>{expiryLabel(certificate.daysLeft)}</span>
                  <span className="certificate-location" title={serverMessage(certificate.error || '') || certificate.path}>{certificate.error ? odysseyI18n.t('interface.error', { v0: serverMessage(certificate.error) }) : (certificate.path || '—')}</span>
                  <span className="certificate-metadata" title={`${((certificate.type === 'Private Key / KEY' || certificate.type === 'PKCS#8 / P8') ? serverMessage(certificate.subject || '') : certificate.subject) || '—'} / ${certificate.issuer || '—'}`}>
                    <strong>{certificate.commonName || ((certificate.type === 'Private Key / KEY' || certificate.type === 'PKCS#8 / P8') ? serverMessage(certificate.subject || '') : certificate.subject) || '—'}</strong>
                    <small>{certificate.issuer || '—'}{certificate.san && certificate.san !== '—' ? ` · ${certificate.san}` : ''}</small>
                  </span>
                </div>
              );
            })}

          </div>
        </div>
      </div>
    </div>
  );
}
