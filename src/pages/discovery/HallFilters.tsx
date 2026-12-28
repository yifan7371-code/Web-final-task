import { useState } from 'react';
import {
  Bookmark,
  LayoutGrid,
  Map as MapIcon,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { CATEGORY_LABELS } from '@/components/activityPresentation';
import {
  defaults,
  periods,
  periodLabels,
  slots,
  venueOf,
  type Filters,
  type Period,
} from './filters';
import type { PublicActivity } from '@/types/publicActivity';
import { useAccount } from '@/context/AccountContext';
import { Link } from 'react-router-dom';
import { loginFor } from '@/components/campus/helpers';

type Props = {
  filters: Filters;
  period: Period;
  choosePeriod: (next: Period) => void;
  change: (patch: Partial<Filters>) => void;
  items: PublicActivity[];
  bookmarks: boolean;
  toggleBookmarks: () => void;
  reload: () => void;
};
const categories = Object.keys(CATEGORY_LABELS) as PublicActivity['category'][];

function ExtraFilters({
  filters: f,
  change,
  items,
  period,
  choosePeriod,
}: Props) {
  const { account } = useAccount();
  const locations = [...new Set(items.map((a) => venueOf(a.location)))];
  return (
    <div id="extra-filters" className="extra-filters c-panel">
      <div className="hall-period">
        <span id="hall-period-title">活动时间</span>
        <div role="group" aria-labelledby="hall-period-title">
          {periods.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              onClick={() => choosePeriod(key)}
            >
              {periodLabels[key]}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        活动日期
        <input
          type="date"
          value={f.date}
          onChange={(e) => change({ date: e.target.value })}
        />
      </label>
      <label className="field">
        场馆
        <select
          value={f.venue}
          onChange={(e) => change({ venue: e.target.value })}
        >
          <option value="">全部场馆</option>
          {[...new Set([...locations, f.venue])].filter(Boolean).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        名额状态
        <select
          disabled={period === 'past'}
          value={f.capacity}
          onChange={(e) =>
            change({ capacity: e.target.value as Filters['capacity'] })
          }
        >
          {slots.map((s) => (
            <option
              key={s}
              disabled={!account && (s === '我可报名' || s === '可候补')}
            >
              {s}
            </option>
          ))}
        </select>
      </label>
      <label className="c-check">
        <input
          type="checkbox"
          checked={f.showConflict}
          disabled={!account}
          onChange={(e) => change({ showConflict: e.target.checked })}
        />
        显示时间冲突
      </label>
      {!account && (
        <p className="c-muted">
          <Link to={loginFor('/')}>登录后</Link>可按本人资格和时间冲突筛选。
        </p>
      )}
    </div>
  );
}

const compactLabels = {
  lecture: '讲座',
  club: '社团',
  sports: '体育',
  volunteer: '志愿',
  tech: '技术',
};
function FilterChoices({ filters: f, change }: Props) {
  return (
    <div className="hall-categories" role="group" aria-label="活动分类">
      <button
        aria-pressed={!f.category}
        onClick={() => change({ category: '' })}
      >
        全部
      </button>
      {categories.map((c) => (
        <button
          key={c}
          aria-pressed={c === f.category}
          aria-label={CATEGORY_LABELS[c]}
          onClick={() => change({ category: c })}
        >
          <span>{CATEGORY_LABELS[c]}</span>
          <span>{compactLabels[c]}</span>
        </button>
      ))}
    </div>
  );
}

function ActiveFilters({ filters: f, change, period, bookmarks }: Props) {
  const defaultPeriod = bookmarks ? defaults.bookmarkPeriod : defaults.period;
  const active = [
    period !== defaultPeriod && periodLabels[period],
    f.category && CATEGORY_LABELS[f.category],
    f.keyword.trim() && '搜索“' + f.keyword.trim() + '”',
    f.date,
    f.venue,
    f.capacity !== defaults.capacity && f.capacity,
    f.showConflict && '含时间冲突',
  ].filter(Boolean);
  if (!active.length) return null;
  return (
    <div className="filter-caption c-flow">
      <span>{active.join(' · ')}</span>
      <button
        className="c-text"
        onClick={() => change({ ...defaults, map: f.map })}
      >
        清空筛选
        <X size={14} />
      </button>
    </div>
  );
}

export function HallFilters(props: Props) {
  const { filters: f, change, bookmarks, toggleBookmarks, reload } = props;
  const [open, setOpen] = useState(false);
  const { account } = useAccount();
  return (
    <>
      <div className="hall-controls">
        <FilterChoices {...props} />
        <div className="hall-search">
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            value={f.keyword}
            maxLength={100}
            aria-label="搜索活动"
            placeholder="搜索活动"
            onChange={(e) => change({ keyword: e.target.value })}
          />
        </div>
        <div className="hall-switches">
          <button
            className="c-btn"
            aria-expanded={open}
            aria-controls={open ? 'extra-filters' : undefined}
            onClick={() => setOpen(!open)}
          >
            <SlidersHorizontal size={16} />
            筛选
          </button>
          <button
            className="c-btn"
            aria-pressed={f.map}
            onClick={() => change({ map: !f.map })}
          >
            {f.map ? (
              <>
                <LayoutGrid size={16} />
                列表
              </>
            ) : (
              <>
                <MapIcon size={16} />
                地图
              </>
            )}
          </button>
          {account ? (
            <button
              className="c-btn"
              aria-pressed={bookmarks}
              onClick={toggleBookmarks}
            >
              <Bookmark size={16} />
              收藏
            </button>
          ) : (
            <Link className="c-btn" to={loginFor('/?view=bookmarks')}>
              <Bookmark size={16} />
              收藏
            </Link>
          )}
          <button className="c-icon" aria-label="刷新活动列表" onClick={reload}>
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      {open && <ExtraFilters {...props} />}
      <ActiveFilters {...props} />
    </>
  );
}
