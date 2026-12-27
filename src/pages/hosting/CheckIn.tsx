import { useState } from 'react';
import { CheckCircle2, Hash, RefreshCw, UsersRound } from 'lucide-react';
import { Dialog } from '@/components/campus/Dialog';
import { QueryNotice } from '@/components/RequestControls';
import { stamp } from '@/components/campus/helpers';
import { ActivityTitle, type Snapshot } from './Management';
import { RosterList } from './Overview';
import { official, type AttendAction } from './attendance';
import { useBoard } from './useBoard';

type Desk = ReturnType<typeof useBoard>;
type Choose = (action: AttendAction) => void;
function Confirm({
  desk,
  action,
  close,
}: {
  desk: Desk;
  action: AttendAction;
  close: () => void;
}) {
  const row =
    action.method === 'generate'
      ? undefined
      : official(desk.board).find(
          (r) => r.enrollmentId === action.enrollmentId,
        );
  const verb = {
    generate: '刷新签到码',
    manual: '手动点到',
    revoke: '撤销签到',
  }[action.method];
  const hint = {
    generate: '新码生效后，原码将不能再用。已签到的记录会保留。',
    manual: '请核对报名编号，确认这位同学已到场。',
    revoke: '撤销后，此人可以在活动结束前重新签到。',
  }[action.method];
  return (
    <Dialog title={verb} close={close}>
      <div className="c-stack">
        <h3>{desk.board.activity.title}</h3>
        {row && (
          <p>
            {row.nickname} · 报名编号 {row.enrollmentId}
          </p>
        )}
        <p>{hint}</p>
        <div className="c-flow">
          <button className="c-btn" onClick={close}>
            返回核对
          </button>
          <button
            className="c-btn solid"
            disabled={desk.busy}
            onClick={() => {
              close();
              void desk.submit(action);
            }}
          >
            确认{verb}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
function CodePanel({ desk, choose }: { desk: Desk; choose: Choose }) {
  const code = desk.board.roster.checkinCode;
  const active = desk.state === 'open' && !desk.hidden;
  if (!active)
    return (
      <p className="c-panel" role="status">
        {desk.state === 'ended'
          ? '活动已结束，签到记录只读。'
          : '当前服务尚未提供签到数据。请稍后刷新名单。'}
      </p>
    );
  const generate = () => {
    const action = { method: 'generate', previous: code ?? null } as const;
    if (code) choose(action);
    else void desk.submit(action);
  };
  return (
    <section className="code-panel c-stack" aria-labelledby="site-code">
      <h2 id="site-code">
        <Hash size={20} />
        现场签到码
      </h2>
      <div className="code-display" aria-live="polite" aria-atomic="true">
        {code && !desk.busy ? (
          <strong aria-label={'签到码 ' + code.split('').join(' ')}>
            {code}
          </strong>
        ) : (
          <span>{desk.busy ? '正在核对…' : '尚未生成'}</span>
        )}
      </div>
      <button className="c-btn" disabled={desk.busy} onClick={generate}>
        <RefreshCw size={17} />
        {code ? '刷新签到码' : '生成签到码'}
      </button>
      <p>
        请正式报名者打开活动详情填写这 6 位数字。
        {code ? '刷新后原码立即失效。' : '生成后即可签到。'}
      </p>
    </section>
  );
}

function People({ desk, choose }: { desk: Desk; choose: Choose }) {
  const [query, search] = useState('');
  const people = official(desk.board);
  const list = people.filter((row) =>
    [row.nickname, row.enrollmentId].some((x) => x.includes(query.trim())),
  );
  const total = people.length;
  const arrived = people.filter((row) => row.checkedInAt != null).length;
  const known = people.every((row) => row.checkedInAt !== undefined);
  return (
    <section className="c-panel c-stack roll-call">
      <div className="c-row">
        <h2>
          <UsersRound size={20} />
          正式名单
        </h2>
        <button className="c-btn" disabled={desk.busy} onClick={desk.sync}>
          <RefreshCw size={16} />
          刷新名单
        </button>
      </div>
      <div className="roll-count" role="status">
        <strong>
          {known
            ? '已到场 ' + arrived + ' / ' + total + ' 人'
            : '正式报名 ' + total + ' 人'}
        </strong>
        <span className="c-muted">
          {desk.state === 'open' ? '每 4 秒更新' : ''}
        </span>
      </div>
      {known && total > 0 && (
        <progress max={total} value={arrived} aria-label="到场进度" />
      )}
      {total > 0 && (
        <label className="field">
          搜索正式名单
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="输入昵称或报名编号"
          />
        </label>
      )}
      {list.length === 0 ? (
        <p className="c-muted">
          {total ? '没有匹配的报名记录。' : '暂无正式报名，候补不计入人数。'}
        </p>
      ) : (
        <RosterList
          entries={list}
          action={(row) => {
            const at = row.checkedInAt;
            const id = row.enrollmentId;
            const action: AttendAction =
              at != null
                ? { method: 'revoke', enrollmentId: id, checkedInAt: at }
                : { method: 'manual', enrollmentId: id };
            return (
              <>
                {at != null && (
                  <span className="arrived">
                    <CheckCircle2 size={16} />
                    已到场 {stamp(at)}
                  </span>
                )}
                {desk.state === 'open' && (
                  <button
                    className="c-btn"
                    disabled={desk.busy}
                    onClick={() => choose(action)}
                  >
                    {at != null ? '撤销签到' : '手动点到'}
                  </button>
                )}
              </>
            );
          }}
        />
      )}
    </section>
  );
}
function LiveDesk({ snapshot }: { snapshot: Snapshot }) {
  const desk = useBoard(snapshot);
  const [action, choose] = useState<AttendAction>();
  if (desk.failure)
    return (
      <QueryNotice
        failed
        message={'未能确认最新名单。' + desk.failure}
        retry={desk.sync}
      />
    );
  if (desk.hidden) return <p>返回后将重新核对名单。</p>;
  if (desk.state === 'cancelled')
    return <p role="status">活动已取消，无法签到。</p>;
  return (
    <>
      <ActivityTitle activity={desk.board.activity} subtitle="现场管理" />
      {desk.error && (
        <p className="c-panel" role="alert">
          {desk.error}
        </p>
      )}
      {desk.message && (
        <p className="desk-note" role="status">
          {desk.message}
        </p>
      )}
      <div className="checkin-layout">
        <CodePanel desk={desk} choose={choose} />
        <People desk={desk} choose={choose} />
      </div>
      {action && desk.state === 'open' && (
        <Confirm desk={desk} action={action} close={() => choose(undefined)} />
      )}
    </>
  );
}
export function CheckIn({ snapshot }: { snapshot: Snapshot }) {
  const a = snapshot.activity;
  return a.checkInEnabled && a.status === 'open' ? (
    <LiveDesk snapshot={snapshot} />
  ) : (
    <h1>{a.status === 'cancelled' ? '活动已取消' : '本场无需签到'}</h1>
  );
}
