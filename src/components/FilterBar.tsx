import { useId } from 'react';
import type { ActivityFilterState } from '@/types';
import { CATEGORY_LABELS } from './activityPresentation';

interface FilterOption<T> {
  value: T;
  label: string;
}

const categories: FilterOption<ActivityFilterState['category']>[] = [
  { value: 'all', label: '全部分类' },
  ...(['lecture', 'club', 'sports', 'volunteer', 'tech'] as const).map(
    (value) => ({
      value,
      label: CATEGORY_LABELS[value],
    }),
  ),
];

const availability: FilterOption<ActivityFilterState['status']>[] = [
  { value: 'all', label: '全部' },
  { value: 'enrollable', label: '可报名' },
  { value: 'waitlistable', label: '可候补' },
];

const timeRanges: FilterOption<ActivityFilterState['timeRange']>[] = [
  { value: 'all', label: '全部' },
  { value: 'today', label: '今天' },
  { value: 'this-week', label: '本周' },
];

interface FilterSelectProps<T extends string> {
  label: string;
  value: T;
  options: FilterOption<T>[];
  onChange: (value: T) => void;
}

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: FilterSelectProps<T>) {
  const id = useId();

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const selected = options.find(
            (option) => option.value === event.target.value,
          );
          if (selected) onChange(selected.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface FilterBarProps {
  filters: ActivityFilterState;
  onChange: (patch: Partial<ActivityFilterState>) => void;
  onReset: () => void;
}

export function FilterBar({ filters, onChange, onReset }: FilterBarProps) {
  return (
    <div className="filter-panel">
      <div className="filter-fields">
        <label className="field filter-search" htmlFor="hall-search">
          <span>搜索活动</span>
          <input
            type="search"
            id="hall-search"
            placeholder="标题、地点或描述"
            value={filters.keyword}
            onChange={(event) => onChange({ keyword: event.target.value })}
          />
        </label>
        <FilterSelect
          label="活动分类"
          options={categories}
          value={filters.category}
          onChange={(category) => onChange({ category })}
        />
        <FilterSelect
          label="名额状态"
          options={availability}
          value={filters.status}
          onChange={(status) => onChange({ status })}
        />
        <FilterSelect
          label="时间范围"
          options={timeRanges}
          value={filters.timeRange}
          onChange={(timeRange) => onChange({ timeRange })}
        />
        <button className="button filter-reset" type="button" onClick={onReset}>
          重置筛选
        </button>
      </div>
      <label className="check-field" htmlFor="show-conflicts">
        <input
          type="checkbox"
          id="show-conflicts"
          checked={filters.showConflicts}
          onChange={(event) =>
            onChange({ showConflicts: event.target.checked })
          }
        />
        <span>显示时间冲突的活动</span>
      </label>
    </div>
  );
}
