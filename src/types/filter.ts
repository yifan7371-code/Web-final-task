import type { ActivityCategory } from './activity';

export interface ActivityFilterState {
  category: ActivityCategory | 'all';
  status: 'all' | 'enrollable' | 'waitlistable';
  timeRange: 'all' | 'today' | 'this-week';
  keyword: string;
  showConflicts: boolean;
}
