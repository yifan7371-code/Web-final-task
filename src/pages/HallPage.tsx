import { Link } from 'react-router-dom';

export function HallPage() {
  return (
    <div className="page-stack">
      <section className="hall-intro" aria-labelledby="hall-title">
        <div className="hall-intro-copy">
          <h1 id="hall-title">活动大厅</h1>
          <p>浏览校园讲座、社团活动和志愿服务，安排你的课余时间。</p>
        </div>
        <img
          className="hall-cover"
          src={`${import.meta.env.BASE_URL}covers/default.svg`}
          alt="蓝灰色插图中的校园教学楼、钟塔和树木"
          width="640"
          height="360"
        />
      </section>
      <section
        className="content-section"
        aria-labelledby="activity-list-title"
      >
        <h2 id="activity-list-title">活动列表</h2>
        <p>暂无活动。</p>
        <Link className="page-link" to="/organizer/new">
          发布活动
        </Link>
      </section>
    </div>
  );
}
