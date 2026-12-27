import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy, Download, QrCode } from 'lucide-react';
import { Dialog } from '@/components/campus/Dialog';
import { QueryNotice } from '@/components/RequestControls';
import { detailPath, useJob, useQuery } from '@/components/campus/helpers';
import type { PublicActivity } from '@/types/publicActivity';
import { getActivity } from '@/services/httpApi';
import type { CoverUpload } from '@/services/activityCoverApi';
import { CoverTransfer } from './Cover';
import { managePath } from './Management';

function PosterLink({
  activity,
  url,
}: {
  activity: PublicActivity;
  url: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [image, setImage] = useState('');
  const { busy, run, error } = useJob();
  function generate() {
    void run(async (signal) => {
      const { poster } = await import('./poster');
      const png = await poster(activity, url);
      if (!signal.aborted) setImage(png);
    });
  }
  return (
    <>
      <button
        ref={trigger}
        className="c-btn"
        onClick={generate}
        disabled={busy}
      >
        <QrCode size={18} />
        {busy ? '生成海报中…' : '生成分享海报'}
      </button>
      {error && <p role="alert">{error}</p>}
      {image && (
        <Dialog
          returnTo={trigger}
          title="活动分享海报"
          close={() => setImage('')}
        >
          <div className="c-stack">
            <img
              className="share-poster"
              src={image}
              alt={activity.title + '的公开活动海报与二维码'}
            />
            <p className="c-muted">
              扫码打开公开详情。现场签到请让参与者出示个人活动票。
            </p>
            <a className="c-btn solid" href={image} download="荔园活动海报.png">
              <Download size={18} />
              下载海报
            </a>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function Share({ activity: a }: { activity: PublicActivity }) {
  const field = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  // 分享地址仅由本站 origin 和已验证的活动编号生成，不沿用当前私有页面地址。
  const url = new URL(detailPath(a.id), window.location.origin).href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage('活动链接已复制。');
    } catch {
      field.current?.select();
      setMessage('链接已选中，请手动复制。');
    }
  }
  return (
    <div className="c-stack">
      <label className="field">
        公开活动链接
        <input
          ref={field}
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
        />
      </label>
      <div className="c-flow">
        <button className="c-btn" onClick={copy}>
          <Copy size={16} />
          复制链接
        </button>
        <PosterLink key={a.coverVersion + '-' + a.rev} activity={a} url={url} />
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
export interface Completion {
  id: string;
  cover?: CoverUpload;
  created: boolean;
}
export function Published({ done }: { done: Completion }) {
  const read = useCallback(
    (signal: AbortSignal) => getActivity(done.id, signal),
    [done.id],
  );
  const q = useQuery(read);
  const heading = useCallback(
    (node: HTMLHeadingElement | null) => node?.focus(),
    [],
  );
  return (
    <section className="c-stack c-panel publication">
      <h1 tabIndex={-1} ref={heading}>
        <CheckCircle2 size={27} /> {done.created ? '活动已发布' : '活动已保存'}
      </h1>
      {done.cover && <CoverTransfer initial={done.cover} refresh={q.reload} />}
      {q.error ? (
        <QueryNotice failed message={q.error} retry={q.reload} />
      ) : (
        q.data && (
          <>
            <h2>{q.data.title}</h2>
            {q.data.status === 'open' && <Share activity={q.data} />}
          </>
        )
      )}
      <div className="c-flow">
        <Link className="c-btn solid" to={managePath(done.id)}>
          管理本场活动
        </Link>
        <Link className="c-btn" to={detailPath(done.id)}>
          查看活动详情
        </Link>
      </div>
    </section>
  );
}
