# 徐楠模块与交付文档

徐楠负责活动详情、扩容 FIFO 递补与撞期跳过通知、StoreContext 新建/编辑/取消动作，以及相应组件、接口联动和浏览器测试。

## 模块与接口

| 内容                         | 源码                                                     |
| ---------------------------- | -------------------------------------------------------- |
| 详情与异常路径               | `src/pages/ActivityDetailPage.tsx`                       |
| 封面回退和 FIFO 名单         | `src/components/ActivityCover.tsx`、`ActivityRoster.tsx` |
| 共用参与状态                 | `src/components/activityAvailability.ts`                 |
| 扩容递补与通知               | `src/domain/enrollment.ts`、通知类型与运行时守卫         |
| 共享写动作                   | `src/context/StoreContext.tsx`                           |
| 领域、组件、接口与浏览器测试 | `tests/unit/`、`tests/e2e/`                              |

## 项目交付文档

- [技术决策](decisions.md)
- [接口与联调交接](handoff.md)
- [个人报告阶段稿](personal-report.md)
- [答辩演示与问答](defense-guide.md)

## 本地验证

```bash
npm run verify:xunan
npm run verify:team
```

验证原始输出、截图和性能轨迹写入被 Git 忽略的 `.local/evidence/`。开发过程和时间统一追加到本地 `.local/徐楠工作留痕.md`，不随仓库上传。

发布表单与取消管理台尚待队友实现。普通验证如实区分通过与待联调，完整团队验收模式要求全部链路可用。
