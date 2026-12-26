import { afterEach, expect, test, vi } from 'vitest';
import { createActivity } from '../../src/services/activityCreationApi';
import { normalizeCreation } from '../../src/types/activityCreation';
import { draft } from '../../scripts/creation-checks.mjs';
import {
  invisibleCases,
  textFields,
  visibleInput,
  visibleSaved,
} from '../creation/visible-text.mjs';

afterEach(() => vi.unstubAllGlobals());

test.each(textFields)(
  '创建前直接拒绝 %s 的纯空白填充符，不发送请求',
  async (field) => {
    // 即便旧代码误放行，也只触发本地替身，逐项统计后统一断言。
    const fetcher = vi.fn().mockRejectedValue(new TypeError());
    vi.stubGlobal('fetch', fetcher);
    const failures = [];
    for (const { label, value } of invisibleCases) {
      const input = { ...draft(), [field]: value };
      const rejected = await createActivity(input).then(
        () => false,
        (e) => e.status === 400 && e.code === 'INVALID_INPUT',
      );
      if (!rejected || normalizeCreation(input) !== null) failures.push(label);
    }
    expect({ failures, requests: fetcher.mock.calls.length }).toEqual({
      failures: [],
      requests: 0,
    });
  },
);

test.each(textFields)(
  '保持 %s 中的可见标点、组合字符及表情，拒绝危险控制字符',
  (field) => {
    const base = draft();
    for (const value of [
      '。',
      '中文',
      'e\u0301',
      '👩‍💻',
      '甲\u3164乙',
      '甲\u2800乙',
      '甲\u200b乙',
      '🇨🇳',
    ]) {
      expect(normalizeCreation({ ...base, [field]: value })?.[field]).toBe(
        value.normalize('NFC'),
      );
    }
    for (const value of [
      '\u0301\u200b \ufe0f',
      '\u1160',
      '中\u202e文',
      '中\u2066文',
      '中\ud800文',
      '中\udfff文',
      '中\u0000文',
    ]) {
      expect(normalizeCreation({ ...base, [field]: value }) === null).toBe(
        true,
      );
    }
  },
);

test('合法文本只规范化首尾、NFC 和换行，不删掉内部连接符', () => {
  expect(normalizeCreation({ ...draft(), ...visibleInput })).toMatchObject(
    visibleSaved,
  );
});
