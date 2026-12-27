import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAccount } from '@/context/AccountContext';
import { getHostedActivities } from '@/services/activityCreationApi';
import { ApiError } from '@/services/httpApi';
import type { HostedActivity } from '@/types/activityCreation';
import { QueryNotice } from './RequestControls';

const when = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'short',
  hourCycle: 'h23',
});

export function HostedActivities() {
  const { refresh } = useAccount();
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<HostedActivity[] | 'failed' | null>(null);
  useEffect(() => {
    // 外层个人中心按账号编号重新挂载，退出、换号或切换栏目时中止旧请求。
    const controller = new AbortController();
    const { signal } = controller;
    getHostedActivities(signal)
      .then((items) => {
        if (!signal.aborted) setData(items);
      })
      .catch((error) => {
        if (signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) refresh();
        setData('failed');
      });
    return () => controller.abort();
  }, [attempt, refresh]);
  if (!data) return <QueryNotice message="正在读取我发起的活动…" />;
  if (data === 'failed')
    return (
      <QueryNotice
        failed
        message="暂时无法读取我发起的活动。"
        retry={() => {
          setData(null);
          retry((n) => n + 1);
        }}
      />
    );
  return (
    <div className="hosted-activities">
      <h3>我发起的活动</h3>
      {data.length === 0 ? (
        <p role="status">你还没有发起活动。</p>
      ) : (
        <ul>
          {data.map((item) => (
            <li key={item.id}>
              <Link to={'/activities/' + item.id}>{item.title}</Link>
              <p>
                {when.format(item.startTime)} · {item.location} ·{' '}
                {item.checkInEnabled ? '现场 6 位签到码' : '无需签到'}
                {item.status === 'cancelled' && ' · 已取消'}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Link className="c-btn" to="/organizer">
        进入发起管理
      </Link>
    </div>
  );
}
