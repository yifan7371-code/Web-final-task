// 原始名单由共享后端及前端共同校验。只有管理视图允许下列派生字段。
import type {
  Roster as RawRoster,
  RosterEntry as RawEntry,
} from './organizerContract';
export * from './organizerContract';
export type RosterEntry = RawEntry & { checkedInAt?: number | null };
export type Roster = Omit<RawRoster, 'entries'> & {
  entries: RosterEntry[];
  checkinCode?: string | null;
  serverTime?: number;
};
