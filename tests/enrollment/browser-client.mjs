import { build } from 'vite';
import { resolve } from 'node:path';
import { local, sample } from '../../scripts/account-checks.mjs';
export async function bundle() {
  const output = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    resolve: { alias: { '@': resolve('src') } },
    build: {
      write: false,
      lib: {
        entry: resolve('src/services/enrollmentApi.ts'),
        formats: ['iife'],
        name: 'registrationClient',
      },
    },
  });
  return [output]
    .flat()[0]
    .output.find((item) => item.type === 'chunk' && item.isEntry).code;
}
export async function register(page) {
  const user = sample();
  await page.goto(local + '/register');
  for (const [field, value] of Object.entries({
    username: user.username,
    nickname: user.nickname,
    registerPassword: user.password,
    confirmPassword: user.password,
  }))
    await page.locator('input[name="' + field + '"]').fill(value);
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await page.waitForURL(local + '/me');
  await page.getByText('@' + user.username, { exact: true }).waitFor();
}
