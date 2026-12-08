import { Link, useParams } from 'react-router-dom';
import { NotFoundPage } from './NotFoundPage';

export function ActivityDetailPage() {
  const id = useParams<'id'>().id?.trim();

  if (!id) {
    return <NotFoundPage />;
  }

  return (
    <section className="page-stack" aria-labelledby="detail-title">
      <h1 id="detail-title">活动详情</h1>
      <dl className="record-meta">
        <dt>活动编号</dt>
        <dd>{id}</dd>
      </dl>
      <Link className="page-link" to="/">
        返回活动大厅
      </Link>
    </section>
  );
}
