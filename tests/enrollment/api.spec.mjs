import { test } from '../nickname/fixtures.mjs';
import { writeFileSync } from 'node:fs';
import { local, check } from '../../scripts/account-checks.mjs';
import { reviewEnrollment } from '../../scripts/enrollment-checks.mjs';

test('两种签到设置都争最后一席、主动争候补和退出递补，权限隔离', async ({
  db,
}) => {
  const count = (table) =>
    db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
  const initial = [
    count('enrollment_results'),
    count('enrollment_notifications'),
  ];
  const examples = [];
  await reviewEnrollment(local, (sample) => {
    // 只保存虚构活动的结果形状，禁止持久化可用编号、账号身份或请求原文。
    const output = { conflict: sample.conflict };
    for (const key of ['enrolled', 'queued', 'withdrawn']) {
      const { operation, status, position, rev } = sample[key];
      check(
        Object.keys(sample[key]).sort().join() ===
          'activityId,enrollmentId,operation,position,requestId,rev,status',
      );
      output[key] = {
        ok: true,
        data: {
          activityId: 'demo',
          requestId: key + '-request',
          enrollmentId: key === 'queued' ? 'second' : 'first',
          operation,
          rev,
          status,
          position,
        },
      };
    }
    for (const key of ['before', 'after', 'visitor']) {
      const { choice, status, position, cutoff, waitlistOpen } = sample[key];
      output[key] = { choice, status, position, cutoff, waitlistOpen };
    }
    examples.push(output);
  });
  writeFileSync(
    '.local/evidence/a3-4-r1/samples.json',
    JSON.stringify(examples, null, 2),
  );
  check(
    count('enrollment_results') - initial[0] === 6 &&
      count('enrollment_notifications') - initial[1] === 2,
  );
});
