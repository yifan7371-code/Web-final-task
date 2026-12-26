import { testOrigin } from './account-checks.mjs';
import { reviewCreation } from './creation-checks.mjs';

const [flag, origin, ...extra] = process.argv.slice(2);
// 授权参数和测试站白名单缺一不可；观测标记不是授权凭据。
if (flag !== '--allow-test-write' || !testOrigin(origin) || extra.length) {
  console.error('未发出请求。仅接受明确授权的独立测试站 HTTPS 源。');
  process.exitCode = 2;
} else {
  try {
    await reviewCreation(origin);
    console.log('两类虚构活动发布、回执核对、跨账号隔离和公开详情通过。');
  } catch {
    console.error('检查中止。请根据最后的阶段和状态核对，勿直接重复发布。');
    process.exitCode = 1;
  }
}
