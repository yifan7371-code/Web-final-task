# 校园活动管理平台（Campus Activity Hub）

《基于 Web 的编程》期末大作业（**题目Ⅰ · 完整型 Web 应用**，2026 年 12 月）。

- **小组成员**：柳一帆、徐楠、李本灏（3 人）
- **仓库地址**：https://github.com/yifan7371-code/Web-final-task

## 项目简介

面向在校师生的校园活动发布、报名与个人日程管理应用，用户不区分固定账号角色，可自由兼任**发起者**与**报名人员**：

- **活动大厅与多维筛选（`/`）**：按分类、名额状态、时间范围与关键词组合筛选；自动筛除与本人已报名活动时间冲突的活动，并提供“显示时间冲突的活动”显式开关。
- **限量候补、按序替补与开场前 1 小时清退**：满员后开放 1～5 人候补排队；距开场大于 1 小时有原报名者退出时按入队先后（FIFO）自动替补（撞期自动顺延下一位）并发送站内通知；距开场不足或等于 60 分钟自动关闭候补、清退未替补记录并告知。
- **一周日程与站内通知（`/schedule`）**：按周一至周日展示个人已报名活动，支持切换周次、叠加预览候补中活动与已取消活动，集中查看和标记已读站内通知。
- **活动详情与发起管理（`/activities/:id`、`/organizer`、`/organizer/new`、`/organizer/:id/edit`）**：查看完整活动图文与实时报名/候补名单，发布或编辑未开始活动（内置静态封面 / 图片链接 / ≤ 200KB 本地图片），支持发起者二次确认并填原因取消活动，联动释放原报名者时间占用并通知相关成员。

## 技术栈（第 1—14 周课内范围）

- **界面与路由**：React 18（函数组件、Hooks、自定义 Hook、拆分 Context）+ React Router（`BrowserRouter`）
- **语言与样式**：TypeScript（`strict: true`）+ 原生 CSS3（CSS 变量、Flex、Grid、移动优先媒体查询）
- **工程与数据**：Vite + 独立 Mock API（`localStorage` 持久化 + 手写运行时类型守卫与损坏恢复）
- **规范与测试**：ESLint（`no-explicit-any`、`complexity <= 10`、`max-depth <= 3`、`noInlineConfig: true`）+ Prettier + Vitest（+ `jsdom`）+ React Profiler / DevTools

> 不引入 Redux、Zustand、Tailwind CSS、Ant Design、Axios、Zod 等课外第三方库。

## 快速开始

### 环境要求

- Node.js `^20.19.0 || ^22.13.0 || >=24.0.0`

### 安装与运行

```bash
npm install
npm run dev
```

如需自定义应用标题，可参考 `.env.example` 创建 `.env.local`（仅用于非敏感公开配置，勿放入密钥）：

```env
VITE_APP_TITLE=校园活动管理平台
```

### 常用检查与构建命令

```bash
npm run lint          # ESLint 规范检查（0 warning）
npm run format:check  # Prettier 格式检查
npm run test          # Vitest 单元测试与组件交互测试
npm run build         # TypeScript 类型检查 + Vite 生产构建（tsc --noEmit && vite build）
npm run preview       # 本地预览 dist/ 构建产物
```

## 演示与调试说明

顶部导航栏内置了演示控制工具，方便测试多人并发场景和时间边界：

- **演示用户切换**：支持在预设校园用户间一键切换，实时同步大厅冲突状态、一周日程与未读通知数。
- **模拟时钟与重置**：支持快进 20 分钟 / 1 小时（可直接触发 75 分钟后开场的种子活动进入 1 小时清退边界）、恢复当前时间，以及一键重置演示数据（同步复位时钟为当前真实时间）。

## 目录结构

```text
campus-activity-hub/
├── public/covers/         # 内置校园活动 SVG 封面图
├── src/
│   ├── types/             # TypeScript 数据与接口契约
│   ├── domain/            # 纯函数领域逻辑（冲突、报名候补、筛选、周日程、运行时校验）
│   ├── services/          # Mock API 异步封装、种子数据与 localStorage 损坏降级
│   ├── context/           # SessionContext（用户与时钟）与 StoreContext（业务共享状态）
│   ├── components/        # 公共导航、活动卡片、筛选栏、日程卡片、通知面板等组件
│   ├── pages/             # 路由页面（大厅、详情、一周日程、发起管理、发布/编辑、404）
│   └── styles/            # 原生 CSS（设计令牌、基础样式、布局与业务页面样式）
└── tests/
    ├── unit/              # Vitest 领域与组件交互测试（当前 11 组 115 条）
    └── e2e/               # Playwright 跨页流程与 React Profiler / DevTools 轨迹采集
```

## 当前进度与团队分工

| 成员       | 负责内容与分支                                                                                                                                                                                                                | 当前状态                                       | 交叉审查责任                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| **柳一帆** | 工程骨架、ESLint/Prettier 规范门禁、TS 契约、领域/Mock API 持久化底座、双 Context、活动大厅筛选/防冲突、一周日程与通知及首批 86 条单测（`main`、`feature/domain-and-mock-api`、`feature/hall-and-schedule`）                  | 已完成并合入 `main`                            | 审查徐楠提交的详情页、扩容递补与自动化流程测试               |
| **徐楠**   | 活动详情页（图文、进度条、FIFO 名单、冲突与取消原因、非法 `:id` 兜底）、`StoreContext` 新建/编辑/取消动作与扩容 FIFO 递补、跨页脚本及 React Profiler 核查（`codex/xunan-activity-detail`，Codex 辅助）                        | 首轮实现与本地验证完成，2 条 UI 链路待队友联调 | 审查李本灏的表单/配图、取消弹窗与部署：待对应实现可用        |
| **李本灏** | 发起管理工作台、取消二次确认与原因弹窗、发布/编辑表单（自定义 Hook + 三合一封面图 ≤ 200KB）、对应样式与组件测试、全站 a11y 五条线/375px 适配核查及线上静态部署验收（`feature/organizer-and-form`、`feature/a11y-and-deploy`） | 待基于 `main` 切分支开发                       | 审查柳一帆提交的工程底座、大厅冲突开关、周日程与时钟重置联动 |

### 协作提交规范

1. 保持 `main` 随时可构建、可测试，新功能请先执行 `git checkout main && git pull` 后再切自己的 `feature/*` 分支开发。
2. 提交前务必本地跑通 `npm run lint`、`npm run format:check`、`npm run test` 和 `npm run build`（全部退出码 0）。
3. 本仓库启用了 ESLint `noInlineConfig: true`，禁止使用注释临时关闭规则；合并回 `main` 前需由对应组员完成交叉代码审查。

### 徐楠首轮实现与留痕

需求对照、开发过程、ACU、实现决策、队友交接及全部原始证据见 [徐楠工作记录](docs/xunan/README.md)。

最新 Vitest 为 **115 条通过**；浏览器套件为 **11 项通过、2 项待联调跳过**。其中两项通过用例使用 API 准备取消或扩容状态，仅验证页面展示；完整发布与取消按钮流程仍依赖李本灏的表单和管理台。当前没有线上部署验收结论。

```bash
npx playwright install chromium  # 首次使用下载测试浏览器
npm run test:e2e                # 真实浏览器跨页流程，自动启动并关闭 Vite
npm run test:perf               # 仅性能采集，保存 React Profiler 和 DevTools 原始轨迹
npm run verify:xunan           # 一键检查并创建新的证据目录，待联调汇总为 partial
npm run verify:team            # 完整团队验收门禁，未实现页面明确失败
```

本机也可在 PowerShell 设置 `$env:PLAYWRIGHT_CHANNEL='msedge'` 后使用已安装的 Edge。测试依赖仅用于开发，不引入生产 UI 库。HTML 报告位于 `playwright-report/index.html`；每项测试的可回放轨迹位于 `test-results/`。第二轮一键验证证据位于 `docs/xunan/evidence/round-2-final/`；第一轮材料保留。

[徐楠个人报告阶段稿](docs/xunan/personal-report.md)与[答辩演示步骤](docs/xunan/defense-guide.md)已按实际实现和证据整理，完整状态说明见[第二轮验证记录](docs/xunan/verification-round-2.md)。

开发服务器通过 `/?profile=1` 显式开启编程式 React Profiler；正常生产构建会移除该采集分支。开发态与 StrictMode 有额外开销，测量结果仅代表本机种子数据场景。
