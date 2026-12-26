import { pbkdf2Sync, randomBytes } from 'node:crypto';

// 只为隔离测试构造旧记录，盐按 v1 历史格式以十六进制文本参与计算。
export function legacyFixture(value) {
  const salt = randomBytes(16).toString('hex');
  const result = pbkdf2Sync(value, salt, 600000, 32, 'sha256');
  return ['v1', 'pbkdf2-sha256', 600000, salt, result.toString('hex')].join(
    ':',
  );
}
