import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <section className="page-stack" aria-labelledby="not-found-title">
      <h1 id="not-found-title">404 页面未找到</h1>
      <p>请检查地址，或返回活动大厅。</p>
      <Link className="page-link" to="/">
        返回活动大厅
      </Link>
    </section>
  );
}
