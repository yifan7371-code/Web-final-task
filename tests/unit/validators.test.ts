import { describe, expect, test } from 'vitest';
import {
  isActivity,
  isActivityId,
  isCoverUrl,
  isEnrollmentRecord,
  isNotificationItem,
  isStoreSnapshot,
  validateActivityForm,
} from '@/domain/validators';
import {
  activity,
  activityInput,
  enrollment,
  first,
  NOW,
  store,
} from './fixtures';

const PNG_HEADER = '\x89PNG\r\n\x1a\n';
const COVER_LIMIT = 200 * 1024;

function pngDataUrl(bytes: number): string {
  return `data:image/png;base64,${btoa(PNG_HEADER + '\0'.repeat(bytes - PNG_HEADER.length))}`;
}

describe('活动表单校验', () => {
  test.each([
    [{ title: '   ' }, /标题/],
    [{ description: '\n\t' }, /描述/],
    [{ location: '　' }, /地点/],
    [{ startTime: NOW }, /开始时间/],
    [{ endTime: NOW }, /结束时间/],
    [{ endTime: Number.NaN }, /活动时间/],
    [{ endTime: Number.POSITIVE_INFINITY }, /活动时间/],
    [{ capacity: 0 }, /正整数/],
    [{ capacity: 1.5 }, /正整数/],
    [{ waitlistLimit: 0 }, /1 到 5/],
    [{ waitlistLimit: 6 }, /1 到 5/],
    [{ waitlistLimit: 2.5 }, /1 到 5/],
    [{ coverUrl: 'data:image/gif;base64,R0lGODlh' }, /封面/],
  ])('无效字段被拒绝 %#', (patch, error) => {
    expect(validateActivityForm(activityInput(patch), NOW)).toEqual({
      ok: false,
      error: expect.stringMatching(error),
    });
  });

  test('结束时间必须严格晚于开始时间，候补上限允许 1 和 5', () => {
    const input = activityInput();
    expect(
      validateActivityForm({ ...input, endTime: input.startTime }, NOW),
    ).toMatchObject({ ok: false });
    expect(
      validateActivityForm({ ...input, waitlistLimit: 1 }, NOW),
    ).toMatchObject({ ok: true });
    expect(
      validateActivityForm({ ...input, waitlistLimit: 5 }, NOW),
    ).toMatchObject({ ok: true });
  });

  test('保留文本原始内容，空白封面替代文本回退到活动标题', () => {
    const input = activityInput({
      title: '  <script>演示</script>  ',
      description: '<script>示例内容</script>',
      coverAlt: '  ',
    });
    expect(validateActivityForm(input, NOW)).toEqual({
      ok: true,
      data: { ...input, coverAlt: input.title },
    });
  });
});

describe('封面和活动编号', () => {
  test.each([
    '/covers/default.svg',
    'https://example.com/cover.png',
    'http://example.com/cover.webp',
    `data:image/jpeg;base64,${btoa('\xff\xd8\xff\xe0')}`,
    `data:image/webp;base64,${btoa('RIFF\x04\x00\x00\x00WEBP')}`,
  ])('接受 %s', (url) => {
    expect(isCoverUrl(url)).toBe(true);
  });

  test.each([
    '/covers/../default.svg',
    '/covers/default.svg\n',
    'https://',
    'ftp://example.com/image.png',
    'data:image/png;base64,%%%%',
    `data:image/png;base64,${btoa('GIF89a')}`,
    'data:image/svg+xml;base64,PHN2Zz4=',
  ])('拒绝 %s', (url) => {
    expect(isCoverUrl(url)).toBe(false);
  });

  test('按解码后的字节数限制 DataURL', () => {
    expect(isCoverUrl(pngDataUrl(COVER_LIMIT))).toBe(true);
    expect(
      validateActivityForm(
        activityInput({ coverUrl: pngDataUrl(COVER_LIMIT + 1) }),
        NOW,
      ),
    ).toMatchObject({ ok: false, error: expect.stringContaining('200KB') });
  });

  test('活动编号只接受以字母或数字开头的字母数字、短横线和下划线组合', () => {
    expect(isActivityId('event-001_A')).toBe(true);
    for (const id of [
      '',
      ' ',
      '../lecture',
      'lecture/1',
      'lecture\n',
      '-lecture',
    ]) {
      expect(isActivityId(id)).toBe(false);
    }
  });
});

describe('快照类型守卫', () => {
  test('校验各实体、状态字面量和快照中的每一项', () => {
    const lecture = activity('lecture');
    const record = enrollment(lecture, first);
    const notification = {
      id: 'notification-1',
      userId: first.id,
      activityId: lecture.id,
      type: 'waitlist_promoted',
      message: '已替补。',
      read: false,
      createdAt: NOW,
    };
    const snapshot = {
      ...store([lecture], [record]),
      notifications: [notification],
    };
    expect(isActivity(lecture)).toBe(true);
    expect(isEnrollmentRecord(record)).toBe(true);
    expect(isNotificationItem(notification)).toBe(true);
    expect(isStoreSnapshot(snapshot)).toBe(true);
    expect(isActivity({ ...lecture, status: 'cancelled' })).toBe(false);
    expect(isEnrollmentRecord({ ...record, status: 'pending' })).toBe(false);
    expect(isNotificationItem({ ...notification, read: 'false' })).toBe(false);
    expect(
      isStoreSnapshot({ ...snapshot, activities: [lecture, { id: 'broken' }] }),
    ).toBe(false);
    expect(isStoreSnapshot({ ...snapshot, notifications: null })).toBe(false);
    expect(isStoreSnapshot(null)).toBe(false);
  });
});
