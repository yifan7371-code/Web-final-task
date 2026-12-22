import { isStoreSnapshot } from '@/domain/validators';
import type { StoreSnapshot } from '@/types';
import { createSeedSnapshot } from './seed';

export const STORE_STORAGE_KEY = 'campus-activity-hub:store:v1';

let memorySnapshot: StoreSnapshot | undefined;
let hasPendingWrite = false;
let restored = false;

export function getStorageNotice() {
  if (hasPendingWrite)
    return '浏览器存储空间不足或不可用，修改暂存于本页，刷新可能丢失。请释放空间或允许存储。';
  if (restored) return '本地记录已损坏，已恢复演示数据。';
  return '';
}

export function saveStoreSnapshot(
  snapshot: StoreSnapshot,
  fromRecovery = false,
): void {
  memorySnapshot = snapshot;
  restored = fromRecovery;
  try {
    globalThis.localStorage.setItem(
      STORE_STORAGE_KEY,
      JSON.stringify(snapshot),
    );
    hasPendingWrite = false;
  } catch {
    hasPendingWrite = true;
  }
}

export function readStoredSnapshot(): StoreSnapshot | undefined {
  // 写入受限时保留最新快照，并在下一次读取时尝试恢复持久化。
  if (hasPendingWrite && memorySnapshot) {
    saveStoreSnapshot(memorySnapshot);
    return memorySnapshot;
  }

  let stored: string | null;
  try {
    stored = globalThis.localStorage.getItem(STORE_STORAGE_KEY);
  } catch {
    return memorySnapshot;
  }

  try {
    const parsed: unknown = stored === null ? null : JSON.parse(stored);
    memorySnapshot = isStoreSnapshot(parsed) ? parsed : undefined;
  } catch {
    memorySnapshot = undefined;
  }
  if (!memorySnapshot) restored = stored !== null;
  return memorySnapshot;
}

export function loadStoreSnapshot(now: number): StoreSnapshot {
  const stored = readStoredSnapshot();
  if (stored) return stored;

  const seed = createSeedSnapshot(now);
  saveStoreSnapshot(seed, restored);
  return seed;
}
