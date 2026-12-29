import { onRequest } from '../functions/api/[[path]]';
import { clocks } from './clock';
import { loadControl, controls, failure, asError } from './control';

type Env = { DEMO_DB: D1Database; ASSETS: Fetcher };
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    // 演示逻辑只能由该 Pages 项目或本机运行，缺失专用绑定时绝不回退到 DB。
    const host = url.hostname;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
    const demoHost = 'campus-demo-yf7371.pages.dev';
    if (
      !env.DEMO_DB ||
      !(local || host === demoHost || host.endsWith('.' + demoHost))
    )
      return failure(403, '请使用独立演示站入口。');
    try {
      const cfg = await loadControl(env.DEMO_DB);
      return await clocks.run(cfg.offset_ms, async () => {
        if (url.pathname === '/api/demo')
          return controls(env.DEMO_DB, request, cfg);
        if (!cfg.ready) return failure(503, '演示站正在初始化。');
        return onRequest({
          request,
          env: { DB: env.DEMO_DB },
          params: {},
          data: {},
          functionPath: '/api/[[path]]',
          waitUntil: ctx.waitUntil.bind(ctx),
          passThroughOnException: ctx.passThroughOnException.bind(ctx),
          next: () => Promise.resolve(new Response(null, { status: 404 })),
        } as Parameters<typeof onRequest>[0]);
      });
    } catch (e) {
      if (local)
        console.error(
          e instanceof Error ? e.message : 'local demo request error',
        );
      return asError(e);
    }
  },
};
