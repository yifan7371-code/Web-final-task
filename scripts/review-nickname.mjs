import { testOrigin } from './account-checks.mjs';
import { reviewNickname } from './nickname-checks.mjs';

const [flag, origin, ...extra] = process.argv.slice(2);
// 发出请求前同时核对授权参数和测试域，观测标记不作为授权依据。
if (flag !== '--allow-test-write' || !testOrigin(origin) || extra.length) {
  console.error('未发出请求。需明确授权并指定独立测试站的 HTTPS 源。');
  process.exitCode = 2;
} else {
  try {
    await reviewNickname(origin);
    console.log(
      '虚构账号的非法昵称拒绝、正常注册登录、双端改名回读和注销通过。',
    );
  } catch {
    console.error('检查中止，请核对最后一个请求的状态与平台指标。');
    process.exitCode = 1;
  }
}
