import { expect, test } from 'vitest';
import {
  displayedNickname,
  isAccount,
  isWrittenAccount,
  nicknameOf,
  validateNickname,
} from '@/types/account';

const account = {
  id: crypto.randomUUID(),
  username: 'qa_class',
  nickname: '同学',
};

test('昵称先提示缺少可见内容，再提示夹杂非法字符，只有纯超长才要求缩短', () => {
  const letters = 'CampusPhotography2026';
  for (const text of ['', '　', '\u1160', '\u2800'.repeat(21)]) {
    expect(validateNickname(text).error).toBe('请输入至少 1 个可见字符。');
  }
  for (const text of [
    '李 王',
    '林\u202e',
    letters + '\u3164',
    '\u2800' + letters,
  ]) {
    expect(validateNickname(text).error).toBe(
      '请去掉昵称中的空白或不可见字符。',
    );
  }
  for (const text of [letters, '👩🏽‍💻'.repeat(21)]) {
    expect(validateNickname(text)).toEqual({
      nickname: '',
      error: '昵称最多 20 个可见字符，请缩短后再试。',
    });
  }
  expect(validateNickname('　' + 'e\u0301'.repeat(20) + ' ')).toEqual({
    nickname: 'e\u0301'.repeat(20),
    error: '',
  });
});

test('昵称的首尾空白会去除，按字素计算 1、20、21 个字符', () => {
  for (const unit of ['李', 'e\u0301', '👩🏽‍💻', '👍🏿', '🇨🇳', '👨‍👩‍👧‍👦']) {
    expect(nicknameOf(' \t' + unit + '\u3000')).toBe(unit);
    expect(nicknameOf(unit.repeat(20))).toBe(unit.repeat(20));
    expect(nicknameOf(unit.repeat(21))).toBe('');
  }
});

test('每个字素都需要可见内容，不能把无形字素夹在正常文字中', () => {
  for (const blank of [
    '\u3164',
    '\uffa0',
    '\u2800',
    '\u115f',
    '\u1160',
    '\u2800\u0301',
    '\u3164\ufe0f',
  ]) {
    expect.soft(nicknameOf(blank)).toBe('');
    expect.soft(nicknameOf(' \u3000' + blank + '\u200d ')).toBe('');
    expect.soft(nicknameOf('小' + blank + '林')).toBe('');
  }
});

test('新旧路径均拒绝原本不合法的控制字符、孤立标记和损坏文本', () => {
  for (const nickname of [
    null,
    7,
    '',
    '  ',
    '\u200d',
    '\u200c',
    '\u200b',
    '\u0301',
    '\ufe0f',
    '李 王',
    '名\u200b字',
    '名\ufeff字',
    '名\u202e',
    '\u2066名',
    '名\u0000字',
    '\ud800',
    '名\udfff',
    '名'.repeat(21),
  ]) {
    expect(nicknameOf(nickname)).toBe('');
    expect(isAccount({ ...account, nickname })).toBe(false);
  }
});

test('兼容原来能保存的昵称，不允许伪造身份或结构异常的响应', () => {
  for (const nickname of [
    '昵称',
    '王\u3164同学',
    '\u3164',
    '\uffa0',
    '\u2800',
    '\u115f',
    '\u1160',
    '\u115f\u1160',
  ]) {
    expect(isAccount({ ...account, nickname })).toBe(true);
  }
  for (const value of [
    null,
    [],
    {},
    { ...account, id: '' },
    { ...account, id: '  ' },
    { ...account, username: ' QA_CLASS ' },
    { ...account, id: 7 },
    { ...account, username: 'a' },
    { ...account, nickname: {} },
    { ...account, nickname: ' 未去空格 ' },
  ]) {
    expect(isAccount(value)).toBe(false);
  }
});

test('历史昵称只能读取，部分可见保留原文，空白不回填占位文字', () => {
  for (const nickname of ['\u2800', '\u115f\u1160', '林\u3164同学']) {
    const old = { ...account, nickname };
    expect(isAccount(old)).toBe(true);
    expect(isWrittenAccount(old)).toBe(false);
    expect(displayedNickname(nickname)).toBe(
      nickname.includes('林') ? nickname : '',
    );
  }
  expect(isWrittenAccount(account)).toBe(true);
});
