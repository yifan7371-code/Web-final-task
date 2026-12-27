import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  ChartColumn,
  ClipboardList,
  Pencil,
  RefreshCw,
  ScanLine,
} from 'lucide-react';
import { Dialog } from '@/components/campus/Dialog';
import { detailPath, timeRange, useJob } from '@/components/campus/helpers';
import { activityTextField } from '@/types/activityCreation';
import type { PublicActivity } from '@/types/publicActivity';
import type { RosterEntry } from '@/types/organizer';
import {
  prepareCancellation,
  submitManagement,
  confirmManagement,
  type ManagementDraft,
} from '@/services/organizerApi';
import {
  ActivityTitle,
  managePath,
  readManagement,
  type Snapshot,
} from './Management';
import { Share } from './Share';

const names = {
  enrolled: '正式报名',
  waitlisted: '候补',
  withdrawn: '已退出',
  cancelled_by_activity: '随活动取消',
  waitlist_expired: '已清退',
};
function entryLabel(entry: RosterEntry) {
  if (entry.status === 'waitlisted') return '候补第 ' + entry.position + ' 位';
  return (
    names[entry.status] + (entry.endedAs ? ' · 原' + names[entry.endedAs] : '')
  );
}

export function RosterList({
  entries,
  action,
}: {
  entries: RosterEntry[];
  action?: (row: RosterEntry) => React.ReactNode;
}) {
  if (!entries.length) return <p className="c-muted">暂时没有记录。</p>;
  return (
    <ul className="roster-lines">
      {entries.map((row) => (
        <li key={row.enrollmentId}>
          <div className="roster-person">
            <strong>{row.nickname}</strong>
            <span className="c-muted">报名编号 {row.enrollmentId}</span>
          </div>
          <span className="badge">{entryLabel(row)}</span>
          {action?.(row)}
        </li>
      ))}
    </ul>
  );
}

function RosterPanel({
  snapshot,
  reload,
}: {
  snapshot: Snapshot;
  reload: () => void;
}) {
  const { activity, roster } = snapshot;
  const [group, setGroup] = useState('当前');
  const current = roster.entries.filter(
    (row) => row.status === 'enrolled' || row.status === 'waitlisted',
  );
  const history = roster.entries.filter(
    (row) => row.status !== 'enrolled' && row.status !== 'waitlisted',
  );
  return (
    <section className="c-panel c-stack">
      <div className="c-row">
        <h2>
          <ClipboardList size={19} /> 报名名单
        </h2>
        <button className="c-btn" onClick={reload}>
          <RefreshCw size={16} />
          刷新名单
        </button>
      </div>
      <p>
        正式报名 {activity.enrolled}/{activity.capacity} · 候补{' '}
        {activity.waitlisted}/{activity.waitlistLimit} · 版本 {roster.rev}
      </p>
      {roster.status === 'open' && (
        <div className="c-flow">
          {['当前', '历史'].map((name) => (
            <button
              className="c-btn"
              key={name}
              aria-pressed={group === name}
              onClick={() => setGroup(name)}
            >
              {name}记录
            </button>
          ))}
        </div>
      )}
      <RosterList
        entries={
          roster.status === 'cancelled' || group === '历史' ? history : current
        }
      />
    </section>
  );
}

function Cancel({
  activity,
  reload,
}: {
  activity: PublicActivity;
  reload: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const job = useJob();
  const [preview, show] = useState<PublicActivity>();
  const [reason, explain] = useState('');
  const [pending, hold] = useState<ManagementDraft>();
  const [conflict, setConflict] = useState(false);
  function begin() {
    void job.run(async (signal) => {
      const latest = await readManagement(activity.id, signal);
      if (latest.activity.status === 'cancelled') return reload();
      show(latest.activity);
      setConflict(false);
    });
  }
  function submit(draft: ManagementDraft, check = false) {
    void job.run(async (signal) => {
      const result = await (check ? confirmManagement : submitManagement)(
        draft,
        signal,
      );
      signal.throwIfAborted();
      if (result.state === 'pending') {
        hold(draft);
        return;
      }
      hold(undefined);
      if (result.state === 'conflict') {
        job.setError(result.message);
        setConflict(true);
        return;
      }
      show(undefined);
      reload();
    });
  }
  const text = activityTextField(reason);
  return (
    <div className="c-stack">
      <button
        ref={trigger}
        className="c-btn danger"
        disabled={job.busy}
        onClick={begin}
      >
        取消活动
      </button>
      {!preview && job.error && <p role="alert">{job.error}</p>}
      {preview && (
        <Dialog
          returnTo={trigger}
          title="确认取消活动"
          close={() => {
            show(undefined);
            job.setError('');
          }}
          locked={job.busy || !!pending}
        >
          <div className="c-stack">
            <h3>{preview.title}</h3>
            <p>
              {timeRange(preview)} · {preview.location}
            </p>
            <p>
              取消后停止报名并通知 {preview.enrolled + preview.waitlisted}{' '}
              人。此操作无法恢复。
            </p>
            <label className="field">
              取消原因
              <textarea
                rows={3}
                required
                value={reason}
                onChange={(e) => explain(e.target.value)}
                disabled={job.busy || !!pending}
              />
            </label>
            {job.error && <p role="alert">{job.error}</p>}
            {conflict ? (
              <button className="c-btn" disabled={job.busy} onClick={begin}>
                重新核对最新场次
              </button>
            ) : pending ? (
              <>
                <p role="status">取消结果待确认，请核对原操作。</p>
                <button
                  className="c-btn"
                  disabled={job.busy}
                  onClick={() => submit(pending, true)}
                >
                  核对取消结果
                </button>
                <button
                  className="c-btn"
                  disabled={job.busy}
                  onClick={() => submit(pending)}
                >
                  按原编号重试
                </button>
                <button
                  className="c-text"
                  disabled={job.busy}
                  onClick={() => {
                    hold(undefined);
                    show(undefined);
                    reload();
                  }}
                >
                  退出并重新读取活动
                </button>
              </>
            ) : (
              <div className="c-row">
                <button
                  className="c-btn"
                  disabled={job.busy}
                  onClick={() => show(undefined)}
                >
                  保留活动
                </button>
                <button
                  className="c-btn danger"
                  disabled={job.busy || !text}
                  onClick={() =>
                    submit(prepareCancellation(preview, text, true))
                  }
                >
                  确认取消活动
                </button>
              </div>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Actions({ a }: { a: PublicActivity }) {
  const path = managePath(a.id);
  return (
    <div className="c-flow">
      {a.status === 'open' && (
        <Link className="c-btn" to={path + '/edit'}>
          <Pencil size={16} />
          编辑活动
        </Link>
      )}
      {a.checkInEnabled && a.status === 'open' && (
        <Link className="c-btn solid" to={path + '/scan'}>
          <ScanLine size={18} />
          现场签到
        </Link>
      )}
      <Link className="c-btn" to={path + '/report'}>
        <ChartColumn size={17} />
        公告与复盘
      </Link>
      <Link className="c-btn" to={detailPath(a.id)}>
        公开详情
      </Link>
    </div>
  );
}

export function Overview({
  snapshot,
  reload,
}: {
  snapshot: Snapshot;
  reload: () => void;
}) {
  const { activity: a, roster } = snapshot;
  return (
    <>
      <ActivityTitle activity={a} subtitle="活动管理" />
      <Actions a={a} />
      {roster.status === 'cancelled' && (
        <p className="small-warning" role="status">
          活动已取消 · {roster.cancelReason || '未记录原因'}
        </p>
      )}
      <div className="manage-columns">
        <RosterPanel snapshot={snapshot} reload={reload} />
        {a.status === 'open' && (
          <div className="c-stack">
            <section className="c-panel c-stack">
              <h2>分享活动</h2>
              <Share activity={a} />
            </section>
            <Cancel activity={a} reload={reload} />
          </div>
        )}
      </div>
    </>
  );
}
