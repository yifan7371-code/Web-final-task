import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Megaphone, RefreshCw } from 'lucide-react';
import { stamp, useJob, useQuery } from '@/components/campus/helpers';
import { QueryNotice } from '@/components/RequestControls';
import { activityTextField } from '@/types/activityCreation';
import { ActivityTitle, managePath, type Snapshot } from './Management';
import { useBoard } from './useBoard';
import { attendanceRate, boardNow, type Board } from './attendance';
import {
  postAnnouncement,
  readAnnouncement,
  type Announcement,
} from './reviewApi';
import { Album } from './Album';

function AnnouncementEditor({
  id,
  announcement,
}: {
  id: string;
  announcement: Announcement | null;
}) {
  const [current, save] = useState(announcement);
  const [text, edit] = useState(announcement?.text ?? '');
  const { busy, run, error } = useJob();
  function post() {
    void run(async (signal) => {
      const result = await postAnnouncement(id, text, signal);
      if (!signal.aborted) {
        save(result);
        edit(result.text);
      }
    });
  }
  return (
    <div className="c-stack">
      {current && (
        <div className="change-after">
          <p className="announcement-copy">{current.text}</p>
          <small role="status">
            已置顶 · 更新于 {stamp(current.updatedAt)}
          </small>
        </div>
      )}
      <label className="field">
        公告内容
        <textarea
          rows={4}
          readOnly={busy}
          value={text}
          onChange={(e) => edit(e.target.value)}
          placeholder="如集合地点、入场指引或天气提醒"
        />
      </label>
      <p className="c-muted">
        公告会置顶显示在公开详情，请勿填写个人票码或联系方式。
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        disabled={
          busy ||
          !activityTextField(text) ||
          activityTextField(text) === current?.text
        }
        className="c-btn solid"
        onClick={post}
      >
        {busy ? '正在保存…' : current ? '更新公告' : '发布公告'}
      </button>
    </div>
  );
}

function AnnouncementPanel({ id }: { id: string }) {
  const read = useCallback(
    (signal: AbortSignal) => readAnnouncement(id, signal),
    [id],
  );
  const q = useQuery(read);
  return (
    <section className="c-panel c-stack">
      <h2>
        <Megaphone size={19} /> 活动公告
      </h2>
      {q.error ? (
        <QueryNotice
          failed
          message={'无法读取公告。' + q.error}
          retry={q.reload}
        />
      ) : q.data === undefined ? (
        <p role="status">正在读取公告…</p>
      ) : (
        <AnnouncementEditor id={id} announcement={q.data} />
      )}
    </section>
  );
}

function Metric({ name, value }: { name: string; value: string | number }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}
function Stats({ board }: { board: Board }) {
  const a = board.activity;
  const { enrolled, checkIns, feedbackCount, averageRating } = board.summary;
  const ended = boardNow(board) >= a.endTime;
  const present = checkIns?.length ?? 0;
  return (
    <>
      <dl className="metrics">
        <Metric name="正式报名" value={enrolled} />
        {a.checkInEnabled && (
          <>
            <Metric name="已到场" value={present} />
            <Metric
              name={ended ? '未到场' : '尚未签到'}
              value={enrolled - present}
            />
            {ended && (
              <Metric name="到场率" value={attendanceRate(present, enrolled)} />
            )}
          </>
        )}
        {ended && (
          <>
            <Metric name="反馈人数" value={feedbackCount} />
            <Metric
              name="平均评分"
              value={
                averageRating === null
                  ? '暂无数据'
                  : averageRating.toFixed(1) + ' / 5'
              }
            />
          </>
        )}
      </dl>
      <p className="c-muted">
        {ended ? '活动已结束。' : '活动结束后生成最终统计。'}
        {a.checkInEnabled
          ? '到场只计有效签到，候补与已退出者不计入正式名单。'
          : '正式报名者可在活动结束后反馈。'}
      </p>
    </>
  );
}
function Statistics({ snapshot }: { snapshot: Snapshot }) {
  const q = useBoard(snapshot.activity.id);
  return (
    <section className="c-panel c-stack">
      <div className="c-row">
        <h2>活动复盘</h2>
        <button className="c-btn" disabled={q.loading} onClick={q.reload}>
          <RefreshCw size={15} />
          刷新统计
        </button>
      </div>
      {q.error ? (
        <>
          <p>最近一次读取的正式报名人数为 {snapshot.activity.enrolled} 人。</p>
          <p role="alert">统计暂不可用。{q.error}</p>
        </>
      ) : q.data ? (
        <Stats board={q.data} />
      ) : (
        <p role="status">正在核对名单与统计…</p>
      )}
    </section>
  );
}

export function Report({ snapshot }: { snapshot: Snapshot }) {
  const a = snapshot.activity;
  return (
    <>
      <ActivityTitle activity={a} subtitle="公告与复盘" />
      <Link className="c-text back-link" to={managePath(a.id)}>
        返回本场管理
      </Link>
      {a.status === 'cancelled' ? (
        <p className="small-warning">本场已取消，不开放评价和相册。</p>
      ) : (
        <>
          <Statistics snapshot={snapshot} />
          <div className="manage-columns">
            <Album activity={a} />
            <AnnouncementPanel id={a.id} />
          </div>
        </>
      )}
    </>
  );
}
