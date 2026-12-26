import { coverPath } from '../../src/types/activityCover';
import {
  isPublicActivity,
  type PublicActivity,
} from '../../src/types/publicActivity';
import { countActivityEnrollments } from '../../src/domain/enrollment';
import { participation } from './enrollmentRules';
import type { EventRow, State } from './enrollmentStore';

// 明确列出可返回的字段，不展开内部记录。登录本人也不在公开查询中取得操作编号。
export function toPublic(
  state: State,
  event: EventRow,
  actor: string | null,
): PublicActivity {
  const {
    id,
    title,
    description,
    category,
    status,
    startTime,
    endTime,
    location,
    capacity,
    waitlistLimit,
    rev,
    coverVersion,
    checkInEnabled,
  } = event;
  const enrolled = countActivityEnrollments(state, id, 'enrolled');
  const data = {
    id,
    title,
    description,
    category,
    status,
    startTime,
    endTime,
    location,
    capacity,
    waitlistLimit,
    rev,
    coverVersion,
    coverUrl: coverVersion ? coverPath(id, coverVersion) : null,
    coverAlt: '《' + title + '》活动封面',
    remaining: capacity - enrolled,
    enrolled,
    waitlisted: countActivityEnrollments(state, id, 'waitlisted'),
    checkInEnabled: checkInEnabled === 1,
    eligibility: actor ? 'AUTHENTICATED' : 'LOGIN_REQUIRED',
    participation: participation(state, event, actor),
  };
  if (![0, 1].includes(checkInEnabled) || !isPublicActivity(data))
    throw new Error();
  return data;
}
