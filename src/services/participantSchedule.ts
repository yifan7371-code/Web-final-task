export interface Place {
  startTime: number;
  endTime: number;
  location: string;
}
export interface Slot extends Place {
  id: string;
  title: string;
  checkInEnabled: boolean;
  position: number | null;
  status:
    'enrolled' | 'waitlisted' | 'cancelled_by_activity' | 'waitlist_expired';
}
