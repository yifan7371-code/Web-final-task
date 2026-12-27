import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck } from 'lucide-react';
import { timeRangesOverlap } from '@/domain/conflict';
import { getAgenda, type Slot } from '@/services/memberApi';
import { checkIn } from '@/services/detailApi';
import { ApiError } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';
import { ActionButton, QueryNotice } from './RequestControls';
import {
  clockOptions,
  stamp,
  useJob,
  useQuery,
  uncertain,
} from './campus/helpers';

const arrivalTime = new Intl.DateTimeFormat('zh-CN', {
  ...clockOptions,
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
export function ConflictDetails({ activity: a }: { activity: PublicActivity }) {
  const { data, error, reload } = useQuery(getAgenda);
  if (error)
    return <QueryNotice failed message="无法读取冲突场次。" retry={reload} />;
  const conflicts = data?.items.filter(
    (s) =>
      s.status === 'enrolled' &&
      s.id !== a.id &&
      timeRangesOverlap(s.startTime, s.endTime, a.startTime, a.endTime),
  );
  return (
    <aside className="detail-conflict">
      {conflicts?.map((s) => (
        <p key={s.id}>
          已报 <Link to={'/activities/' + s.id}>{s.title}</Link> ·{' '}
          {stamp(s.startTime)}
        </p>
      ))}
      <Link to="/schedule">核对我的日程</Link>
    </aside>
  );
}

function CodeForm({
  slot,
  reload,
  loading,
}: {
  slot: Slot;
  reload: () => void;
  loading: boolean;
}) {
  const [code, setCode] = useState('');
  const job = useJob();
  const input = useRef<HTMLInputElement>(null);

  const valid = /^[0-9]{6}$/.test(code);
  const arrival = slot.checkedInAt;
  function submit() {
    if (!valid || loading) return;
    void job.run(async (signal) => {
      try {
        await checkIn(slot.id, slot.enrollmentId, slot.endTime, code, signal);
        signal.throwIfAborted();

        setCode('');
        reload();
      } catch (e) {
        if (signal.aborted) return;
        if (uncertain(e)) {
          setCode('');
          reload();
          throw new Error('结果待确认，正在重新核对本人签到记录。');
        }
        if (e instanceof ApiError && e.code === 'CODE_INCORRECT') {
          setCode('');
          input.current?.focus();
        }
        if (e instanceof ApiError && [403, 409].includes(e.status)) reload();
        throw e;
      }
    });
  }
  return (
    <>
      {arrival ? (
        <p className="arrival-badge" role="status">
          <BadgeCheck aria-hidden="true" size={20} />
          已签到 · 到场时间 {arrivalTime.format(arrival)}
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label>
            现场签到码
            <input
              ref={input}
              inputMode="numeric"
              autoComplete="off"
              type="text"
              pattern="[0-9]{6}"
              value={code}
              readOnly={job.busy}
              onChange={(e) => {
                setCode(e.target.value);
                job.setError('');
              }}
              placeholder="6 位数字"
            />
          </label>
          <ActionButton
            className="button-primary"
            type="submit"
            busy={job.busy}
            disabled={!valid || loading}
          >
            确认签到
          </ActionButton>
        </form>
      )}
      {code && !valid && <p className="field-error">请输入恰好 6 位数字。</p>}
      {job.error && <p role="alert">{job.error}</p>}
    </>
  );
}
export function ParticipantCheckIn({
  activity: a,
}: {
  activity: PublicActivity;
}) {
  const { data, error, reload, loading } = useQuery(getAgenda);
  useEffect(() => {
    function refresh() {
      if (!document.hidden) reload();
    }
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 15000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [reload]);
  if (error)
    return (
      <QueryNotice
        failed
        message={'签到状态读取失败。' + error}
        retry={reload}
      />
    );
  if (!data) return <p>正在核对签到状态…</p>;
  const slot = data.items.find(
    (s) => s.id === a.id && s.status === 'enrolled' && s.checkInEnabled,
  );
  if (!slot) return <p>当前报名已变更，请刷新详情。</p>;
  const ended = data.today >= slot.endTime;
  return (
    <section className="participant-checkin" aria-label="现场签到">
      <div className="section-heading">
        <h2>现场签到</h2>
        <button className="detail-reload" disabled={loading} onClick={reload}>
          刷新签到状态
        </button>
      </div>
      {ended && !slot.checkedInAt ? (
        <p>活动已结束，签到已关闭。</p>
      ) : (
        <CodeForm
          key={slot.enrollmentId + ':' + slot.checkedInAt}
          slot={slot}
          loading={loading}
          reload={reload}
        />
      )}
    </section>
  );
}
