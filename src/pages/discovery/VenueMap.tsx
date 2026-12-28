import { MapPin } from 'lucide-react';
import type { PublicActivity } from '@/types/publicActivity';
import { venues, venueOf } from './filters';

function ground(items: PublicActivity[], now: number) {
  const data = new Map<string, { count: number; free: number }>();
  for (const item of items) {
    const name = venueOf(item.location);
    const tally = data.get(name) ?? { count: 0, free: 0 };
    tally.count++;
    if (
      item.status === 'open' &&
      item.startTime > now &&
      item.participation.choice !== 'STARTED'
    )
      tally.free += item.remaining;
    data.set(name, tally);
  }
  return data;
}

export function VenueMap({
  items,
  now,
  past,
  selected,
  choose,
}: {
  items: PublicActivity[];
  now: number;
  past: boolean;
  selected: string;
  choose: (name: string) => void;
}) {
  const data = ground(items, now);
  const select = (name: string) => choose(selected === name ? '' : name);
  return (
    <aside className="c-panel venue-map" aria-label="场馆地图">
      <div className="c-row">
        <h2>校园示意图</h2>
        <button className="c-text" onClick={() => choose('')}>
          全部场馆
        </button>
      </div>
      <div className="campus-plan">
        <svg viewBox="0 0 400 308" width="400" height="308" aria-hidden="true">
          <rect width="400" height="308" fill="#e2efdb" />
          <path
            fill="#99d6dc"
            d="M-10 5Q74 18 120 91T241 130Q324 111 285 146T164 169Q103 154 67 91T-10 51Z"
          />
          <path
            d="M3 150L109 176 262 175 387 140 M136 -2L122 175 129 309 M254 -2L264 173 268 322 M-8 282L423 270 M-2 48L387 35"
            stroke="#fffdf5"
            strokeWidth="13"
            fill="none"
          />
          <g fill="#f8e8c4" stroke="#d6b887" strokeWidth="2">
            <path d="M35 65h56v29H35zM33 104h39v16H33zM148 61h72v42h-72zM154 196h79v30h-79zM167 235h52v11h-52zM291 193h38v44h-38zM344 192h20v24h-20z" />
            <rect
              x="279"
              y="61"
              width="94"
              height="55"
              rx="24"
              fill="#e6b799"
            />
            <rect x="21" y="201" width="74" height="48" rx="8" fill="#e6b799" />
          </g>
          <g fill="#85bb89">
            {[
              [19, 80],
              [52, 32],
              [95, 126],
              [225, 41],
              [228, 75],
              [105, 210],
              [130, 215],
              [302, 157],
              [347, 171],
              [380, 89],
              [359, 261],
              [288, 249],
              [102, 265],
              [206, 290],
            ].map(([cx, cy]) => (
              <circle key={cx} cx={cx} cy={cy} r="8" />
            ))}
          </g>
        </svg>
        {venues.map((v) => (
          <button
            className="map-pin"
            key={v.name}
            style={{ left: v.x + '%', top: v.y + '%' }}
            aria-pressed={selected === v.name}
            onClick={() => select(v.name)}
          >
            <MapPin size={12} aria-hidden="true" />
            {v.name}
            <b>{data.get(v.name)?.count ?? 0}</b>
          </button>
        ))}
      </div>
      <p className="c-muted">场馆位置仅作示意，集合地点以活动详情为准。</p>
      <div className="venue-list" aria-label="地点列表" role="group">
        {[...new Set([...venues.map((v) => v.name), ...data.keys()])].map(
          (name) => {
            const info = data.get(name);
            return (
              <button
                key={name}
                onClick={() => select(name)}
                aria-pressed={selected === name}
              >
                <span>{name}</span>
                <small>
                  {info?.count ?? 0} 场
                  {!past && ' · 余 ' + (info?.free ?? 0) + ' 位'}
                </small>
              </button>
            );
          },
        )}
      </div>
    </aside>
  );
}
