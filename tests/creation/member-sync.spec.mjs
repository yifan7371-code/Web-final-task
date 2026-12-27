import { expect } from '@playwright/test';
import { test } from '../nickname/fixtures.mjs';
import { local, check } from '../../scripts/account-checks.mjs';
import { exitCommand } from '../../scripts/enrollment-checks.mjs';
import { setup, join, calendar, button } from './member-fixture.mjs';

const notices = local + '/api/me/notices';
const schedule = local + '/api/me/schedule';
const badge = (page) => page.locator('.member-badge');
const target = (id) => calendar + '?activity=' + id;
async function visiblePromotion(page, request, id, data) {
  const requests = [];
  const next = Promise.withResolvers();
  page.on('request', (r) => {
    if ([notices, schedule].includes(r.url()))
      requests.push([r.url().split('/').pop(), Date.now()]);
  });
  page.on('response', (r) => {
    if (r.url() === notices && r.status() === 200) next.resolve();
  });
  await page.evaluate(() => {
    window.events = [];
    window.observed = {};
    for (const type of ['focus', 'visibilitychange'])
      window.addEventListener(type, () => window.events.push(type));
    new MutationObserver(() => {
      if (document.querySelector('.member-badge')?.textContent === '1')
        window.observed.badge ??= Date.now();
      if (document.querySelector('.week-event.enrolled'))
        window.observed.card ??= Date.now();
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
  const response = await request.delete(
    local + '/api/activities/' + id + '/enrollments/me',
    { data, headers: { Origin: local } },
  );
  const start = Date.now();
  expect(response.status()).toBe(200);
  await next.promise;
  await expect(badge(page)).toHaveText('1');
  const card = page.locator('.week-event.enrolled');
  await expect.soft(card).toContainText('已报名');
  const state = await page.evaluate(() => ({
    events: window.events,
    observed: window.observed,
    visible: !document.hidden,
  }));
  console.log(
    'T05',
    JSON.stringify({
      start,
      requests: requests.map(([name, t]) => [name, t - start]),
      badge: state.observed.badge - start,
      card: state.observed.card - start,
      events: state.events,
      visible: state.visible,
    }),
  );
  check(state.visible && !state.events.length);
  await expect(page).toHaveURL(target(id));
  const before = requests.length;
  await button(page, '刷新日程').click();
  await expect(card).toContainText('已报名');
  await expect.poll(() => requests.length - before).toBe(2);
  console.log('T05 manual GET', requests.length - before);
}
test('T05 两个独立会话真实递补，第一端持续可见，无聚焦、切页或人工刷新，角标和卡片同步', async ({
  browser,
  context,
  page,
  db,
}) => {
  const other = await browser.newContext();
  try {
    const g = await setup(context);
    const former = await setup(other);
    const id = await g.event('摄影研习', 1, 10);
    await join(former.me, id);
    const eid = await join(g.me, id, 2, true);
    const ready = page.waitForResponse((r) => r.url() === notices && r.ok());
    await page.goto(target(id));
    await ready;
    await expect(page.locator('.week-event')).toBeFocused();
    await expect(page.locator('.week-event')).toContainText('候补第 1 位');
    await expect(badge(page)).toHaveCount(0);
    check(await page.evaluate(() => !document.hidden));
    await visiblePromotion(
      page,
      other.request,
      id,
      await exitCommand(former.me, id),
    );
    check(
      db.prepare('SELECT status FROM enrollments WHERE id=?').get(eid)
        .status === 'enrolled',
    );
  } finally {
    await other.close();
  }
});
