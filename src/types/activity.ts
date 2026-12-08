export type ActivityCategory =
  'lecture' | 'club' | 'sports' | 'volunteer' | 'tech';

export type ActivityStatus = 'open' | 'cancelled';

export interface Activity {
  id: string;
  title: string;
  category: ActivityCategory;
  description: string;
  coverUrl: string;
  coverAlt: string;
  location: string;
  startTime: number;
  endTime: number;
  capacity: number;
  waitlistLimit: number;
  organizerId: string;
  organizerName: string;
  status: ActivityStatus;
  /** 活动取消时必填。 */
  cancelReason?: string;
  createdAt: number;
}

export type CreateActivityInput = Pick<
  Activity,
  | 'title'
  | 'category'
  | 'description'
  | 'coverUrl'
  | 'coverAlt'
  | 'location'
  | 'startTime'
  | 'endTime'
  | 'capacity'
  | 'waitlistLimit'
>;

export type UpdateActivityPatch = Partial<CreateActivityInput>;
