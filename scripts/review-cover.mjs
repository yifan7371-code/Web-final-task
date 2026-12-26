import { testOrigin } from './account-checks.mjs';
import { localPhotos } from './cover-photos.mjs';
import { reviewCovers } from './cover-checks.mjs';

const [flag, origin, sport, sky, ...rest] = process.argv.slice(2);
if (
  flag !== '--allow-test-write' ||
  !testOrigin(origin) ||
  !sport ||
  !sky ||
  rest.length
) {
  console.error(
    '未发出请求。需要明确授权、精确的测试站 HTTPS 源、球场和星空两张本地照片。',
  );
  process.exitCode = 2;
} else {
  let ready = false;
  try {
    const photos = await localPhotos([sport, sky]);
    ready = true;
    await reviewCovers(origin, photos);
    console.log(
      '两场虚构活动封面复验通过，测试库将保留两个账号、两场活动和各一张当前封面。',
    );
  } catch {
    console.error(
      ready
        ? '检查中止，请核对最后的请求状态。'
        : '本机照片检查或转换失败，未发出请求。',
    );
    process.exitCode = ready ? 1 : 2;
  }
}
