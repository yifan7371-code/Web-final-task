import type { EnrollmentRecord } from '@/types';
import { queueFor } from '../domain/queue';

interface RosterProps {
  activityId: string;
  enrollments: EnrollmentRecord[];
  userId: string;
}

function RosterList({
  records,
  label,
  userId,
}: {
  records: EnrollmentRecord[];
  label: string;
  userId: string;
}) {
  return (
    <section className="detail-roster-group" aria-label={label}>
      <h3>
        {label} <span>（{records.length} 人）</span>
      </h3>
      {records.length === 0 ? (
        <p>{label === '候补名单' ? '暂无候补人员' : '暂无已报名人员'}</p>
      ) : (
        <ol>
          {records.map((record) => (
            <li key={record.id}>
              <span>
                {record.userName}
                {record.userId === userId ? '（你）' : ''}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function RosterColumns({
  activityId,
  enrollments,
  userId,
}: RosterProps) {
  const records = enrollments
    .filter((r) => r.activityId === activityId)
    .sort((a, b) => a.createdAt - b.createdAt);
  return (
    <div className="detail-roster-columns">
      <RosterList
        records={records.filter((r) => r.status === 'enrolled')}
        label="已报名名单"
        userId={userId}
      />
      <RosterList
        records={queueFor(enrollments, activityId)}
        label="候补名单"
        userId={userId}
      />
    </div>
  );
}

export function ActivityRoster(props: RosterProps) {
  return (
    <section
      className="detail-roster content-section"
      aria-labelledby="roster-title"
    >
      <h2 id="roster-title">实时报名与候补名单</h2>
      <p>
        候补按入队先后排列；有空位且距开场大于 1
        小时时按序递补，撞期者将收到通知。
      </p>
      <RosterColumns {...props} />
    </section>
  );
}
