import { useId, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FiMinus, FiPlus, FiShare2 } from 'react-icons/fi';
import { LuCrown } from 'react-icons/lu';
import OdysseyTooltip from '../../../components/common/OdysseyTooltip';
import { BrokerBase, BrokerPlatform } from './BrokerPlatform';
import { controllerRole } from '../../overview/controllerRole';
import type { Broker, BrokerSnapshot } from '../types';
import { brokerDisk, summarizeHostMetrics } from '../hostMetrics';
import { activePlatformScale, brokerPlatformScale, radialBrokerLayout, replicationPairs, replicationSources, rimY, topologyLink } from '../topology';
import type { JmxSample } from '../jmx';
import { BrokerPanel } from './BrokerAnalytics';

export function BrokerTopology({ samples, snapshot, brokers, urpByBroker, selected, onSelect }: {
  samples?: JmxSample[]; snapshot: BrokerSnapshot; brokers: Broker[]; urpByBroker: Map<number, number>; selected?: number; onSelect: (broker: Broker) => void;
}) {
  const { t, i18n } = useTranslation();
  const tooltipId = useId();
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [groupRack, setGroupRack] = useState(false);
  const [hovered, setHovered] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const leader = snapshot.controllerQuorum?.leaderId;
  const root = leader !== undefined && controllerRole(leader, snapshot) === 'active' ? leader : undefined;
  const rootBroker = brokers.find(b => b.id === root);
  const peers = brokers.filter(b => b.id !== root).sort((a, b) =>
    (groupRack ? (a.rack ?? '').localeCompare(b.rack ?? '') : 0) || a.id - b.id);
  const layout = radialBrokerLayout(peers.map(b => b.id));
  const { width, height, center, points } = layout;
  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const resize = () => {
      const style = getComputedStyle(element);
      const availableWidth = element.offsetWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const availableHeight = element.offsetHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      if (availableWidth > 0 && availableHeight > 0) {
        setFit(Math.min(1.65, availableWidth / width, availableHeight / height));
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, [width, height]);
  if (rootBroker) points.set(rootBroker.id, center);
  const pairs = useMemo(() => replicationPairs(snapshot.assignments ?? [], new Set(brokers.map(b => b.id))), [brokers, snapshot.assignments]);
  const neighbors = useMemo(() => {
    const byId = new Map<number, number[]>();
    for (const [a, b] of pairs) {
      if (!byId.has(a)) byId.set(a, []);
      if (!byId.has(b)) byId.set(b, []);
      byId.get(a)!.push(b);
      byId.get(b)!.push(a);
    }
    for (const ids of byId.values()) ids.sort((a, b) => a - b);
    return byId;
  }, [pairs]);
  const tooltipRows = new Map<number, { label: string; rows: [string, string][] }>();
  const focus = hovered ?? focused ?? selected;
  const focusOnly = brokers.length > 12 || pairs.length > brokers.length * 2;
  const sources = useMemo(() => replicationSources(snapshot.assignmentsPartial ? [] : snapshot.assignments ?? []), [snapshot.assignmentsPartial, snapshot.assignments]);
  const latest = useMemo(() => {
    const values = new Map<number, JmxSample>();
    for (const sample of samples ?? []) {
      const previous = values.get(sample.brokerId);
      if (!previous || Date.parse(sample.at) >= Date.parse(previous.at)) values.set(sample.brokerId, sample);
    }
    return values;
  }, [samples]);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    let nextExpiry = Infinity;
    for (const sample of latest.values()) {
      const expiry = Date.parse(sample.at) + 60000;
      if (expiry > now) nextExpiry = Math.min(nextExpiry, expiry);
    }
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), nextExpiry - now);
    return () => window.clearTimeout(timer);
  }, [latest, clock]);
  function pulseAt(leader: number, follower: number) {
    const sample = latest.get(follower);
    if (sources.get(follower) !== leader || sample?.status !== 'connected' || (sample.values?.['kafka.ReplicationBytesInPerSec'] ?? 0) <= 0) return;
    const age = Date.now() - Date.parse(sample.at);
    if (age >= 0 && age < 60000) return sample.at;
  }
  const offlineIds = new Set(brokers.filter(broker => broker.brokerStatus === 'offline').map(broker => broker.id));
  const links = pairs.flatMap(([a, b]) => {
    const incident = focus === a || focus === b;
    const link = topologyLink(a, b, layout, root);
    if (focusOnly && (focus === undefined ? !link.active && !link.perimeter : !incident)) return [];
    const offline = offlineIds.has(a) || offlineIds.has(b);
    return [{ ...link, offline, forward: !offline && pulseAt(a,b), backward: !offline && pulseAt(b,a), key: a + ':' + b, dimmed: focus !== undefined && !incident }];
  });
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const percentage = (value: number | null) => value === null ? t('brokersPage.na') : number.format(value) + '%';

  function beginPan(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    const element = event.currentTarget;
    drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
    element.setPointerCapture(event.pointerId);
  }
  function pan(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start) event.currentTarget.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY);
  }

  return <BrokerPanel title={t('brokersPage.topology')} icon={<FiShare2 aria-hidden />}
    description={[t('brokersPage.linksHint'), focusOnly && t('brokersPage.focusLinks')].filter(Boolean).join(' ')}>
    <div className="topology-stage topology-isometric">
      <div className="brokers-topology-scroll" ref={viewport} tabIndex={0} aria-label={t('brokersPage.topology')}
        onPointerDown={beginPan} onPointerMove={pan} onLostPointerCapture={() => { drag.current = null; }}>
        <div className="topology-canvas" style={{ width, height, zoom: zoom * fit }}>
          {brokers.map(broker => {
            const point = points.get(broker.id)!;
            const isRoot = broker.id === root;
            return <span key={broker.id} aria-hidden="true" className="topology-platform-node topology-base-layer"
              data-root={isRoot} data-broker-status={broker.brokerStatus} data-warning={Boolean(urpByBroker.get(broker.id))}
              style={{ left: point.x, top: point.y }}>
              <BrokerBase scale={isRoot ? activePlatformScale : brokerPlatformScale} />
            </span>;
          })}
          <svg className="topology-lines" viewBox={'0 0 ' + width + ' ' + height} aria-hidden="true">
            {links.map(({ key, path, active, offline, forward, backward, dimmed }) =>
              <g key={key} opacity={dimmed ? .24 : 1}>
                <path data-upper={active} data-offline={offline} d={path} />
                {[forward, backward].map((at, direction) => at && <circle key={direction} r="2.6" className="topology-pulse" style={{ offsetPath: 'path("' + path + '")', animationDirection: direction ? 'reverse' : 'normal' }} />)}
              </g>
            )}
          </svg>
          {root !== undefined && !rootBroker && <div className="topology-controller-only" style={{ left: center.x, top: center.y }}>
            <LuCrown className="broker-controller-crown" /> {t('brokersPage.active')} {t('brokersPage.brokerNumber', { id: root })}
          </div>}
          {[...peers, ...(rootBroker ? [rootBroker] : [])].map(broker => {
            const point = points.get(broker.id)!;
            const isRoot = broker.id === root;
            const scale = isRoot ? activePlatformScale : brokerPlatformScale;
            const direction = Math.sign(point.x - center.x);
            const outboard = !isRoot && peers.length <= 6 && Math.abs(point.x - center.x) > 40;
            const sideLabel = outboard && point.y > center.y + 40;
            const labelX = !outboard ? 0 : direction * (sideLabel ? 148 : point.y < center.y - 40 ? 22 : 69);
            const role = controllerRole(broker.id, snapshot);
            const label = t('brokersPage.brokerTitle', { id: broker.id });
            const host = summarizeHostMetrics([broker]);
            const urp = urpByBroker.get(broker.id);
            const values = {
              cpu: percentage(host.cpu), memory: percentage(host.memory), disk: percentage(brokerDisk(broker)?.percent ?? null),
              leaders: snapshot.brokerCountsComplete ? broker.leaderCount : null,
              replicas: snapshot.brokerCountsComplete ? broker.replicaCount : null,
              isr: snapshot.brokerCountsComplete ? broker.isrCount : null,
              urp: snapshot.assignments && !snapshot.assignmentsPartial ? urp ?? 0 : null,
            };
            const adjacent = neighbors.get(broker.id);
            const rows: [string, string][] = [
              [t('brokersPage.address'), broker.address || t('brokersPage.na')],
              [t('brokersPage.status'), t('brokersPage.' + broker.brokerStatus)],
            ];
            if (role) rows.push([t('brokersPage.controller'), t('brokersPage.' + role)]);
            for (const [key, value] of Object.entries(values)) {
              rows.push([t('brokersPage.' + key), String(value ?? t('brokersPage.na'))]);
            }
            rows.push([t('brokersPage.replicaLinks'), adjacent?.map(id => t('brokersPage.brokerNumber', { id })).join(', ')
              ?? (snapshot.assignments && !snapshot.assignmentsPartial ? '—' : t('brokersPage.na'))]);
            tooltipRows.set(broker.id, { label, rows });
            return <button key={broker.id} type="button" className="topology-platform-node" data-root={broker.id === root}
              data-broker-status={broker.brokerStatus} data-warning={Boolean(urp)} aria-label={[label, ...rows.map(row => row.join(': '))].join(' · ')} data-tooltip-id={tooltipId} data-broker-id={broker.id}
              aria-pressed={selected === broker.id} style={{ left: point.x, top: point.y }}
              onClick={() => onSelect(broker)} onFocus={() => setFocused(broker.id)} onBlur={() => setFocused(undefined)}
              onMouseEnter={() => setHovered(broker.id)} onMouseLeave={() => setHovered(undefined)}>
              <span className="topology-platform-label" data-side={sideLabel ? direction : undefined}
                style={{ left: labelX, bottom: sideLabel ? -rimY - 5 : 49 * scale - rimY + 3 }}>
                {isRoot && <LuCrown className="topology-active-crown" aria-hidden="true" />}
                <strong>{role === 'standby' && <LuCrown className="topology-standby-crown" aria-hidden="true" />} {label}</strong>
                <small><i className="brokers-status" data-status={broker.brokerStatus} />{broker.address || t('brokersPage.na')}</small>
                {isRoot && <span className="topology-role-badge">{t('brokersPage.active')}</span>}
              </span>
              <BrokerPlatform scale={scale} />

            </button>;
          })}
        </div>
      </div>
      <div className="topology-zoom">
        <button type="button" aria-label={t('brokersPage.zoomIn')} disabled={zoom >= 2} onClick={() => setZoom(Math.min(2, zoom + .25))}><FiPlus /></button>
        <button type="button" aria-label={t('brokersPage.zoomOut')} disabled={zoom <= .5} onClick={() => setZoom(Math.max(.5, zoom - .25))}><FiMinus /></button>
        <button type="button" onClick={() => { setZoom(1); viewport.current?.scrollTo(0, 0); }}>{Math.round(zoom * 100)}%</button>
      </div>
    </div>
    <OdysseyTooltip id={tooltipId} place="top" className="topology-details-tooltip" render={({ activeAnchor }) => {
      const details = tooltipRows.get(Number(activeAnchor?.getAttribute('data-broker-id') ?? NaN));
      return details && <><strong className="odyssey-tooltip-title">{details.label}</strong>
        <dl>{details.rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></>;
    }} />
    <div className="topology-legend">
      <span><LuCrown className="broker-controller-crown" aria-hidden="true" />{t('brokersPage.active')}</span>
      <span><LuCrown className="topology-standby-crown" aria-hidden="true" />{t('brokersPage.standby')}</span>
      {rootBroker && pairs.some(pair => pair.includes(rootBroker.id)) && <span><svg className="topology-line-sample" viewBox="0 0 32 10" aria-hidden="true"><path data-upper="true" d="M2 5 H30" /></svg>{t('brokersPage.rootLinks')}</span>}
      <span><svg className="topology-line-sample" viewBox="0 0 32 10" aria-hidden="true"><path d="M2 5 H30" /></svg>{t('brokersPage.replicaLinks')}</span>
      <span><i className="brokers-status" data-status="online" />{t('brokersPage.online')}</span>
      <span><i className="brokers-status" data-status="offline" />{t('brokersPage.offline')}</span>
    </div>
    {snapshot.assignmentsPartial && <small>{t('brokersPage.partial')}</small>}
    {brokers.some(b => b.rack) && <div className="brokers-toolbar topology-controls">
      <label><input type="checkbox" checked={groupRack} onChange={event => setGroupRack(event.target.checked)} /> {t('brokersPage.groupRack')}</label>
    </div>}
  </BrokerPanel>;
}
