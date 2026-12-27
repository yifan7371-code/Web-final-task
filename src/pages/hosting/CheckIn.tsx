import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { Dialog } from '@/components/campus/Dialog';
import { stamp, uncertain, useJob } from '@/components/campus/helpers';
import { QueryNotice } from '@/components/RequestControls';
import { ActivityTitle, managePath, type Snapshot } from './Management';
import { RosterList } from './Overview';
import { Camera } from './Camera';
import {
  boardNow,
  official,
  opensAt,
  record,
  windowOf,
  type AttendAction,
  type Board,
} from './attendance';
import { useBoard } from './useBoard';

function Confirmation({
  board,
  action,
  confirm,
  close,
  busy,
}: {
  board: Board;
  action: AttendAction;
  confirm: () => void;
  close: () => void;
  busy: boolean;
}) {
  const row =
    action.method === 'scan'
      ? undefined
      : official(board).find((r) => r.enrollmentId === action.enrollmentId);
  const revoke = action.method === 'revoke';
  return (
    <Dialog
      title={revoke ? '撤销签到' : row ? '手动签到' : '核对个人活动票'}
      close={close}
      locked={busy}
    >
      <div className="c-stack">
        <h3>{board.activity.title}</h3>
        {row && (
          <p>
            {row.nickname} · 报名编号 {row.enrollmentId}
          </p>
        )}
        <p>
          {revoke
            ? '撤销后将从到场人数中移除，结束前可重新登记。'
            : '请当面核对持票人、场次和票面信息后确认。'}
        </p>
        <div className="c-row">
          <button className="c-btn" disabled={busy} onClick={close}>
            返回名单
          </button>
          <button
            className={revoke ? 'c-btn danger' : 'c-btn solid'}
            disabled={busy}
            onClick={confirm}
          >
            {revoke ? '确认撤销' : '确认签到'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function BoardEntries({
  board,
  enabled,
  choose,
}: {
  board: Board;
  enabled: boolean;
  choose: (op: AttendAction) => void;
}) {
  const [search, setSearch] = useState('');
  const rows = official(board).filter((e) =>
    [e.nickname, e.enrollmentId].some((name) => name.includes(search.trim())),
  );
  const arrivals = new Map(
    board.summary.checkIns?.map((item) => [item.enrollmentId, item]),
  );
  const ended = boardNow(board) >= board.activity.endTime;
  return (
    <section className="c-stack c-panel">
      <h2>{enabled ? '从名单手动签到' : '正式报名名单'}</h2>
      <label className="field">
        搜索正式名单
        <input
          type="search"
          placeholder="昵称或报名编号"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <RosterList
        entries={rows}
        action={({ enrollmentId }) => {
          const found = arrivals.get(enrollmentId);
          if (found)
            return (
              <>
                <span className="c-muted">
                  {stamp(found.checkedInAt)} ·{' '}
                  {found.method === 'scan' ? '扫码' : '手动'}
                </span>
                {enabled && (
                  <button
                    className="c-btn danger"
                    onClick={() =>
                      choose({
                        method: 'revoke',
                        enrollmentId,
                        checkInId: found.checkInId,
                      })
                    }
                  >
                    撤销签到
                  </button>
                )}
              </>
            );
          return enabled ? (
            <button
              className="c-btn"
              onClick={() => choose({ method: 'manual', enrollmentId })}
            >
              手动签到
            </button>
          ) : (
            <span>{ended ? '未到场' : '尚未签到'}</span>
          );
        }}
      />
    </section>
  );
}

type Notice = { text: string; pending?: boolean; seenAt?: number };
function useRegistration(reload: () => void) {
  const [action, select] = useState<AttendAction>();
  const [again, setAgain] = useState(false);
  function choose(next?: AttendAction) {
    if (next?.method === 'scan') setAgain(true);
    if (next) reset();
    select(next);
  }
  const [notice, tell] = useState<Notice>();
  const job = useJob();
  function confirm(board: Board) {
    if (!action) return;
    void job.run(async (signal) => {
      try {
        const r = await record(board, action, signal);
        signal.throwIfAborted();
        const text =
          'revoked' in r
            ? '签到已撤销。'
            : r.nickname +
              ' · ' +
              (r.duplicate ? '已登记，仍计一次' : '签到成功') +
              ' · 首次到场 ' +
              stamp(r.checkedInAt);
        tell({ text });
        reload();
      } catch (e) {
        signal.throwIfAborted();
        if (!uncertain(e)) throw e;
        tell({
          text: '结果待确认，请恢复网络后重新核对名单。',
          pending: true,
          seenAt: board.loadedAt,
        });
      } finally {
        if (!signal.aborted) choose(undefined);
      }
    });
  }
  function reset() {
    tell(undefined);
    job.setError('');
  }
  return { action, choose, notice, confirm, reset, job, again };
}

function periodLabel(board: Board) {
  const a = board.activity;
  return boardNow(board) >= a.endTime
    ? '活动已结束，停止登记和撤销。'
    : '登记时段 ' + stamp(opensAt(a)) + ' 至 ' + stamp(a.endTime);
}
function awaiting(notice: Notice | undefined, board: Board) {
  return !!notice?.pending && notice.seenAt === board.loadedAt;
}
function canRecord(
  phase: string,
  pending: boolean,
  loading: boolean,
  busy: boolean,
) {
  return phase === 'open' && !pending && !loading && !busy;
}
function Desk({
  board,
  loading,
  reload,
}: {
  board: Board;
  loading: boolean;
  reload: () => void;
}) {
  const { action, choose, notice, confirm, reset, job, again } =
    useRegistration(reload);
  const a = board.activity;
  const phase = windowOf(a, boardNow(board));
  // 核对时可能跨过结束时刻或换了一份名单。旧确认框不再接受写入。
  useEffect(() => {
    if (action && (phase !== 'open' || loading) && !job.busy) choose(undefined);
  }, [action, phase, loading, job.busy, choose]);
  const pending = awaiting(notice, board);
  const enabled = canRecord(phase, !!pending, loading, job.busy);
  if (['cancelled', 'disabled'].includes(phase))
    return <p role="status">本场活动不可登记。</p>;
  return (
    <>
      <div className="c-panel c-stack">
        <div className="c-row">
          <h2>
            已到场 {board.summary.checkIns?.length} / {board.summary.enrolled}{' '}
            人
          </h2>
          <button
            className="c-btn"
            disabled={loading || job.busy}
            onClick={reload}
          >
            <RefreshCw size={16} />
            {pending ? '重新核对名单' : '刷新名单'}
          </button>
        </div>
        <p>{periodLabel(board)}</p>
        <NoticeArea notice={notice} pending={!!pending} error={job.error} />
        {enabled && !action && (
          <Camera
            again={again}
            onTicket={(token) => choose({ method: 'scan', token })}
            clearResult={reset}
          />
        )}
        {phase === 'early' && (
          <p role="status">尚未开放签到。开场前 30 分钟可登记。</p>
        )}
      </div>
      <BoardEntries board={board} enabled={enabled} choose={choose} />
      {action && (
        <Confirmation
          board={board}
          action={action}
          busy={job.busy}
          close={() => choose(undefined)}
          confirm={() => confirm(board)}
        />
      )}
    </>
  );
}

function NoticeArea({
  notice,
  pending,
  error,
}: {
  notice?: Notice;
  pending: boolean;
  error: string;
}) {
  if (error) return <p role="alert">{error}</p>;
  if (!notice) return null;
  const text =
    notice.pending && !pending
      ? '名单已重新读取，请按报名编号核对到场结果。'
      : notice.text;
  return (
    <p
      role="status"
      className={pending ? 'small-warning' : 'registration-feedback'}
    >
      {text}
    </p>
  );
}

function LiveDesk({ id }: { id: string }) {
  const q = useBoard(id);
  if (q.error)
    return (
      <QueryNotice
        failed
        message={'暂时无法核对签到名单。' + q.error}
        retry={q.reload}
      />
    );
  if (!q.data) return <QueryNotice message="正在核对本场签到时段…" />;
  return <Desk board={q.data} loading={q.loading} reload={q.reload} />;
}

export function CheckIn({ snapshot }: { snapshot: Snapshot }) {
  const a = snapshot.activity;
  return (
    <>
      <ActivityTitle activity={a} subtitle="现场管理" />
      <Link className="c-text back-link" to={managePath(a.id)}>
        返回本场管理
      </Link>
      {a.checkInEnabled && a.status === 'open' ? (
        <LiveDesk id={a.id} />
      ) : (
        <p role="status">本场活动不可登记，请返回查看报名名单。</p>
      )}
    </>
  );
}
