# 徐楠负责的活动参与模块

从活动详情发起报名、候补或退出。报名成功者可以在本人日程查看活动票，按本场要求填写六位签到码。在详情页查看留言和发起人回复。公开详情不显示内部编号，更新仍须校验活动版本。

| 功能                               | 实现与验证                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| 参与资格及过期反馈                 | `src/components/ActivityParticipation.tsx`、`src/services/enrollmentApi.ts`    |
| 票面与日历                         | `src/pages/ParticipantTickets.tsx`、`src/domain/activityCalendar.ts`           |
| 留言与签到                         | `src/components/ActivityComments.tsx`、`src/components/ParticipantCheckIn.tsx` |
| 争抢最后一席、退出后转正、名单核对 | [多会话集成测试](../../tests/campus/capacity.spec.ts)                          |

在仓库根目录执行 `npm run test:participant` 和 `npm run test:campus`。使用本地 D1，不需要线上账号。命令与环境见 [项目说明](../../README.md)。

[初版技术决策](decisions.md) 与 [初版交接记录](handoff.md) 记录了 12 月的开发过程。当前版本使用同源接口、真实会话和服务端时间。
