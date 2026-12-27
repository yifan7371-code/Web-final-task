import club from '@/assets/campus/club.webp';
import lecture from '@/assets/campus/lecture.webp';
import sports from '@/assets/campus/sports.webp';
import tech from '@/assets/campus/tech.webp';
import volunteer from '@/assets/campus/volunteer.webp';
import type { ActivityCategory } from '@/types';
import { useEffect, useState } from 'react';
import { getActivities } from '@/services/httpApi';

export const categoryPhoto: Record<ActivityCategory, string> = {
  club,
  lecture,
  sports,
  tech,
  volunteer,
};

// 摘要接口没有封面。每页只维护图片地址，活动状态和权限仍由各自的接口提供。
export function useCampusCovers(hasEntries: boolean) {
  const [photos, setPhotos] = useState<ReadonlyMap<string, string>>();
  useEffect(() => {
    if (!hasEntries || photos) return;
    const controller = new AbortController();
    const { signal } = controller;
    getActivities(signal).then(
      (rows) => {
        if (!signal.aborted)
          setPhotos(
            new Map(
              rows.map((row) => [
                row.id,
                row.coverUrl ?? categoryPhoto[row.category],
              ]),
            ),
          );
      },
      () => {
        // 封面是可选展示信息，失败时保留文字版日程和管理入口。
        if (!signal.aborted) setPhotos(new Map());
      },
    );
    return () => controller.abort();
  }, [hasEntries, photos]);
  return photos;
}
