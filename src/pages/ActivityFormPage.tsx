import { Link, useParams } from 'react-router-dom';
import { NotFoundPage } from './NotFoundPage';

export function ActivityFormPage() {
  const { id } = useParams<'id'>();
  const activityId = id?.trim();

  if (id !== undefined && !activityId) {
    return <NotFoundPage />;
  }

  return (
    <section className="page-stack" aria-labelledby="form-title">
      <h1 id="form-title">{activityId ? '编辑活动' : '发布活动'}</h1>
      {activityId && (
        <dl className="record-meta">
          <dt>活动编号</dt>
          <dd>{activityId}</dd>
        </dl>
      )}
      <p>活动表单待接入。</p>
      <Link className="page-link" to="/organizer">
        返回发起管理
      </Link>
    </section>
  );
}
