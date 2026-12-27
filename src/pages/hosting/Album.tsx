import { useCallback, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/campus/Dialog';
import { QueryNotice } from '@/components/RequestControls';
import { readable, useJob, useQuery } from '@/components/campus/helpers';
import { compressCover } from '@/services/activityCoverApi';
import { ApiError } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';
import { Preview } from './Cover';
import {
  listPhotos,
  putPhoto,
  removePhoto,
  slots,
  type Photo,
  type Upload,
} from './reviewApi';

type Draft = { slot: number; file: File; prepared?: Upload; failure?: string };
type Item = Photo | Draft;
const put = (rows: Item[], item: Item) =>
  [...rows.filter((r) => r.slot !== item.slot), item].sort(
    (a, b) => a.slot - b.slot,
  );

function StoredPhoto({
  id,
  photo,
  drop,
}: {
  id: string;
  photo: Photo;
  drop: () => void;
}) {
  const [confirm, ask] = useState(false);
  const [failed, mark] = useState(false);
  const [attempt, retry] = useState(0);
  const { run, busy, error, setError } = useJob();
  function remove() {
    void run(async (signal) => {
      await removePhoto(id, photo, signal);
      if (!signal.aborted) drop();
    });
  }
  function close() {
    ask(false);
    setError('');
  }
  return (
    <div className="album-item c-stack">
      {failed ? (
        <QueryNotice
          failed
          message="无法查看照片。"
          retry={() => {
            mark(false);
            retry((n) => n + 1);
          }}
        />
      ) : (
        <img
          key={attempt}
          src={photo.url}
          alt={'回顾照片 ' + photo.slot}
          onError={() => mark(true)}
        />
      )}
      <div className="c-row">
        <span className="c-muted">照片 {photo.slot} · 已保存</span>
        <button
          className="c-btn danger"
          onClick={() => ask(true)}
          aria-label={'删除照片 ' + photo.slot}
        >
          <Trash2 size={16} />
          删除
        </button>
      </div>
      {confirm && (
        <Dialog title="删除这张照片？" close={close} locked={busy}>
          <div className="c-stack">
            <img
              className="file-preview"
              src={photo.url}
              alt={'待删除的照片 ' + photo.slot}
            />
            <p>删除后，相册和原图片地址都将无法查看这张照片。</p>
            {error && <p role="alert">{error}</p>}
            <div className="c-row">
              <button disabled={busy} className="c-btn" onClick={close}>
                保留照片
              </button>
              <button disabled={busy} className="c-btn danger" onClick={remove}>
                确认删除
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

// 先查原位置。回包丢失但已落库时复用原记录，不向另一位置补写副本。
async function sendPhoto(
  id: string,
  job: Upload,
  signal: AbortSignal,
  verify: boolean,
) {
  if (verify) {
    const existing = (await listPhotos(id, signal)).find(
      (p) => p.slot === job.slot,
    );
    if (existing?.uploadId === job.uploadId) return existing;
    if (existing)
      throw new Error(
        '此位置已由另一台设备保存，请重新读取相册，勿覆盖新照片。',
      );
  }
  signal.throwIfAborted();
  return putPhoto(id, job, signal);
}

function PendingPhoto({
  draft,
  id,
  save,
  drop,
}: {
  draft: Draft;
  id: string;
  save: (p: Photo) => void;
  drop: () => void;
}) {
  const { prepared, slot, file, failure } = draft;
  const { run, busy, error } = useJob();
  const sent = useRef(false);
  const [tried, setTried] = useState(false);
  function upload() {
    if (!prepared) return;
    void run(async (signal) => {
      const verify = sent.current;
      sent.current = true;
      setTried(true);
      const photo = await sendPhoto(id, prepared, signal, verify);
      if (!signal.aborted) save(photo);
    });
  }
  return (
    <div className="album-item c-stack" aria-busy={busy}>
      {prepared && <Preview file={prepared.jpeg} alt={'待上传照片 ' + slot} />}
      <div className="c-stack">
        <p className="c-muted">
          照片 {slot} · {file.name}
        </p>
        <PhotoProgress
          busy={busy}
          prepared={!!prepared}
          failure={failure || error}
        />
      </div>
      <div className="c-flow">
        {prepared && (
          <button className="c-btn" disabled={busy} onClick={upload}>
            {tried ? '重试照片 ' : '上传照片 '}
            {slot}
          </button>
        )}
        <button className="c-text" disabled={busy} onClick={drop}>
          移除选择
        </button>
      </div>
    </div>
  );
}

function PhotoProgress({
  busy,
  prepared,
  failure,
}: {
  busy: boolean;
  prepared: boolean;
  failure: string | undefined;
}) {
  if (failure) return <p role="alert">{failure}</p>;
  if (busy || !prepared)
    return (
      <label className="c-muted">
        {busy ? '正在上传和核对…' : '正在检查和压缩…'}
        <progress />
      </label>
    );
  return <span className="badge">已压缩 · 待上传</span>;
}

function AlbumWorkspace({
  activity,
  initial,
}: {
  activity: PublicActivity;
  initial: Photo[];
}) {
  const [items, setItems] = useState<Item[]>(initial);
  const { run, busy, error, setError } = useJob();
  const [notice, say] = useState('');
  const free = slots.filter((n) => !items.some((p) => p.slot === n));
  function add(files: File[]) {
    setError('');
    say('');
    if (files.length > free.length) {
      setError('相册最多 6 张，目前还可选择 ' + free.length + ' 张。');
      return;
    }
    void run(async (signal) => {
      for (const [i, file] of files.entries()) {
        signal.throwIfAborted();
        const draft: Draft = { slot: free[i], file };
        setItems((rows) => put(rows, draft));
        const result = await preparePhoto(draft);
        if (!signal.aborted) setItems((rows) => put(rows, result));
      }
    });
  }
  function save(p: Photo) {
    setItems((rows) => put(rows, p));
    say('照片 ' + p.slot + ' 已保存。');
  }
  function drop(p: Item) {
    setItems((rows) => rows.filter((item) => item.slot !== p.slot));
    say('照片 ' + p.slot + ('photoId' in p ? ' 已删除。' : ' 已移除。'));
    setError('');
  }
  return (
    <>
      <div className="c-row">
        <label className="file-button c-btn">
          <ImagePlus size={16} />
          选择回顾照片
          <input
            type="file"
            multiple
            name="photos"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy || !free.length}
            aria-describedby="photo-guidance"
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
        <span className="c-muted">已选 {items.length} / 6</span>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="album-grid">
        {items.map((p) =>
          'photoId' in p ? (
            <StoredPhoto
              key={p.photoId}
              id={activity.id}
              photo={p}
              drop={() => drop(p)}
            />
          ) : (
            <PendingPhoto
              key={'draft-' + p.slot}
              draft={p}
              id={activity.id}
              save={save}
              drop={() => drop(p)}
            />
          ),
        )}
      </div>
    </>
  );
}
async function preparePhoto(d: Draft): Promise<Draft> {
  try {
    // 复用经过格式和像素检查的压缩路径。120 KiB 输出也满足相册 300 KiB 的上限。
    const jpeg = await compressCover(d.file);
    return {
      ...d,
      prepared: { slot: d.slot, jpeg, uploadId: crypto.randomUUID() },
    };
  } catch (e) {
    if (e instanceof ApiError) return { ...d, failure: e.message };
    return { ...d, failure: readable(e) };
  }
}

export function Album({ activity }: { activity: PublicActivity }) {
  const read = useCallback(
    (signal: AbortSignal) => listPhotos(activity.id, signal),
    [activity.id],
  );
  const q = useQuery(read);
  return (
    <section className="c-panel c-stack">
      <h2>回顾相册</h2>
      <p id="photo-guidance">
        请只选择获授权的照片。活动正常结束后，
        {activity.checkInEnabled
          ? '发起人与已签到者可见'
          : '发起人与正式报名者可见'}
        。
      </p>
      <p className="c-muted">
        最多 6 张 JPG、PNG 或 WebP，单张原图不超过 8 MiB。预览后逐张上传。
      </p>
      {q.error ? (
        <QueryNotice
          failed
          message={'无法读取相册。' + q.error}
          retry={q.reload}
        />
      ) : q.data ? (
        <AlbumWorkspace activity={activity} initial={q.data} />
      ) : (
        <p role="status">正在读取相册…</p>
      )}
    </section>
  );
}
