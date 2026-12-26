import { chromium, test } from '@playwright/test';
import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import { draft } from '../../scripts/creation-checks.mjs';
import {
  coverClient,
  photoFiles,
  localPhotos,
} from '../../scripts/cover-photos.mjs';
import { reviewCovers } from '../../scripts/cover-checks.mjs';

const files = [process.env.COVER_SPORT, process.env.COVER_SKY];
const client = coverClient();
test('受控脚本在离线 Edge 转换两张指定照片后，仅向临时本地 D1 验收', async () => {
  try {
    await reviewCovers(local, await localPhotos(files));
  } catch (error) {
    // 使用允许列出的状态，不转发原始文件路径、响应或表单内容。
    const status = /HTTP (\d{3})$/.exec(error.message)?.[1] ?? '本机校验';
    throw new Error('受控本地核验失败 ' + status);
  }
});

async function publish(context, scan, photos) {
  const page = await context.newPage();
  await page.goto(local + '/');
  await page.addScriptTag({ content: await client });
  const form = draft(scan);
  const id = await page.evaluate(
    async ({ user, form }) => {
      const post = async (path, body) =>
        fetch('/api/' + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      if ((await post('users', user)).status !== 201) return null;
      const response = await post('activities', form);
      if (response.status !== 201) return null;
      const data = (await response.json()).data;
      return data.checkInEnabled === (form.checkInEnabled ?? false)
        ? data.activityId
        : null;
    },
    { user: sample(), form },
  );
  check(Boolean(id));
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.hidden = true;
    document.body.append(input);
  });
  await page.locator('input[type=file]').setInputFiles(photos);
  return { page, id, title: form.title };
}

async function change({ page, id }, index, version, drop = false) {
  let saved = 0;
  if (drop) {
    // 真正放行到 D1，拿到成功后中断浏览器回包，核对和重试都保留原 job。
    await page.route(
      '**/cover',
      async (route) => {
        const response = await route.fetch({ maxRedirects: 0 });
        saved = response.status();
        await route.abort('failed');
      },
      { times: 1 },
    );
  }
  const result = await page.evaluate(
    async ({ id, index, version, drop }) => {
      const { prepareCover, uploadCover, getCoverReceipt } = window.coverClient;
      const file = document.querySelector('input[type=file]').files[index];
      const job = await prepareCover(id, version, file);
      const original = file.size;
      if (drop) {
        const error = await uploadCover(job).then(
          () => null,
          (e) => e.code,
        );
        if (error !== 'NETWORK_ERROR') return null;
        const receipt = await getCoverReceipt(job);
        if (
          receipt.uploadId !== job.uploadId ||
          receipt.coverVersion !== version + 1
        )
          return null;
      }
      const receipt = await uploadCover(job);
      const url = '/api/activities/' + id + '/cover?v=' + (version + 1);
      if (
        file.size !== original ||
        receipt.coverUrl !== url ||
        receipt.uploadId !== job.uploadId
      )
        return null;
      const view = await createImageBitmap(job.jpeg);
      const hash = await crypto.subtle.digest(
        'SHA-256',
        await job.jpeg.arrayBuffer(),
      );
      const result = {
        width: view.width,
        height: view.height,
        bytes: job.jpeg.size,
        hash: Array.from(new Uint8Array(hash)),
      };
      view.close();
      return result;
    },
    { id, index, version, drop },
  );
  check(result && (!drop || saved === 200));
  console.log(
    '真实照片 写入版本/字节/宽/高/模拟丢包',
    version + 1,
    result.bytes,
    result.width,
    result.height,
    drop,
  );
  return result;
}

async function verify(page, { id, title }, version, image) {
  const url = '/api/activities/' + id + '/cover?v=' + version;
  for (const path of ['/', '/activities/' + id]) {
    await page.goto(local + path);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      const img = page
        .getByRole('article', { name: title, exact: true })
        .locator('img');
      await img.waitFor();
      // 用浏览器真实加载的自然尺寸、版本地址和匿名取回的逐字节摘要共同验证。
      const valid = await img.evaluate(
        async (el, { image, url, title }) => {
          await el.decode();
          const response = await fetch(url, {
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
          });
          const data = await response.arrayBuffer();
          const hash = new Uint8Array(
            await crypto.subtle.digest('SHA-256', data),
          );
          return (
            el.naturalWidth === image.width &&
            el.naturalHeight === image.height &&
            el.alt === '《' + title + '》活动封面' &&
            el.currentSrc === location.origin + url &&
            data.byteLength === image.bytes &&
            hash.every((b, i) => b === image.hash[i])
          );
        },
        { image, url, title },
      );
      check(valid);
    }
  }
}

test('两个独立 Edge 发布、上传和换图，核对真实大厅详情刷新、丢包重试和坏图回退', async () => {
  const instances = [];
  let stage = '读取两张指定照片';
  try {
    const photos = await photoFiles(files);
    const originalCount = (await device(local)('GET', 'activities', 200)).data
      .length;
    const owners = [];
    const readers = [];
    for (const scan of [false, true]) {
      stage = '虚构账号及活动创建';
      const browser = await chromium.launch({
        channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge',
      });
      instances.push(browser);
      const context = await browser.newContext({
        viewport: { width: scan ? 375 : 1280, height: 840 },
      });
      context.setDefaultTimeout(8000);
      owners.push(await publish(context, scan, photos));
      readers.push(await context.newPage());
    }
    for (const version of [1, 2]) {
      for (const [i, owner] of owners.entries()) {
        stage = '版本 ' + version + ' 的上传、丢包核对与重试';
        const image = await change(
          owner,
          (i + version) % 2,
          version - 1,
          i === 0 && version === 1,
        );
        stage = '版本 ' + version + ' 的大厅、详情与刷新';
        for (const page of readers) await verify(page, owner, version, image);
      }
    }
    stage = '坏图回退';
    const page = readers[0];
    const owner = owners[0];
    await page.route('**/cover?v=2', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/jpeg',
        body: 'invalid',
      }),
    );
    await page.goto(local + '/activities/' + owner.id);
    const fallback = page.locator(
      '.public-activity img[src$="/covers/default.svg"]',
    );
    await fallback.waitFor();
    check(
      await fallback.evaluate(async (el) => {
        await el.decode();
        return el.naturalWidth > 0 && !!el.alt.trim();
      }),
    );
    const safe = await page.evaluate(
      async ({ originalCount, ids }) => {
        const items = (await (await fetch('/api/activities')).json()).data;
        return (
          items.length === originalCount + 2 &&
          ids.every((id) =>
            items.some((a) => a.id === id && a.coverVersion === 2),
          )
        );
      },
      { originalCount, ids: owners.map((o) => o.id) },
    );
    check(safe);
    console.log(
      '两场活动，两个独立进程，两个版本，32 次列表/详情打开与刷新，内容与自然尺寸一致，损坏回退通过',
    );
  } catch {
    throw new Error('封面浏览器核验失败，阶段 ' + stage);
  } finally {
    await Promise.all(instances.map((b) => b.close()));
  }
});
