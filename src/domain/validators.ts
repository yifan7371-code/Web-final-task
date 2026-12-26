import type {
  Activity,
  ActivityCategory,
  ApiResult,
  CreateActivityInput,
  EnrollmentRecord,
  EnrollmentStatus,
  NotificationItem,
  NotificationType,
  StoreSnapshot,
} from '@/types';

export const MAX_COVER_BYTES = 200 * 1024;
export const MAX_WAITLIST = 5;
const MAX_BASE64_LENGTH = Math.ceil(MAX_COVER_BYTES / 3) * 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isActivityId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-z0-9]/i.test(value) &&
    !/[^a-z0-9_-]/i.test(value)
  );
}

export function isTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    Math.abs(value) <= 8.64e15
  );
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isActivityCategory(value: unknown): value is ActivityCategory {
  return (
    value === 'lecture' ||
    value === 'club' ||
    value === 'sports' ||
    value === 'volunteer' ||
    value === 'tech'
  );
}

function hasImageSignature(mime: string, header: string): boolean {
  switch (mime) {
    case 'jpeg':
      return header.startsWith('\xff\xd8\xff');
    case 'png':
      return header.startsWith('\x89PNG\r\n\x1a\n');
    case 'webp':
      return header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP';
    default:
      return false;
  }
}

function isBase64ImagePayload(payload: string): boolean {
  if (payload.length > MAX_BASE64_LENGTH || payload.length % 4 !== 0) {
    return false;
  }
  if (!/^[a-z0-9+/]+={0,2}$/i.test(payload) || /\s/.test(payload)) {
    return false;
  }
  const padding = payload.endsWith('==') ? 2 : Number(payload.endsWith('='));
  return (payload.length / 4) * 3 - padding <= MAX_COVER_BYTES;
}

function isImageDataUrl(value: string): boolean {
  const prefix = /^data:image\/(jpeg|png|webp);base64,/i.exec(value);
  if (!prefix) return false;

  const payload = value.slice(prefix[0].length);
  return (
    isBase64ImagePayload(payload) &&
    hasImageSignature(prefix[1].toLowerCase(), atob(payload.slice(0, 16)))
  );
}

export function isCoverUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (
    /^\/covers\/[a-z0-9][a-z0-9_-]*\.(?:svg|jpe?g|png|webp)$/i.test(value) &&
    !/\s/.test(value)
  ) {
    return true;
  }
  if (!/^https?:\/\//i.test(value)) return isImageDataUrl(value);

  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

type ActivityContent = Pick<
  CreateActivityInput,
  'title' | 'category' | 'description' | 'coverUrl' | 'coverAlt' | 'location'
>;

function validateActivityContent(
  value: Record<string, unknown>,
): ApiResult<ActivityContent> {
  const { title, category, description, coverUrl, coverAlt, location } = value;

  if (!isNonBlank(title)) return { ok: false, error: '活动标题不能为空。' };
  if (!isNonBlank(description))
    return { ok: false, error: '活动描述不能为空。' };
  if (!isNonBlank(location)) return { ok: false, error: '活动地点不能为空。' };
  if (!isActivityCategory(category))
    return { ok: false, error: '活动分类无效。' };
  if (!isCoverUrl(coverUrl)) {
    return {
      ok: false,
      error:
        '封面需为内置图片、HTTP(S) 图片链接或不超过 200KB 的 JPG、PNG、WebP 图片。',
    };
  }
  if (typeof coverAlt !== 'string')
    return { ok: false, error: '封面替代文本格式无效。' };

  return {
    ok: true,
    data: {
      title,
      category,
      description,
      coverUrl,
      coverAlt: coverAlt.trim() ? coverAlt : title,
      location,
    },
  };
}

type ActivityLimits = Pick<
  CreateActivityInput,
  'startTime' | 'endTime' | 'capacity' | 'waitlistLimit'
>;

export function validateActivityLimits(
  value: Record<string, unknown>,
  now?: number,
): ApiResult<ActivityLimits> {
  const { startTime, endTime, capacity, waitlistLimit } = value;

  if (
    !isTimestamp(startTime) ||
    !isTimestamp(endTime) ||
    endTime <= startTime
  ) {
    return { ok: false, error: '活动时间无效，结束时间必须晚于开始时间。' };
  }
  if (now !== undefined && startTime <= now) {
    return { ok: false, error: '活动开始时间必须晚于当前时间。' };
  }
  if (!isPositiveInteger(capacity))
    return { ok: false, error: '报名人数上限必须为正整数。' };
  if (!isPositiveInteger(waitlistLimit) || waitlistLimit > MAX_WAITLIST) {
    return { ok: false, error: '候补人数上限必须为 1 到 5 的整数。' };
  }
  return { ok: true, data: { startTime, endTime, capacity, waitlistLimit } };
}

/** 提交表单时传入 now，读取历史快照时只校验字段。 */
export function validateActivityForm(
  value: unknown,
  now?: number,
): ApiResult<CreateActivityInput> {
  if (!isRecord(value)) return { ok: false, error: '活动表单格式无效。' };
  const content = validateActivityContent(value);
  if (!content.ok) return content;
  const limits = validateActivityLimits(value, now);
  if (!limits.ok) return limits;

  return { ok: true, data: { ...content.data, ...limits.data } };
}

function hasValidActivityStatus(value: Record<string, unknown>): boolean {
  if (value.status === 'cancelled') return isNonBlank(value.cancelReason);
  return (
    value.status === 'open' &&
    (value.cancelReason === undefined || typeof value.cancelReason === 'string')
  );
}

export function isActivity(value: unknown): value is Activity {
  return (
    isRecord(value) &&
    isActivityId(value.id) &&
    isNonBlank(value.organizerId) &&
    isNonBlank(value.organizerName) &&
    isTimestamp(value.createdAt) &&
    isNonBlank(value.coverAlt) &&
    hasValidActivityStatus(value) &&
    validateActivityForm(value).ok
  );
}

function isEnrollmentStatus(value: unknown): value is EnrollmentStatus {
  return (
    value === 'enrolled' ||
    value === 'waitlisted' ||
    value === 'withdrawn' ||
    value === 'waitlist_expired' ||
    value === 'cancelled_by_activity'
  );
}

export function isEnrollmentRecord(value: unknown): value is EnrollmentRecord {
  return (
    isRecord(value) &&
    validQueueNo(value.queueNo) &&
    isNonBlank(value.id) &&
    isActivityId(value.activityId) &&
    isNonBlank(value.userId) &&
    isNonBlank(value.userName) &&
    isEnrollmentStatus(value.status) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt)
  );
}

function validQueueNo(n: unknown) {
  return (
    n === undefined ||
    (typeof n === 'number' && Number.isSafeInteger(n) && n > 0)
  );
}

function isNotificationType(value: unknown): value is NotificationType {
  return (
    value === 'waitlist_promoted' ||
    value === 'waitlist_expired_1h' ||
    value === 'waitlist_skipped_conflict' ||
    value === 'activity_cancelled'
  );
}

export function isNotificationItem(value: unknown): value is NotificationItem {
  return (
    isRecord(value) &&
    isNonBlank(value.id) &&
    isNonBlank(value.userId) &&
    isActivityId(value.activityId) &&
    isNotificationType(value.type) &&
    isNonBlank(value.message) &&
    typeof value.read === 'boolean' &&
    isTimestamp(value.createdAt)
  );
}

function isListOf<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

export function isStoreSnapshot(value: unknown): value is StoreSnapshot {
  return (
    isRecord(value) &&
    isListOf(value.activities, isActivity) &&
    isListOf(value.enrollments, isEnrollmentRecord) &&
    isListOf(value.notifications, isNotificationItem)
  );
}
