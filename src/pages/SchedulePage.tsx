export function SchedulePage() {
  return (
    <div className="page-stack">
      <h1>一周日程</h1>
      <section className="content-section" aria-labelledby="schedule-title">
        <h2 id="schedule-title">本周安排</h2>
        <p>暂无日程。</p>
      </section>
      <section
        className="content-section"
        aria-labelledby="notifications-title"
      >
        <h2 id="notifications-title">站内通知</h2>
        <p>暂无通知。</p>
      </section>
    </div>
  );
}
