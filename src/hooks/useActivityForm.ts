import { useRef, useState, useEffect } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import { isCoverUrl } from '@/domain/validators';
import type { Activity, CreateActivityInput } from '@/types';

export interface CoverChoice {
  mode: 'builtin' | 'link' | 'file';
  url: string;
  reading?: boolean;
  error?: string;
}

export function coverError(cover: CoverChoice) {
  if (cover.error) return cover.error;
  if (cover.reading) return '正在读取图片…';
  if (
    cover.mode === 'link' &&
    (!/^https?:\/\//i.test(cover.url) || !isCoverUrl(cover.url))
  ) {
    return '请填写以 http:// 或 https:// 开头的有效图片链接。';
  }
  if (!cover.url) return '请选择一张本地图片。';
}

function initialCover(url = '/covers/lecture.svg'): CoverChoice {
  if (url.startsWith('/covers/')) return { mode: 'builtin', url };
  if (url.startsWith('data:')) return { mode: 'file', url };
  return { mode: 'link', url };
}

function localTime(time: number) {
  const offset = new Date(time).getTimezoneOffset() * 60_000;
  return new Date(time - offset).toISOString().slice(0, 16);
}

function readTime(text: string, original?: number) {
  // datetime-local 只有分钟精度。仅修改名额时保留原秒数，避免提前跨入清退窗口。
  if (original !== undefined && localTime(original) === text) return original;
  const time = new Date(text).getTime();
  return Number.isFinite(time) && localTime(time) === text ? time : NaN;
}

function draftFrom(now: number, activity?: Activity) {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const start = tomorrow.setHours(14, 0, 0, 0);
  const values = activity ?? {
    title: '',
    location: '',
    description: '',
    category: 'lecture' as const,
    startTime: start,
    endTime: start + 3_600_000,
    capacity: 20,
    waitlistLimit: 2,
    coverAlt: '',
  };
  return {
    title: values.title,
    location: values.location,
    description: values.description,
    category: values.category,
    coverAlt: values.coverAlt,
    startTime: localTime(values.startTime),
    endTime: localTime(values.endTime),
    capacity: String(values.capacity),
    waitlistLimit: String(values.waitlistLimit),
  };
}

type Draft = ReturnType<typeof draftFrom>;
type Issues = Partial<Record<keyof CreateActivityInput, string>>;

function integer(text: string) {
  return /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text))
    ? Number(text)
    : NaN;
}

function toInput(
  draft: Draft,
  cover: CoverChoice,
  original?: Activity,
): CreateActivityInput {
  return {
    title: draft.title.trim(),
    category: draft.category,
    location: draft.location.trim(),
    description: draft.description.trim(),
    startTime: readTime(draft.startTime, original?.startTime),
    endTime: readTime(draft.endTime, original?.endTime),
    capacity: integer(draft.capacity),
    waitlistLimit: integer(draft.waitlistLimit),
    coverUrl: cover.url,
    coverAlt: draft.coverAlt.trim(),
  };
}

function checkFields(
  input: CreateActivityInput,
  cover: CoverChoice,
  now: number,
): Issues {
  const issues: Issues = {};
  if (!input.title) issues.title = '请输入活动标题。';
  if (!input.location) issues.location = '请输入活动地点。';
  if (!input.description) issues.description = '请填写活动描述。';
  if (!(input.startTime > now)) issues.startTime = '开始时间必须晚于当前时间。';
  if (!(input.endTime > input.startTime))
    issues.endTime = '结束时间必须晚于开始时间。';
  if (!input.capacity) issues.capacity = '报名人数上限必须为正整数。';
  if (!(input.waitlistLimit >= 1 && input.waitlistLimit <= 5))
    issues.waitlistLimit = '候补人数上限必须为 1 到 5 的整数。';
  const coverIssue = coverError(cover);
  if (coverIssue) issues.coverUrl = coverIssue;
  return issues;
}

export function useActivityForm(original?: Activity) {
  const { currentUser, getEffectiveNow } = useSession();
  const { createActivity, updateActivity } = useStore();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(() =>
    draftFrom(getEffectiveNow(), original),
  );
  const [cover, setCover] = useState(() => initialCover(original?.coverUrl));
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const active = useRef(false);
  const input = toInput(draft, cover, original);
  const issues = attempted ? checkFields(input, cover, getEffectiveNow()) : {};

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function change(patch: Partial<Draft>) {
    setError('');
    setDraft((previous) => ({ ...previous, ...patch }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || cover.reading) return;
    const form = event.currentTarget;
    setAttempted(true);
    setError('');
    if (Object.keys(checkFields(input, cover, getEffectiveNow())).length) {
      requestAnimationFrame(() =>
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    setSaving(true);
    const result = original
      ? await updateActivity(original.id, input)
      : await createActivity(input);
    if (!active.current) return;
    if (!result.ok) {
      setSaving(false);
      setError(result.error);
      requestAnimationFrame(() =>
        form.querySelector<HTMLElement>('[role="alert"]')?.focus(),
      );
      return;
    }
    void navigate('/organizer', {
      replace: true,
      state: {
        userId: currentUser.id,
        message:
          '《' +
          result.data.title +
          '》' +
          (original ? '已保存修改。' : '已发布，可在活动大厅查看。'),
      },
    });
  }

  return { draft, change, cover, setCover, issues, error, saving, submit };
}
