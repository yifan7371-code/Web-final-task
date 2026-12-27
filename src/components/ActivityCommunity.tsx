import { useMemo, type ReactNode } from 'react';
import {
  communityApi,
  type CommunityActivity,
} from '@/services/activityCommunity';
import { Resource, updatedAt } from './CommunityControls';
import { ActivityQuestions } from './ActivityQuestions';
import { ActivityRecap } from './ActivityRecap';
import '@/styles/activity-community.css';

export function ActivityCommunity({
  activity,
  viewer,
  children,
}: {
  activity: CommunityActivity;
  viewer: string | null;
  children: ReactNode;
}) {
  const source = useMemo(
    () => communityApi.open?.(activity.id, viewer),
    [activity.id, viewer],
  );
  return (
    <div
      className="activity-community"
      key={JSON.stringify([activity.id, viewer])}
    >
      {source?.announcement && (
        <section
          className="community-panel pinned-notice"
          aria-label="活动公告"
        >
          <h2>活动公告</h2>
          <Resource name="公告" read={source.announcement}>
            {(notice) =>
              notice ? (
                <>
                  <p>{notice.body}</p>
                  <small>
                    更新于 {updatedAt(notice.updatedAt)}（北京时间）
                  </small>
                </>
              ) : (
                <p>暂无公告。</p>
              )
            }
          </Resource>
        </section>
      )}
      {children}
      {!source?.announcement && (
        <p className="pending-notice">
          活动公告暂未开放，请以活动详情中的时间和地点为准。
        </p>
      )}
      <div className="community-columns">
        <ActivityQuestions
          api={source?.discussion}
          viewer={viewer}
          id={activity.id}
        />
        <ActivityRecap
          key={activity.status}
          api={source?.recap}
          activity={activity}
          viewer={viewer}
        />
      </div>
    </div>
  );
}
