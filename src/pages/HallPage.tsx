import { useState } from 'react';
import { ActivityCard } from '@/components/ActivityCard';
import { FeedbackMessage } from '@/components/FeedbackMessage';
import type { Feedback } from '@/components/FeedbackMessage';
import { FilterBar } from '@/components/FilterBar';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import { filterActivities } from '@/domain/filter';
import type { ActivityFilterState } from '@/types';

const defaultFilters: ActivityFilterState = {
  category: 'all',
  status: 'all',
  timeRange: 'all',
  keyword: '',
  showConflicts: false,
};

export function HallPage() {
  const { currentUser, now } = useSession();
  const { snapshot, error } = useStore();
  const [filters, setFilters] = useState(defaultFilters);
  const [feedback, setFeedback] = useState<
    (Feedback & { userId: string }) | null
  >(null);
  const result = snapshot
    ? filterActivities(snapshot, filters, currentUser.id, now)
    : null;

  return (
    <div className="page-stack">
      <section className="hall-intro" aria-labelledby="hall-title">
        <h1 id="hall-title">活动大厅</h1>
        <p>浏览校园讲座、社团活动和志愿服务，安排你的课余时间。</p>
      </section>
      <section
        className="activity-results"
        aria-labelledby="activity-list-title"
      >
        <h2 id="activity-list-title">活动列表</h2>
        <FilterBar
          filters={filters}
          onChange={(patch) =>
            setFilters((previous) => ({ ...previous, ...patch }))
          }
          onReset={() => setFilters(defaultFilters)}
        />
        <div className="filter-summary" role="status" aria-atomic="true">
          {result && result.hiddenConflictCount > 0 && (
            <p>已自动隐藏 {result.hiddenConflictCount} 场时间冲突的活动</p>
          )}
        </div>
        <FeedbackMessage
          sticky
          feedback={feedback?.userId === currentUser.id ? feedback : null}
          onDismiss={() => setFeedback(null)}
        />
        {snapshot && result ? (
          result.activities.length > 0 ? (
            <div className="activity-grid">
              {result.activities.map((activity) => (
                <ActivityCard
                  key={`${currentUser.id}:${activity.id}`}
                  activity={activity}
                  conflicts={result.conflictsByActivityId[activity.id]}
                  snapshot={snapshot}
                  userId={currentUser.id}
                  now={now}
                  onFeedback={(message) =>
                    setFeedback({ ...message, userId: currentUser.id })
                  }
                />
              ))}
            </div>
          ) : (
            <p className="empty-state">暂无符合条件的活动。</p>
          )
        ) : (
          <p role="status">{error ? '活动数据暂不可用。' : '正在加载活动…'}</p>
        )}
      </section>
    </div>
  );
}
