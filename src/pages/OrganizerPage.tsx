import { Link } from 'react-router-dom';

export function OrganizerPage() {
  return (
    <div className="page-stack">
      <h1>发起管理</h1>
      <section
        className="content-section"
        aria-labelledby="organizer-activities-title"
      >
        <h2 id="organizer-activities-title">我发起的活动</h2>
        <p>暂无已发布活动。</p>
        <Link className="page-link" to="/organizer/new">
          发布活动
        </Link>
      </section>
    </div>
  );
}
