# 徐楠首轮性能测量

## 方法与范围

使用 React 18 的编程式 Profiler 和浏览器 DevTools Protocol 的 Performance / Tracing 接口，保留 `evidence/performance/react-profiler.json` 与 `devtools-trace.json`。采集在开发构建、StrictMode、无头 Edge 158.0.4370.61、本机默认种子数据下进行。未声称打开并手动录制过 React DevTools 扩展。

访问大厅、活动详情、日程、发起管理和发布页；后两页目前为队友占位页，只记录基线，不代表完成后的性能。大厅输入“校园”触发搜索，详情点击报名并验证状态更新。页面内事件、React 提交时间和浏览器轨迹均来自实际执行。

## 最近一次实际结果

| 页面           | React 提交数 | 平均 actualDuration ms | 最大 actualDuration ms |
| -------------- | ------------ | ---------------------- | ---------------------- |
| 活动大厅       | 4            | 4.03                   | 8.10                   |
| 活动详情       | 5            | 2.34                   | 4.60                   |
| 一周日程       | 2            | 3.35                   | 4.10                   |
| 发起管理占位页 | 2            | 2.10                   | 3.20                   |
| 发布占位页     | 2            | 2.60                   | 4.30                   |

DevTools 轨迹中的一次 click 事件派发处理为 4.76ms，两次 input 的平均处理为 2.86ms、最大为 3.82ms。这里只测事件派发与处理片段，不包含完整绘制时延，不能当作 INP 或完整点击到下一帧的耗时。

## 当前判断与后续

本轮小规模种子场景没有显示需要额外 memo/useMemo 的重计算开销，因此保留直接计算与共享业务判断，不凭猜测加入缓存。根 Profiler 的提交数包含子树局部更新，不能据此认定每次输入都重渲染了整站所有组件。

开发态采集存在额外开销，本轮数据不代表生产环境性能，更不能外推到大量活动、长名单、低端移动设备或真实网络。待表单、管理台和取消流程完成后，应重测相关操作和较大数据量，再根据证据决定优化。

参考：[React 官方 Profiler 文档](https://react.dev/reference/react/Profiler)、[Playwright 官方配置文档](https://playwright.dev/docs/test-configuration)。
