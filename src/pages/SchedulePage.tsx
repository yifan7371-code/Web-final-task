import { useState } from 'react';
import { formatDay } from '@/components/activityPresentation';
import { FeedbackMessage } from '@/components/FeedbackMessage';
import type { Feedback } from '@/components/FeedbackMessage';
import { NotificationPanel } from '@/components/NotificationPanel';
import { ScheduleCard } from '@/components/ScheduleCard';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import { buildWeeklySchedule, getWeekRange } from '@/domain/schedule';

const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function SchedulePage() {
  const { currentUser, now } = useSession();
  const { snapshot, error } = useStore();
  const [weekOffset, setWeekOffset] = useState(0);
  const [showWaitlisted, setShowWaitlisted] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const [feedback, setFeedback] = useState<
    (Feedback & { userId: string }) | null
  >(null);
  const week = getWeekRange(now, weekOffset);
  const schedule =
    snapshot &&
    buildWeeklySchedule(
      snapshot,
      currentUser.id,
      now,
      weekOffset,
      showWaitlisted,
      showCancelled,
    );

  return (
    <div className="page-stack">
      <h1>一周日程</h1>
      <section className="schedule-section" aria-labelledby="schedule-title">
        <div className="schedule-toolbar">
          <div className="section-heading">
            <h2 id="schedule-title">
              {formatDay(week.startTime)} – {formatDay(week.endTime - 1)}
            </h2>
            <div className="control-group" aria-label="切换周次" role="group">
              <button
                className="button"
                type="button"
                onClick={() => setWeekOffset((offset) => offset - 1)}
              >
                上一周
              </button>
              <button
                className="button"
                type="button"
                onClick={() => setWeekOffset(0)}
              >
                本周
              </button>
              <button
                className="button"
                type="button"
                onClick={() => setWeekOffset((offset) => offset + 1)}
              >
                下一周
              </button>
            </div>
          </div>
          <div className="control-group schedule-filters">
            <label className="check-field" htmlFor="schedule-waitlisted">
              <input
                type="checkbox"
                id="schedule-waitlisted"
                checked={showWaitlisted}
                onChange={(event) => setShowWaitlisted(event.target.checked)}
              />
              <span>显示候补中活动</span>
            </label>
            <label className="check-field" htmlFor="schedule-cancelled">
              <input
                type="checkbox"
                id="schedule-cancelled"
                checked={showCancelled}
                onChange={(event) => setShowCancelled(event.target.checked)}
              />
              <span>显示已取消活动</span>
            </label>
          </div>
        </div>
        <FeedbackMessage
          sticky
          feedback={feedback?.userId === currentUser.id ? feedback : null}
          onDismiss={() => setFeedback(null)}
        />
        {schedule && snapshot ? (
          <div className="weekly-grid">
            {schedule.days.map(({ startTime, entries }, index) => (
              <section
                key={startTime}
                className="schedule-day"
                aria-label={weekdays[index]}
              >
                <h3>
                  <span>{weekdays[index]}</span>
                  <span>{formatDay(startTime)}</span>
                </h3>
                <div className="schedule-day-content">
                  {entries.length === 0 ? (
                    <p className="empty-day">暂无安排</p>
                  ) : (
                    entries.map((entry) => (
                      <ScheduleCard
                        key={entry.enrollment.id}
                        entry={entry}
                        enrollments={snapshot.enrollments}
                        now={now}
                        onFeedback={(message) =>
                          setFeedback({ ...message, userId: currentUser.id })
                        }
                      />
                    ))
                  )}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <p role="status">{error ? '日程数据暂不可用。' : '正在加载日程…'}</p>
        )}
      </section>
      {snapshot && <NotificationPanel key={currentUser.id} />}
    </div>
  );
}
