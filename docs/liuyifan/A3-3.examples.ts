// 放在共享版页面中调用。页面负责确认、禁用提交中的按钮及呈现错误。
// 此文件只导出示例，不在导入时联网。每次换号或离开页面调用 dispose，再为新会话创建实例。
import { getActivity } from '@/services/httpApi';
import {
  getMyEnrollment,
  prepareJoin,
  prepareExit,
  submitEnrollment,
  confirmEnrollment,
} from '@/services/enrollmentApi';
import type { EnrollmentCommand } from '@/types/participation';

export function enrollmentExample(id: string) {
  const controller = new AbortController();
  const { signal } = controller;
  let pending: EnrollmentCommand | null = null;
  let originalLimit: number | undefined;
  let busy = false;
  const refresh = () => getActivity(id, signal);
  async function run(cmd: EnrollmentCommand, checkOnly = false) {
    if (busy) throw new Error('请等本次操作完成。');
    busy = true;
    try {
      const result = checkOnly
        ? await confirmEnrollment(id, cmd, signal, originalLimit)
        : await submitEnrollment(id, cmd, signal, originalLimit);
      signal.throwIfAborted();
      pending = result.state === 'pending' ? result.cmd : null;
      if (result.state === 'saved') {
        // 回执保留操作当时的结果。候补可能已经转正，成功后要重新读取当前状态。
        return { ...result, refresh };
      }
      // conflict.latest 为 null 时单独重读。保留选择，等本人重新确认，绝不自动换动作。
      return result;
    } finally {
      busy = false;
    }
  }
  function requirePending() {
    if (!pending) throw new Error('没有待核对操作。');
    return pending;
  }
  return {
    refresh,
    // 从本人当时看到的场次读上限，待确认和重试沿用，不能拿后来的队列人数替代。
    join(
      event: Awaited<ReturnType<typeof getActivity>>,
      choice: 'enroll' | 'waitlist',
    ) {
      if (pending) throw new Error('请先核对上一次操作。');
      if (busy || event.id !== id) throw new Error('请先核对当前场次和操作。');
      originalLimit = event.waitlistLimit;
      return run(prepareJoin(event.rev, choice));
    },
    // 打开确认框前读取本人资料，展示活动标题和当前身份。确认后使用同一份资料。
    inspectExit: () => getMyEnrollment(id, signal),
    leave(own: Awaited<ReturnType<typeof getMyEnrollment>>) {
      if (own.activityId !== id || pending)
        throw new Error('请先核对活动与上一次操作。');
      return run(prepareExit(own));
    },
    confirm: () => run(requirePending(), true),
    retry: () => run(requirePending()),
    dispose() {
      pending = null;
      controller.abort();
    },
  };
}
