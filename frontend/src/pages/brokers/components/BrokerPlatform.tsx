import { useId } from 'react';
import { SiApachekafka } from 'react-icons/si';
import { brokerPlatformScale, rimY } from '../topology';

const lid = 'M18 21 53 6 Q58 4 63 6 L98 21 Q103 23.5 98 26 L63 41 Q58 43 53 41 L18 26 Q13 23.5 18 21Z';
const rim = 'M7 50 53 31 Q58 29 63 31 L109 50 Q115 53 109 56 L63 75 Q58 77 53 75 L7 56 Q1 53 7 50Z';

export function BrokerBase({ scale }: { scale: number }) {
  const id = useId();
  const paint = (part: string) => 'url(#' + id + part + ')';
  const depth = scale === brokerPlatformScale ? 20 : 18 * brokerPlatformScale / scale;
  return <svg className="topology-platform" viewBox="0 0 116 104"
    style={{ width: 116 * scale, height: 104 * scale, top: rimY - 53 * scale }} aria-hidden="true">
    <defs>
      <linearGradient id={id + 'foot'} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={depth}
        gradientTransform="matrix(1 .425 0 1 4 53)">
        <stop stopColor="color-mix(in srgb, var(--platform-color) 30%, var(--base-metal))" />
        <stop offset=".45" stopColor="var(--base-metal)" />
        <stop offset="1" stopColor="color-mix(in srgb, var(--base-metal) 44%, #0b1626)" />
      </linearGradient>
      <linearGradient id={id + 'farFoot'} href={'#' + id + 'foot'} gradientTransform="matrix(1 -.425 0 1 58 76)" />
      <clipPath id={id + 'sides'}>
        <path d={`M4 53 58 72 112 53 v${depth} q0 1.5 -3 3 l-46 19 q-5 2 -10 0 l-46 -19 q-3 -1.5 -3 -3Z`} />
      </clipPath>
    </defs>
    <g clipPath={paint('sides')}>
      <rect x="4" y="53" width="54" height="44" fill={paint('foot')} />
      <rect x="58" y="53" width="54" height="44" fill={paint('farFoot')} opacity=".88" />
    </g>
  </svg>;
}

export function BrokerPlatform({ scale }: { scale: number }) {
  const id = useId();
  const paint = (part: string) => 'url(#' + id + part + ')';
  return <svg className="topology-platform" viewBox="0 0 116 104"
    style={{ width: 116 * scale, height: 104 * scale, top: rimY - 53 * scale }} aria-hidden="true">
    <defs>
      <radialGradient id={id + 'deck'} cx=".55" cy=".25" r=".82">
        <stop stopColor="#101a2c" /><stop offset=".69" stopColor="var(--platform-shadow)" />
        <stop offset="1" stopColor="var(--platform-metal)" />
      </radialGradient>
      <linearGradient id={id + 'left'} x1="0" y1="1" x2="1" y2=".3">
        <stop stopColor="#172638" /><stop offset=".36" stopColor="var(--platform-metal)" />
        <stop offset=".85" stopColor="#19273b" /><stop offset="1" stopColor="#101a2a" />
      </linearGradient>
      <linearGradient id={id + 'right'} x1="0" y1=".7" x2="1" y2=".2">
        <stop stopColor="#111a2c" /><stop offset=".17" stopColor="#1d293b" />
        <stop offset=".6" stopColor="#101b2c" /><stop offset="1" stopColor="var(--platform-metal)" />
      </linearGradient>
      <radialGradient id={id + 'lid'} cx=".42" cy=".34" r=".76">
        <stop stopColor="var(--platform-metal)" /><stop offset=".68" stopColor="#203049" />
        <stop offset=".92" stopColor="var(--platform-metal)" /><stop offset="1" stopColor="var(--platform-edge)" />
      </radialGradient>
    </defs>
    <path className="topology-platform-rim" d={rim} fill={paint('deck')} />
    <path d="M15.5 23.5 58 41 58 67 Q55 67 52 65.5 L19 51 Q15.5 49.5 15.5 46Z" fill={paint('left')} />
    <path d="M58 41 100.5 23.5 V46 Q100.5 49.5 97 51 L64 65.5 Q60.5 67 58 67Z" fill={paint('right')} />
    <path d="M16 48 Q16 50 20 51.5 L53 66 Q58 68 63 66 L97 51.5 Q100 50 100 48"
      fill="none" stroke="#0c1729" strokeWidth="1.2" />
    <path d={lid} fill={paint('lid')} stroke="var(--platform-edge)" strokeWidth=".85" />
    {/* Оси логотипа параллельны рёбрам крышки; центр и ширина проекции сохранены. */}
    <g transform="translate(58 23) matrix(.63 -.27 .63 .27 0 0) translate(-16 -16)">
      <SiApachekafka size={32} className="topology-kafka-mark" />
    </g>
    <path className="topology-vents" d="m21 37 19 8.2 m-19-4.5 19 8.2 m-19-4.5 19 8.2" />
    <g transform="matrix(1 -.43 0 1 68 49)">
      <rect x="-1" y="-1" width="30" height="10" rx="2" fill="#101a29" />
      <path d="M1 1h10 M1 4h10 M1 7h10" fill="none" stroke="#718399" strokeWidth=".95" />
      {[15, 20, 25].map(x => <g key={x}>
        <path d={`M${x} 1h3`} stroke="#718399" strokeWidth=".9" />
        <rect className="topology-led" x={x} y="3.5" width="3" height="3" rx=".5" />
      </g>)}
    </g>
  </svg>;
}
