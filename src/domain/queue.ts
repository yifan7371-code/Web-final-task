import type { EnrollmentRecord, Activity } from '../types';

export const WAITLIST_CUTOFF_MS = 3600000;
export function compareActivities(a: Activity, b: Activity) {
  if (a.startTime !== b.startTime) return a.startTime - b.startTime;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}
export function nextQueueNo(records: EnrollmentRecord[], id: string) {
  return (
    records.reduce(
      (max, r) => (r.activityId === id ? Math.max(max, r.queueNo ?? 0) : max),
      0,
    ) + 1
  );
}

// 只有旧静态数组缺号。先按建立时间和原下标补号，保留原数组和对象顺序。
// 新号取全历史最大值之后，时钟回拨、同毫秒和退出重排都不能插队。
export function numberLegacy(records: EnrollmentRecord[]) {
  const missing = records
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => r.status === 'waitlisted' && r.queueNo === undefined)
    .sort((a, b) => a.r.createdAt - b.r.createdAt || a.index - b.index);
  if (!missing.length) return records;
  const numbered = records.slice();
  for (const { r, index } of missing)
    numbered[index] = { ...r, queueNo: nextQueueNo(numbered, r.activityId) };
  return numbered;
}
export function queueFor(records: EnrollmentRecord[], activityId: string) {
  return numberLegacy(records)
    .filter((r) => r.activityId === activityId && r.status === 'waitlisted')
    .sort((a, b) => (a.queueNo ?? 0) - (b.queueNo ?? 0));
}
