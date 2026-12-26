import { getActivity } from '../../src/services/httpApi';
import {
  getRoster,
  managementScope,
  prepareEdit,
  prepareCancellation,
  submitManagement,
  confirmManagement,
  type ManagementDraft,
} from '../../src/services/organizerApi';
import type { EditFields } from '../../src/types/organizer';

// 每次进入管理页重新创建。账号改变或组件卸载时手动调用 dispose，clear 清空名单与待确认操作。
export function openManagement(id: string, clear: () => void) {
  const { signal, dispose } = managementScope(clear);
  async function preview() {
    const activity = await getActivity(id, signal);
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
      const result = await submitManagement(draft, signal);
      // saved 后重新读取，conflict 让本人比较 latest 与 draft，pending 只能先核对原号。
      return result;
    } finally {
      writing = false;
    }
  }
  return {
    preview,
    roster: () => getRoster(id, signal),
    save,
    confirm: (draft: ManagementDraft) => confirmManagement(draft, signal),
    dispose,
    signal,
  };
}
