import { review, testOrigin } from './account-checks.mjs';

const [flag, origin, ...rest] = process.argv.slice(2);
if (flag !== '--allow-test-write' || !testOrigin(origin) || rest.length) {
  console.error('未发出请求。需明确授权并指定独立测试站的 HTTPS 源。');
  process.exitCode = 2;
} else {
  try {
    await review(origin);
    console.log(
      '测试站虚构账号的注册、双端登录、改密和注销通过。CPU 用量另查平台。',
    );
  } catch {
    console.error('检查中止，请核对最后一个请求的状态与平台指标。');
    process.exitCode = 1;
  }
}
