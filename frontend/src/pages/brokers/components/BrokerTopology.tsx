import { useId, useMemo, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { FiAlertTriangle, FiMinus, FiPlus, FiServer, FiShare2, FiX } from 'react-icons/fi';
import { LuCrown } from 'react-icons/lu';
import { controllerRole } from '../../overview/controllerRole';
import type { Broker, BrokerSnapshot } from '../types';
import { replicationPairs } from '../topology';
import { BrokerPanel } from './BrokerAnalytics';

export function BrokerTopology({ snapshot, brokers, urpByBroker, selected, onSelect }: {
  snapshot: BrokerSnapshot; brokers: Broker[]; urpByBroker: Map<number, number>; selected?: number; onSelect: (broker: Broker) => void;
}) {
  const { t } = useTranslation();
  const shimmerId = useId();
  const [zoom, setZoom] = useState(1.1);
  const [groupRack, setGroupRack] = useState(false);
  const [hovered, setHovered] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const leader = snapshot.controllerQuorum?.leaderId;
  const root = leader !== undefined && controllerRole(leader, snapshot) === 'active' ? leader : undefined;
  const rootBroker = brokers.find(b => b.id === root);
  const peers = brokers.filter(b => b.id !== root);
  if (groupRack) peers.sort((a, b) => (a.rack ?? '').localeCompare(b.rack ?? '') || a.id - b.id);
  const x = new Map(peers.map((b, index) => [b.id, 1000 * (index + .5) / peers.length]));
  if (root !== undefined) x.set(root, 500);
  const pairs = useMemo(() => replicationPairs(snapshot.assignments ?? [], new Set(brokers.map(b => b.id))), [brokers, snapshot.assignments]);
  const focus = hovered ?? focused ?? selected;
  const dense = pairs.length - pairs.filter(pair => root !== undefined && pair.includes(root)).length > peers.length;
  const focusOnly = dense || brokers.length > 12;
  const peerY = root === undefined ? 12 : 109;
  const cardHeight = 76;
  const bottom = peerY + cardHeight;
  const height = peers.length ? bottom + 53 : 76;
  const card = (b: Broker, isRoot: boolean) => {
    const role = controllerRole(b.id, snapshot);
    const warning = urpByBroker.get(b.id);
    const label = t('brokersPage.brokerTitle', { id: b.id });
    const status = t('brokersPage.' + b.brokerStatus);
    const detail = [label, status, b.address, b.rack, role && t('brokersPage.' + role),
      snapshot.brokerCountsComplete && t('brokersPage.leaders') + ': ' + b.leaderCount + ' · ' + t('brokersPage.replicas') + ': ' + b.replicaCount,
      Boolean(warning) && t('brokersPage.warnings', { count: warning })].filter(Boolean).join(' · ');
    return <button key={b.id} type="button" className="brokers-node" data-root={isRoot} data-broker-status={b.brokerStatus} aria-label={detail} title={detail}
      aria-pressed={selected === b.id} onClick={() => onSelect(b)} onFocus={() => setFocused(b.id)} onBlur={() => setFocused(undefined)}
      onMouseEnter={() => setHovered(b.id)} onMouseLeave={() => setHovered(undefined)}
      style={{ left: (x.get(b.id)! / 10) + '%', top: isRoot ? 4 : peerY, height: isRoot ? 64 : cardHeight }}>
      <span className="topology-symbols">{!isRoot && <i className="brokers-status" data-status={b.brokerStatus} />}
        {role && <LuCrown className="broker-controller-crown" data-active={isRoot} aria-hidden />}{b.brokerStatus === 'offline' && <FiX className="topology-offline-icon" aria-hidden />}{Boolean(warning) && <FiAlertTriangle className="topology-warning" aria-hidden />}</span>
      <strong>{isRoot && <FiServer aria-hidden />} {label}</strong>
      {(isRoot || b.address || b.rack) && <small>{isRoot && <i className="brokers-status" data-status={b.brokerStatus} />}<span className="topology-address">{b.address || b.rack || status}</span></small>}
      {b.brokerStatus === 'offline' && <span className="topology-offline-icon">{status}</span>}
    </button>;
  };
  return <BrokerPanel title={t('brokersPage.topology')} icon={<FiShare2 aria-hidden />}         description={[
          t('brokersPage.linksHint'),
          focusOnly && t('brokersPage.focusLinks'),
        ].filter(Boolean).join(' ')}>
    <div className="topology-stage">
    <div className="brokers-topology-scroll" tabIndex={0} aria-label={t('brokersPage.topology')}>
      <div className="topology-canvas" style={{ minWidth: Math.max(164, peers.length * (peers.length <= 7 ? 112 : 138)),
        '--topology-peer-count': Math.max(1, peers.length),
        '--topology-width': Math.max(280, peers.length * 146) + 'px', height, zoom } as CSSProperties}>
        <svg className="topology-lines" viewBox={'0 0 1000 ' + height} preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id={shimmerId} className="topology-shimmer-gradient" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="20">
              <stop offset="0" stopColor="currentColor" stopOpacity="0" />
              <stop offset=".5" stopColor="currentColor" stopOpacity=".85" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            {rootBroker && peers.map(broker => {
              const returnPhases = [.39, .42, .49, .51, .59, .61, .65];
              const returnStart = returnPhases[broker.id % returnPhases.length];
              return <linearGradient key={broker.id} id={`${shimmerId}-${broker.id}`} href={`#${shimmerId}`}>
                <animateTransform attributeName="gradientTransform" type="translate"
                  values="0 25; 0 125; 0 125; 0 25; 0 25"
                  keyTimes={`0; .35; ${returnStart}; ${returnStart + .3}; 1`}
                  dur="5s" repeatCount="indefinite" />
              </linearGradient>;
            })}
          </defs>
          {pairs.map(([a,b]) => {
            const upper = a === root || b === root;
            const incident = focus === a || focus === b;

            const left = x.get(a)!;
            const right = x.get(b)!;
            const adjacent = Math.abs(left - right) <= 1000 / peers.length + 0.01;
            const offline = brokers.some(broker => (broker.id === a || broker.id === b) && broker.brokerStatus === 'offline');
            if (!offline && !incident && (brokers.length > 12 || (!upper && dense && (focus !== undefined || !adjacent)))) return null;
            const peer = a === root ? right : left;
            const dip = bottom + Math.min(56, 29 + Math.abs(right - left) * .047);
            const d = upper ? 'M500 51 C' + peer + ' 51 ' + peer + ' 85 ' + peer + ' ' + peerY :
              'M' + left + ' ' + bottom + ' C' + left + ' ' + dip + ' ' + right + ' ' + dip + ' ' + right + ' ' + bottom;
            const markX = upper ? peer : (left + right) / 2;
            const markY = upper ? peerY - 7 : bottom + (dip - bottom) * .75;
            return <g key={a + ':' + b} opacity={focus !== undefined && !incident && !offline ? .25 : 1}>
              <path data-upper={upper} data-offline={offline} data-highlighted={incident} d={d} />
              {upper && !offline && <path className="topology-shimmer" style={{ stroke: `url(#${shimmerId}-${a === root ? b : a})` }} d={d} />}
              {offline && <svg x={markX} y={markY - 6} width="12" height="12" overflow="visible" className="topology-line-cross">
                <circle cx="0" cy="6" r="6" /><path d="M-3 3 L3 9 M3 3 L-3 9" />
              </svg>}
            </g>;
          })}
        </svg>
        {rootBroker && card(rootBroker, true)}
        {root !== undefined && !rootBroker && <div className="topology-controller-only"><LuCrown className="broker-controller-crown" /> {t('brokersPage.active')} {t('brokersPage.brokerNumber', { id: root })}</div>}
        {peers.map(b => card(b, false))}
      </div>
    </div>
    <div className="topology-zoom">
      <button type="button" aria-label={t('brokersPage.zoomIn')} disabled={zoom >= 2} onClick={() => setZoom(Math.min(2, zoom + .25))}><FiPlus /></button>
      <button type="button" aria-label={t('brokersPage.zoomOut')} disabled={zoom <= .75} onClick={() => setZoom(Math.max(.75, zoom - .25))}><FiMinus /></button>
      <button type="button" onClick={() => setZoom(1.1)}>{Math.round(zoom * 100)}%</button>
    </div>
    </div>
    <div className="topology-legend">
      {rootBroker && <span><i className="topology-solid" />{t('brokersPage.rootLinks')}</span>}
      <span><i className="topology-dashed" />{t('brokersPage.replicaLinks')}</span>
      <span><i className="brokers-status" data-status="online" />{t('brokersPage.online')}</span>
      <span><FiAlertTriangle className="topology-warning" aria-hidden />{t('brokersPage.urp')}</span>
    </div>
    {snapshot.assignmentsPartial && <small>{t('brokersPage.partial')}</small>}
    {brokers.some(b => b.rack) && <div className="brokers-toolbar topology-controls">
      <label><input type="checkbox" checked={groupRack} onChange={e => setGroupRack(e.target.checked)} /> {t('brokersPage.groupRack')}</label>
    </div>}
  </BrokerPanel>;
}
