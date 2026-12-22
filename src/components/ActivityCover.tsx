import { useState } from 'react';
import type { Activity } from '@/types';

const fallback = `${import.meta.env.BASE_URL}covers/default.svg`;

export function ActivityCover({
  activity,
  onFallback,
}: {
  activity: Pick<Activity, 'coverUrl' | 'coverAlt' | 'title'>;
  onFallback?: () => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = activity.coverUrl.startsWith('/covers/')
    ? `${import.meta.env.BASE_URL}${activity.coverUrl.slice(1)}`
    : activity.coverUrl;
  const src = failedUrl === activity.coverUrl ? fallback : url;
  return (
    <img
      className="detail-cover"
      src={src}
      alt={activity.coverAlt.trim() || activity.title}
      width="640"
      height="360"
      onError={() => {
        if (src !== fallback) {
          setFailedUrl(activity.coverUrl);
          onFallback?.();
        }
      }}
    />
  );
}
