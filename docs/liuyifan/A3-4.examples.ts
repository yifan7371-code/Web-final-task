import { getActivity } from '../../src/services/httpApi';
import {
  getRawRoster as getRoster,
  managementScope,
  prepareEdit,
  prepareCancellation,
  StaleManagementRead,
  type ManagementDraft,
} from '../../src/services/organizerApi';
import type { EditFields } from '../../src/types/organizer';

// 每次进入管理页重新创建。账号改变或组件卸载时手动调用 dispose，clear 清空名单与待确认操作。
export function openManagement(id: string, clear: () => void) {
  const scope = managementScope(clear);
  const { signal, dispose } = scope;
  async function preview() {
    const activity = await scope.read('preview', () => getActivity(id, signal));
    signal.throwIfAborted();
    return {
      activity,
      edit: (changes: Partial<EditFields>) => prepareEdit(activity, changes),
      // 先向本人展示这次读取的标题、时间和地点。只有本人明确确认才生成取消草稿。
      cancel: (reason: string, confirmed: boolean) =>
        confirmed ? prepareCancellation(activity, reason, true) : null,
    };
  }
  let writing = false;
  async function save(draft: ManagementDraft) {
    if (writing || draft.id !== id)
      throw new Error('请核对当前场次并等待上次保存结束。');
    writing = true;
    try {
      const result = await scope.save(draft);
      // saved 后重新读取，conflict 让本人比较 latest 与 draft，pending 只能先核对原号。
      return result;
    } finally {
      writing = false;
    }
  }
  async function confirm(draft: ManagementDraft) {
    if (draft.id !== id) throw new Error('请核对原操作所属场次。');
    return scope.confirm(draft);
  }
  return {
    preview,
    roster: () => scope.read('roster', () => getRoster(id, signal)),
    save,
    confirm,
    dispose,
    signal,
  };
}

// 只忽略已过时的读取。真实网络或数据错误仍交给页面处理，允许本人点重新加载。
export async function displayCurrent<T>(
  read: () => Promise<T>,
  show: (value: T) => void,
) {
  let value: T;
  try {
    value = await read();
  } catch (error) {
    if (error instanceof StaleManagementRead) return false;
    throw error;
  }
  show(value);
  return true;
}
