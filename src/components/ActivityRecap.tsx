import { useEffect, useRef, useState } from 'react';
import {
  accessMessage,
  type CommunityActivity,
  type CommunitySource,
  type Photo,
  type Rating,
} from '@/services/activityCommunity';
import { ActionButton, QueryNotice } from './RequestControls';
import { Resource, useSubmission } from './CommunityControls';

type Recap = NonNullable<CommunitySource['recap']>;

function Picture({
  photo,
  load,
  index,
}: {
  photo: Photo;
  load: Recap['photo'];
  index: number;
}) {
  const [url, set] = useState('');
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const alt = photo.description || '活动照片 ' + (index + 1);
  useEffect(() => {
    const c = new AbortController();
    let objectUrl: string | undefined;
    load(photo.id, c.signal)
      .then((blob) => {
        if (c.signal.aborted) return;
        if (!/^image\/(jpeg|png|webp)$/.test(blob.type)) throw new Error();
        objectUrl = URL.createObjectURL(blob);
        set(objectUrl);
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => {
      c.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [load, photo.id, attempt]);
  if (failed)
    return (
      <QueryNotice
        failed
        message={'第 ' + (index + 1) + ' 张照片加载失败。'}
        retry={() => {
          set('');
          fail(false);
          retry((n) => n + 1);
        }}
      />
    );
  if (!url) return <span>照片加载中…</span>;
  return (
    <div className="recap-photo">
      <button
        type="button"
        aria-label={'放大查看：' + alt}
        onClick={() => dialog.current?.showModal()}
      >
        <img src={url} alt={alt} onError={() => fail(true)} />
      </button>
      <dialog ref={dialog} aria-label={alt}>
        <img src={url} alt={alt} />
        <form method="dialog">
          <button className="button">关闭大图</button>
        </form>
      </dialog>
    </div>
  );
}
function RatingForm({
  initial,
  api,
  label,
}: {
  initial: Rating | null;
  api: Recap;
  label: string;
}) {
  const [saved, set] = useState(initial);
  const [stars, choose] = useState(0);
  const [comment, edit] = useState('');
  // 断网时提交可能已经生效，只回读本人的结果，不自动重发。
  const { submit, pending, failed } = useSubmission<Rating, Rating>(
    async (input, id, signal) => {
      try {
        return await api.rate(input, id, signal);
      } catch (error) {
        signal.throwIfAborted();
        const existing = await api.mine(signal);
        if (existing) return existing;
        throw error;
      }
    },
    set,
  );
  if (saved)
    return (
      <div role="status">
        <strong>
          已提交{label} · {saved.stars} 星
        </strong>
        <p>{saved.comment}</p>
      </div>
    );
  return (
    <form
      className="community-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (stars >= 1 && stars <= 5)
          void submit({ stars, comment: comment.trim() });
      }}
    >
      <fieldset className="recap-stars" disabled={pending}>
        <legend>评分（1～5 星）</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} data-filled={n <= stars}>
            <input
              type="radio"
              required
              name="rating"
              value={n}
              checked={stars === n}
              onChange={() => choose(n)}
              aria-label={n + ' 星'}
            />
            <span aria-hidden="true">{n <= stars ? '★' : '☆'}</span>
          </label>
        ))}
      </fieldset>
      <label>
        短评
        <textarea
          rows={3}
          disabled={pending}
          value={comment}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      {failed && (
        <p role="alert">未能确认提交结果。请刷新核对，或使用原内容重试。</p>
      )}
      <ActionButton
        type="submit"
        className="button-primary"
        busy={pending}
        disabled={!stars}
      >
        提交{label}
      </ActionButton>
    </form>
  );
}
function OpenRecap({ api, label }: { api: Recap; label: string }) {
  return (
    <>
      <h3>回顾相册</h3>
      <Resource name="相册" read={api.photos}>
        {(photos) =>
          photos.length ? (
            <div className="recap-grid">
              {photos.slice(0, 6).map((photo, index) => (
                <Picture
                  key={photo.id}
                  photo={photo}
                  index={index}
                  load={api.photo}
                />
              ))}
            </div>
          ) : (
            <p>尚未发布回顾照片。</p>
          )
        }
      </Resource>
      <h3>我的{label}</h3>
      <Resource name={label} read={api.mine}>
        {(initial) => <RatingForm initial={initial} api={api} label={label} />}
      </Resource>
    </>
  );
}

function RecapContent({ activity: a, viewer, api }: Props) {
  if (a.status === 'cancelled') return <p>活动已取消，不开放回顾。</p>;
  const label = a.checkInEnabled ? '评价' : '反馈';
  const group = a.checkInEnabled ? '有效签到的参加者' : '正式报名者';
  if (!api || !viewer)
    return (
      <>
        <p>
          活动正常结束后，{group}可查看回顾相册并提交一次{label}。
        </p>
        <p>
          {!api ? '相册和' + label + '暂未开放。' : '请先登录以核对回顾资格。'}
        </p>
      </>
    );
  return (
    <Resource name="回顾资格" read={api.access}>
      {(access) => {
        const message = accessMessage(a, viewer, access);
        return message ? (
          <p>{message}</p>
        ) : (
          <OpenRecap api={api} label={label} />
        );
      }}
    </Resource>
  );
}
interface Props {
  activity: CommunityActivity;
  viewer: string | null;
  api?: Recap;
}
export function ActivityRecap(props: Props) {
  return (
    <section className="community-panel" aria-label="活动回顾">
      <h2>活动回顾</h2>
      <RecapContent {...props} />
    </section>
  );
}
