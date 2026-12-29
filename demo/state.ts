export interface DemoState {
  ready: boolean;
  unlocked: boolean;
  now: number;
  offset: number;
  revision: number;
  people: { id: string; nickname: string }[];
  viewer: string | null;
  activities: {
    id: string;
    title: string;
    startTime: number;
    endTime: number;
    capacity: number;
    waitlistLimit: number;
    enrolled: number;
    waiting: number;
    seed: boolean;
    owner: string | null;
    managed: boolean;
    candidates: string[];
    checkInEnabled: boolean;
    cancelled: boolean;
  }[];
  ball: string;
}

// 只允许在汇报专用场上连续执行操作。已有公网场和重置后的固定场各有一个编号。
export const isLesson = (id: string) =>
  id === 'demo-class' || id === 'da69ccd0-922f-4eac-90cc-eff31b7167bb';
