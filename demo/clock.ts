import { AsyncLocalStorage } from 'node:async_hooks';

// 每次演示请求独立保存偏移。原会话和认证限流继续使用真实时间。
export const clocks = new AsyncLocalStorage<number>();
export const demoNow = () => Date.now() + (clocks.getStore() ?? 0);
