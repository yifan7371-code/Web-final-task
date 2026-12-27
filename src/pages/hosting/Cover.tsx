import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { useJob, uncertain } from '@/components/campus/helpers';
import { ActivityCover } from '@/components/ActivityCover';
import { categoryPhoto } from '@/components/campus/photos';
import {
  compressCover,
  getCoverReceipt,
  uploadCover,
  type CoverUpload,
} from '@/services/activityCoverApi';
import { ApiError, getActivity } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';
import type { CoverReceipt } from '@/types/activityCover';

export function Preview({ file, alt }: { file: Blob; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return url ? <img className="file-preview" src={url} alt={alt} /> : null;
}

export type Selection = { file: File; jpeg?: Blob; error?: string };
export function CoverPicker({
  source,
  category,
  selection,
  onChange,
}: {
  source?: PublicActivity;
  category: PublicActivity['category'];
  selection?: Selection;
  onChange: (selection?: Selection) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  async function choose(file: File) {
    const n = ++version.current;
    onChange({ file });
    try {
      const jpeg = await compressCover(file);
      if (n === version.current) onChange({ file, jpeg });
    } catch (error) {
      if (n === version.current)
        onChange({
          file,
          error: error instanceof Error ? error.message : '无法读取这张图片。',
        });
    }
  }
  function clear() {
    version.current++;
    if (input.current) input.current.value = '';
    onChange(undefined);
  }
  return (
    <section className="cover-block c-panel c-stack">
      <h2>活动封面</h2>
      {selection?.jpeg ? (
        <Preview file={selection.jpeg} alt="待上传封面预览" />
      ) : (
        <ActivityCover
          activity={{
            title: '活动封面',
            coverAlt: source?.coverAlt ?? '分类默认封面',
            coverUrl: source?.coverUrl ?? categoryPhoto[category],
          }}
        />
      )}
      <label className="file-button c-btn">
        <ImagePlus size={18} />
        {selection ? '重新选图' : '选择封面'}
        <input
          ref={input}
          type="file"
          name="cover"
          accept="image/jpeg,image/png,image/webp"
          aria-describedby="cover-help"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void choose(file);
            e.target.value = '';
          }}
        />
      </label>
      <p id="cover-help" className="c-muted">
        选填。JPG、PNG 或 WebP，单张不超过 8 MiB。公开展示前会压缩为 120 KiB
        以内的 JPEG。
      </p>
      {selection && (
        <SelectedFile selection={selection} editing={!!source} clear={clear} />
      )}
    </section>
  );
}

function SelectedFile({
  selection,
  editing,
  clear,
}: {
  selection: Selection;
  editing: boolean;
  clear: () => void;
}) {
  return (
    <div className="c-stack">
      <p className="c-muted">{selection.file.name}</p>
      {selection.error ? (
        <p role="alert">{selection.error}</p>
      ) : (
        <p role="status">
          {selection.jpeg
            ? '已压缩至 ' + Math.ceil(selection.jpeg.size / 1024) + ' KiB'
            : '正在检查和压缩图片…'}
        </p>
      )}
      <button type="button" className="c-text" onClick={clear}>
        {editing ? '保留原封面' : '使用默认封面'}
      </button>
    </div>
  );
}

type CoverResult =
  | { state: 'saved' | 'changed'; latest: PublicActivity }
  | { state: 'pending' | 'retry' };
async function verifyUpload(
  job: CoverUpload,
  signal: AbortSignal,
): Promise<CoverReceipt | null> {
  try {
    return await getCoverReceipt(job, signal);
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof ApiError && e.code === 'REQUEST_NOT_FOUND') return null;
    throw e;
  }
}

export async function transfer(
  job: CoverUpload,
  signal: AbortSignal,
  check = false,
): Promise<CoverResult> {
  try {
    const receipt = check
      ? await verifyUpload(job, signal)
      : await uploadCover(job, signal);
    if (!receipt) return { state: 'retry' };
    const latest = await getActivity(job.activityId, signal);
    if (latest.coverVersion < receipt.coverVersion) return { state: 'pending' };
    return {
      state: latest.coverVersion === receipt.coverVersion ? 'saved' : 'changed',
      latest,
    };
  } catch (error) {
    signal.throwIfAborted();
    if (uncertain(error)) return { state: 'pending' };
    if (error instanceof ApiError && error.code === 'COVER_VERSION_CONFLICT') {
      return {
        state: 'changed',
        latest: await getActivity(job.activityId, signal),
      };
    }
    throw error;
  }
}

// 发布回执先落定，上传的重试按钮始终只发送照片，不会再次提交表单。
export function CoverTransfer({
  initial,
  refresh,
}: {
  initial: CoverUpload;
  refresh: () => void;
}) {
  const [job, setJob] = useState(initial);
  const [result, setResult] = useState<CoverResult>();
  const { busy, run, error } = useJob();
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        void run(async (signal) => {
          const r = await transfer(job, signal);
          if (!signal.aborted) {
            setResult(r);
            if (r.state === 'saved' || r.state === 'changed') refresh();
          }
        }),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [job, run, refresh]);
  function send(check: boolean) {
    void run(async (signal) => {
      const r = await transfer(job, signal, check);
      if (!signal.aborted) {
        setResult(r);
        if (r.state === 'saved') refresh();
      }
    });
  }
  if (result?.state === 'saved')
    return (
      <p className="badge" role="status">
        封面已上传并核对
      </p>
    );
  return (
    <div className="c-stack cover-task">
      <Preview file={job.jpeg} alt="本次选择的封面" />
      {busy && <p role="status">正在处理封面…</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && <RetryCover result={result} error={error} send={send} />}
      {result?.state === 'changed' && (
        <CoverConflict
          latest={result.latest}
          busy={busy}
          replace={() => {
            setResult(undefined);
            setJob({
              ...job,
              uploadId: crypto.randomUUID(),
              expectedVersion: result.latest.coverVersion,
            });
          }}
        />
      )}
    </div>
  );
}

function CoverConflict({
  latest,
  busy,
  replace,
}: {
  latest: PublicActivity;
  busy: boolean;
  replace: () => void;
}) {
  return (
    <>
      <p>封面已有新版本。下方是当前封面，请核对后决定是否替换。</p>
      <ActivityCover
        activity={{
          ...latest,
          coverUrl: latest.coverUrl ?? '/covers/default.svg',
        }}
      />
      <button className="c-btn" disabled={busy} onClick={replace}>
        确认用我的图片替换
      </button>
    </>
  );
}

function RetryCover({
  result,
  error,
  send,
}: {
  result?: CoverResult;
  error: string;
  send: (check: boolean) => void;
}) {
  return (
    <>
      {result?.state === 'pending' && (
        <>
          <p role="status">
            封面上传结果待确认。请恢复网络后核对，不用重新发布。
          </p>
          <button className="c-btn" onClick={() => send(true)}>
            核对封面
          </button>
        </>
      )}
      {(result?.state === 'retry' || (!result && error)) && (
        <>
          <p>尚未确认新封面，活动已保存。</p>
          <button className="c-btn" onClick={() => send(false)}>
            重试上传封面
          </button>
        </>
      )}
    </>
  );
}
