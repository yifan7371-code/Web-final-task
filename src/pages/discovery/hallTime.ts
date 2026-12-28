import { useEffect, useState } from 'react';
import { getActivities } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';

// 独立演示站在挂载应用前传入业务时差。正式站按列表响应的服务器时间校准。
let businessOffset: number | undefined;
export function setHallTimeOffset(offset: number) {
  businessOffset = offset;
}

export async function readHall(signal: AbortSignal) {
  let offset = 0;
  const rows = await getActivities(signal, (headers) => {
    const serverTime = Date.parse(headers.get('date') ?? '');
    if (Number.isFinite(serverTime)) offset = serverTime - Date.now();
  });
  return { rows, offset: businessOffset ?? offset };
}

export function useHallTime(rows: PublicActivity[], offset: number) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    let timer: number | undefined;
    function update() {
      window.clearTimeout(timer);
      const current = Date.now() + offset;
      setNow(current);
      let next = Infinity;
      for (const a of rows) {
        if (a.startTime > current) next = Math.min(next, a.startTime);
        if (a.endTime > current) next = Math.min(next, a.endTime);
      }
      // 只在下一场开场或结束时重新计算，不轮询后台。
      if (Number.isFinite(next))
        timer = window.setTimeout(
          update,
          Math.min(next - current, 2_147_483_647),
        );
    }
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [rows, offset]);
  return now;
}
