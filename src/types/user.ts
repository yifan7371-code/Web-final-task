export interface DemoUser {
  id: string;
  name: string;
}

export interface DemoClockState {
  enabled: boolean;
  /** 相对真实时间的偏移量，单位为毫秒。 */
  offsetMs: number;
}

export interface SessionState {
  currentUserId: DemoUser['id'];
  clock: DemoClockState;
}
