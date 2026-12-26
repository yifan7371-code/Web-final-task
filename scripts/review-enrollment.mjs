import { testOrigin } from './account-checks.mjs';
import { reviewEnrollment } from './enrollment-checks.mjs';

const [flag, origin, ...rest] = process.argv.slice(2);
if (flag !== '--allow-test-write' || !testOrigin(origin) || rest.length) {
  console.error('未联网。仅接受明确授权的独立测试站 HTTPS 源。');
  process.exitCode = 2;
} else {
  try {
    await reviewEnrollment(origin);
    console.log('虚构场次报名、候补、跨端核对和退出递补通过。');
  } catch {
    console.error('验收停止。请按最后的步骤核对，勿盲目重复发布。');
    process.exitCode = 1;
  }
}
