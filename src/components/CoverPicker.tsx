import { useEffect, useRef, useState } from 'react';
import { MAX_COVER_BYTES, isCoverUrl } from '@/domain/validators';
import type { CoverChoice } from '@/hooks/useActivityForm';
import { coverError } from '@/hooks/useActivityForm';
import { CATEGORY_LABELS } from './activityPresentation';
import { ActivityCover } from './ActivityCover';

const sources = {
  builtin: '内置封面',
  link: '图片链接',
  file: '本地上传',
} as const;
const covers = { ...CATEGORY_LABELS, default: '校园风光' };
const defaultImage = '/covers/default.svg';

interface CoverProps {
  cover: CoverChoice;
  onChange: (choice: CoverChoice) => void;
  title: string;
  alt: string;
  onAltChange: (text: string) => void;
  issue?: string;
}

async function canDisplay(data: string) {
  if (!isCoverUrl(data)) return false;
  const image = new Image();
  image.src = data;
  try {
    await image.decode();
    return true;
  } catch {
    return false;
  }
}

function LocalFile({
  cover,
  onChange,
  issue,
}: Pick<CoverProps, 'cover' | 'onChange' | 'issue'>) {
  const latest = useRef<FileReader | null>(null);
  function stopReading() {
    latest.current?.abort();
    latest.current = null;
  }

  useEffect(() => stopReading, []);

  function choose(file: File) {
    stopReading();
    function fail(error: string) {
      onChange({ mode: 'file', url: '', error });
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
      return fail('仅支持 JPG、PNG 或 WebP 图片。');
    if (file.size > MAX_COVER_BYTES)
      return fail('图片超过 200 KB，请选择更小的图片。');
    const reader = new FileReader();
    latest.current = reader;
    onChange({ mode: 'file', url: '', reading: true });
    reader.onerror = () => {
      if (reader === latest.current) fail('图片读取失败，请重新选择。');
    };
    reader.onload = async () => {
      const data = String(reader.result);
      const valid = await canDisplay(data);
      // 用户可能已换图或切换来源，旧读取结果不能覆盖新的选择。
      if (latest.current !== reader) return;
      if (valid) onChange({ mode: 'file', url: data });
      else fail('图片内容损坏或格式不符，请重新选择。');
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="field">
      <label htmlFor="cover-file">本地图片</label>
      <input
        type="file"
        id="cover-file"
        accept="image/jpeg,image/png,image/webp"
        aria-describedby={issue ? 'file-help cover-error' : 'file-help'}
        aria-invalid={!!issue}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) choose(file);
        }}
      />
      <p className="field-help" id="file-help">
        JPG、PNG 或 WebP，单张不超过 200 KB。图片保存在当前浏览器。
      </p>
      {cover.reading && <p role="status">正在读取图片…</p>}
      {cover.url && (
        <p role="status" className="file-ready">
          已选用本地封面，可重新选择。
        </p>
      )}
    </div>
  );
}

function BuiltinCovers({
  cover,
  onChange,
}: Pick<CoverProps, 'cover' | 'onChange'>) {
  return (
    <div className="cover-grid" role="group" aria-label="选择内置封面">
      {Object.entries(covers).map(([key, label]) => {
        const url = '/covers/' + key + '.svg';
        return (
          <button
            type="button"
            key={key}
            aria-pressed={cover.url === url}
            aria-label={label}
            onClick={() => onChange({ mode: 'builtin', url })}
          >
            <img
              alt={label + '主题插画'}
              src={import.meta.env.BASE_URL + url.slice(1)}
              width="160"
              height="90"
            />
            <span>
              {cover.url === url && <span aria-hidden="true">✓ </span>}
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function CoverPreview({
  cover,
  alt,
  title,
}: Pick<CoverProps, 'cover' | 'alt' | 'title'>) {
  const [failed, setFailed] = useState(false);
  const previewUrl = coverError(cover) ? defaultImage : cover.url;
  return (
    <>
      <ActivityCover
        activity={{
          coverUrl: previewUrl,
          coverAlt: alt,
          title: title.trim() || '活动封面预览',
        }}
        onFallback={() => setFailed(true)}
      />
      {failed && (
        <p className="field-help" role="status">
          图片未能加载，已显示默认封面。
        </p>
      )}
    </>
  );
}

export function CoverPicker({
  cover,
  onChange,
  title,
  alt,
  onAltChange,
  issue,
}: CoverProps) {
  const error = cover.reading ? undefined : cover.error || issue;
  return (
    <section
      className="content-section cover-panel"
      aria-labelledby="cover-heading"
    >
      <h2 id="cover-heading">活动封面</h2>
      <div className="cover-sources" role="group" aria-label="封面来源">
        {(['builtin', 'link', 'file'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={cover.mode === mode}
            onClick={() => {
              if (mode !== cover.mode)
                onChange({ mode, url: mode === 'builtin' ? defaultImage : '' });
            }}
          >
            {sources[mode]}
          </button>
        ))}
      </div>
      <CoverPreview key={cover.url} title={title} alt={alt} cover={cover} />
      {cover.mode === 'builtin' && (
        <BuiltinCovers cover={cover} onChange={onChange} />
      )}
      {cover.mode === 'link' && (
        <div className="field">
          <label htmlFor="cover-link">封面图片链接</label>
          <input
            type="url"
            id="cover-link"
            required
            placeholder="https://…"
            value={cover.url}
            aria-invalid={!!error}
            aria-describedby={error ? 'cover-error' : undefined}
            onChange={(event) =>
              onChange({ mode: 'link', url: event.currentTarget.value.trim() })
            }
          />
        </div>
      )}
      {cover.mode === 'file' && (
        <LocalFile cover={cover} issue={error} onChange={onChange} />
      )}
      {error && (
        <p className="field-error" role="alert" id="cover-error">
          {error}
        </p>
      )}
      <div className="field">
        <label htmlFor="cover-alt">封面替代文本（选填）</label>
        <input
          id="cover-alt"
          placeholder="留空时使用活动标题"
          value={alt}
          onChange={(event) => onAltChange(event.currentTarget.value)}
        />
      </div>
    </section>
  );
}
