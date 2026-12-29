# 校园活动管理平台（Campus Activity Hub）

《基于 Web 的编程》期末大作业（**题目Ⅰ · 完整型 Web 应用**，2026 年 12 月）。

- **小组成员**：柳一帆、徐楠、李本灏（3 人）
- **仓库地址**：https://github.com/yifan7371-code/Web-final-task
- [在线演示](https://komorebi-g.github.io/campus-activity-demo/) · [一周日程](https://komorebi-g.github.io/campus-activity-demo/schedule) · [校园讲坛详情](https://komorebi-g.github.io/campus-activity-demo/activities/1)

## 共享站与原静态演示

在本地共享版可以注册、登录，在个人中心改昵称、退出或凭当前密码改密。改密后各设备都要重新登录。本版不提供密码找回或自助重置。

本分支按 12 月 27 日精简稿整合柳一帆 A1～A3.4、徐楠 B1～B3 和[李本灏的大厅、收藏及发起管理](docs/libenhao/C1-C5.md)。本地可以带图发布、筛选、分享海报、报名候补、定位举办周、导出日历、管理名单、预览改期和取消。接口见[创建](docs/liuyifan/A3-1.md)、[封面](docs/liuyifan/A3-2.md)、[报名](docs/liuyifan/A3-3.md)和[管理](docs/liuyifan/A3-4.md)。

签到改为发起人在 `/organizer/:id/checkin` 生成或刷新 6 位数字，正式报名者在详情页填写。发起人页可按报名编号手动点到、撤销并核对实到人数。公开海报只打开活动详情。已移除相机、个人二维码、相册及独立复盘。依次执行 `npm run test:participant`、`npm run test:campus` 可在临时库复验。

在活动详情的评论区，本场发起人可以点击任一原评论旁的「回复」，发送 1～300 字的公开答复。同一条评论可有多条答复。所有访客都能看到下方带「发起人」标记的回复。发起人可以单独删除回复，作者或发起人删除原评论时，其下的回复也会一并删除。

使用 Node 22.19+ 或 24，安装依赖后依次运行 `npm run db:init` 和 `npm run dev:shared`，打开 [本地活动大厅](http://127.0.0.1:8788/)。已有数据时先执行 `npm run db:migrate`，本地库增量升级至 0009。共享站与独立演示站发布前分别应用 [0009 评论回复迁移](migrations/0009_comment_replies.sql)，已有评论保留为顶层留言。详见 [A2 账号交接](docs/liuyifan/A2.md) 与 [A1 公开查询交接](docs/liuyifan/A1.md)。

[A1 固定版本](https://9efd071c.campus-hub-yf7371-test.pages.dev) 已复验公开查询。交接方随后在 [A2 测试版](https://56a7eb8d.campus-hub-yf7371-test.pages.dev) 验证了注册登录和改密等功能。注册 CPU 210 ms，改密 500 ms，免费环境持续可用性和旧记录兼容性待 A5 验证。[活动创建](https://c9b3a830.campus-hub-yf7371-test.pages.dev)与[昵称修复](https://b719aaf3.campus-hub-yf7371-test.pages.dev)已由交接方复验。[封面返工版](https://db59d890.campus-hub-yf7371-test.pages.dev)已由交接方验证正常换图和两处异常图片。报名功能的公网验证、双真机及正式站仍待验收。

请先审 [A1 公共查询 #2](https://github.com/yifan7371-code/Web-final-task/pull/2)，再审依赖它的 [A2 账号 #1](https://github.com/yifan7371-code/Web-final-task/pull/1)。后续依次为 [创建 #3](https://github.com/yifan7371-code/Web-final-task/pull/3)、[昵称 #4](https://github.com/yifan7371-code/Web-final-task/pull/4)、[封面 #5](https://github.com/yifan7371-code/Web-final-task/pull/5)、[报名 #6](https://github.com/yifan7371-code/Web-final-task/pull/6) 和[管理 #7](https://github.com/yifan7371-code/Web-final-task/pull/7)。

原版继续用 `npm run dev` 或 `npm run build:pages`。下文的报名、发布、身份切换与调时均指原版浏览器演示。

## 项目简介

面向在校师生的校园活动发布、报名与个人日程管理应用，用户不区分固定账号角色，可自由兼任**发起者**与**报名人员**：

- **活动大厅与多维筛选（`/`）**：按分类、名额状态、时间范围与关键词组合筛选；自动筛除与本人已报名活动时间冲突的活动，并提供“显示时间冲突的活动”显式开关。
- **限量候补、按序替补与开场前 1 小时清退**：满员后开放 1～5 人候补排队；距开场大于 1 小时有原报名者退出时按入队先后（FIFO）自动替补（撞期自动顺延下一位）并发送站内通知；距开场不足或等于 60 分钟自动关闭候补、清退未替补记录并告知。
- **一周日程与站内通知（`/schedule`）**：按周一至周日展示个人已报名活动，支持切换周次、叠加预览候补中活动与已取消活动，集中查看和标记已读站内通知。
- **活动详情与发起管理（`/activities/:id`、`/organizer`、`/organizer/new`、`/organizer/:id/edit`）**：查看完整活动图文与实时报名/候补名单，发布或编辑未开始活动（内置静态封面 / 图片链接 / ≤ 200KB 本地图片），支持发起者二次确认并填原因取消活动，联动释放原报名者时间占用并通知相关成员。

## 技术栈（第 1—14 周课内范围）

- **界面与路由**：React 18（函数组件、Hooks、自定义 Hook、拆分 Context）+ React Router（常规构建用 `BrowserRouter`，GitHub Pages 构建用 `HashRouter`）
- **语言与样式**：TypeScript（`strict: true`）+ 原生 CSS3（CSS 变量、Flex、Grid、移动优先媒体查询）
- **工程与数据**：Vite + 独立 Mock API（`localStorage` 持久化 + 手写运行时类型守卫与损坏恢复）
- **规范与测试**：ESLint（`no-explicit-any`、`complexity <= 10`、`max-depth <= 3`、`noInlineConfig: true`）+ Prettier + Vitest（+ `jsdom`）+ React Profiler / DevTools

> 不引入 Redux、Zustand、Tailwind CSS、Ant Design、Axios、Zod 等课外第三方库。

## 快速开始

### 环境要求

- Node.js `^20.19.0 || ^22.13.0 || >=24.0.0`

### 安装与运行

```bash
npm ci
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
npm run build         # TypeScript 类型检查 + Vite 生产构建，默认使用同域 HTTP
npm run preview       # 仅预览静态文件，不提供 Functions 或 D1
npm run dev:shared    # 强制 HTTP 构建并运行本地 Pages Functions，首次需先 db:init
npm run build:pages   # 生成部署到 /campus-activity-demo/ 的静态产物
```

## 演示与调试说明

每个浏览器用 localStorage 保存一份演示数据。请在同一标签页切换身份，其他设备无法看到本机新增的活动。演示身份没有真实鉴权。重置会清除本浏览器中的活动改动、报名和通知。

- **演示用户切换**：支持在预设校园用户间一键切换，实时同步大厅冲突状态、一周日程与未读通知数。
- **模拟时钟与重置**：支持快进 20 分钟 / 1 小时（可直接触发 75 分钟后开场的种子活动进入 1 小时清退边界）、恢复当前时间，以及一键重置演示数据（同步复位时钟为当前真实时间）。

### 从发起管理演示两条流程

1. 柳一帆发布一场明天举办、名额为 1 的活动。切换徐楠报名，再切陈悦候补。柳一帆把上限改为 2，展开名单确认两人已报名，切回陈悦检查递补通知和日程。若明天属于下一周，先翻周。
2. 重置演示数据后，柳一帆在大厅勾选显示冲突活动，查看篮球训练与讲坛冲突。切徐楠在发起管理中取消讲坛，填写原因并确认。切回柳一帆，在一周日程查看通知和取消状态，再从大厅报名篮球训练。

### 部署与刷新

普通构建需把前端路由回退到 `index.html`。线上采用 02 文档 ADR-02 的备用方案。运行 `npm run build:pages` 后，只发布 `dist/` 内容（含 `.nojekyll`）到演示仓库根目录。该仓库与本仓库分离，推送源码不会自动更新线上版本。无需向仓库提交凭据、测试数据或个人报告。

`vite.config.ts` 为日程、管理、预置活动等入口生成静态页面，进入后转到对应的哈希路由。`/activities/1` 指向预置讲坛。新建活动使用浏览器地址栏实际生成的 `/#/activities/…` 地址，刷新仍由站点首页加载。线上已验证日程、讲坛、管理台、发布、编辑及新建活动详情的打开与刷新。

## 目录结构

```text
campus-activity-hub/
├── public/covers/         # 内置校园活动 SVG 封面图
├── src/
│   ├── types/             # TypeScript 数据与接口契约
│   ├── domain/            # 纯函数领域逻辑（冲突、报名候补、筛选、周日程、运行时校验）
│   ├── services/          # Mock API 异步封装、种子数据与 localStorage 损坏降级
│   ├── context/           # SessionContext（用户与时钟）与 StoreContext（业务共享状态）
│   ├── hooks/             # 发布和编辑共用的受控表单、校验及保存逻辑
│   ├── components/        # 公共导航、活动卡片、筛选栏、日程卡片、通知面板等组件
│   ├── pages/             # 路由页面（大厅、详情、一周日程、发起管理、发布/编辑、404）
│   └── styles/            # 原生 CSS（设计令牌、基础样式、布局与业务页面样式）
└── tests/
    ├── unit/              # Vitest 领域与组件交互测试（当前 13 组 134 条）
    └── e2e/               # Playwright 跨页流程与 React Profiler / DevTools 轨迹采集
```

## 当前进度与团队分工

| 成员       | 负责内容与分支                                                                                                                                                                                                                | 当前状态                            | 交叉审查责任                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| **柳一帆** | 工程骨架、ESLint/Prettier 规范门禁、TS 契约、领域/Mock API 持久化底座、双 Context、活动大厅筛选/防冲突、一周日程与通知及首批 86 条单测（`main`、`feature/domain-and-mock-api`、`feature/hall-and-schedule`）                  | 已完成并合入 `main`                 | 审查徐楠提交的详情页、扩容递补与自动化流程测试           |
| **徐楠**   | 活动详情页（图文、进度条、FIFO 名单、冲突与取消原因、非法 `:id` 兜底）、`StoreContext` 新建/编辑/取消动作与扩容 FIFO 递补、跨页脚本及 React Profiler 核查（`codex/xunan-activity-detail`，Codex 辅助）                        | 已合入 `main`，发布和取消流程已联调 | 审查李本灏的表单、配图、取消弹窗与部署，待复核           |
| **李本灏** | 发起管理工作台、取消二次确认与原因弹窗、发布/编辑表单（自定义 Hook + 三合一封面图 ≤ 200KB）、对应样式与组件测试、全站 a11y 五条线/375px 适配核查及线上静态部署验收（`feature/organizer-and-form`、`feature/a11y-and-deploy`） | 已合入 `main`，线上验收通过         | 核查大厅冲突开关、周日程、时钟重置与存储恢复，记录见下文 |

### 协作提交规范

1. 保持 `main` 随时可构建、可测试，新功能请先执行 `git checkout main && git pull` 后再切自己的 `feature/*` 分支开发。
2. 提交前务必本地跑通 `npm run lint`、`npm run format:check`、`npm run test` 和 `npm run build`（全部退出码 0）。
3. 本仓库启用了 ESLint `noInlineConfig: true`，禁止使用注释临时关闭规则；合并回 `main` 前需由对应组员完成交叉代码审查。

### 李本灏的实现与交叉核查（Codex 辅助，2026-12-22）

`feature/a11y-and-deploy` 从 `feature/organizer-and-form` 接续开发，包含前一分支的全部提交。2026 年 12 月 23 日已将这两个分支的工作快进合入 `main`。[查看本次合入的 7 个提交及代码差异](https://github.com/yifan7371-code/Web-final-task/compare/26ee2ce4b298346eb17218540c90fd75cda66981...350e42bc25b49e51d22a77203ff642d0c443f62c)。发起管理与取消见 `f123873`，表单与封面见 `c28b609`，组件和真实按钮流程见 `a384c45`，改期保护见 `9560c1c`，窄屏、无障碍及存储提示见 `e306b33`，部署见 `a06c94c`。

- 对照柳一帆的筛选、日程和会话逻辑，核查默认隐藏冲突、显式显示、日程跨周与已取消记录、快进和重置。发现损坏的缓存会自动恢复但页面没有告知。修正后写入无效 JSON 再刷新，页面仍可用并提示已恢复，重置后提示消失。见 `tests/e2e/accessibility.spec.ts`。
- 编辑时间也会影响既有报名者。调整摄影社时间与已报名的分享会重叠时，保存失败且原时段保留。前一场结束的同一时刻开始允许保存。见 `tests/unit/reschedule.test.ts` 和 `tests/e2e/organizer.spec.ts`。
- `npm run verify:team` 通过 ESLint、Prettier、类型检查、生产构建、134 条 Vitest 和 23 项 Playwright 检查，无跳过。覆盖发布、报名、候补递补、冲突改报、取消与通知。通过 Windows Edge 的 375、640、1360 像素视口核查 7 种页面及关键控件，另查取消和封面切换状态。视口模拟不能代替真机或读屏测试。

### 测试命令与徐楠的阶段记录

模块、实现决策和队友交接见 [徐楠模块说明](docs/xunan/README.md)。开发过程与时间仅记在本地 `.local/徐楠工作留痕.md`，不上传 GitHub。

徐楠阶段记录的 115 条 Vitest、11 项浏览器通过和 2 项待联调对应先前版本。当前集成结果见上文，两个原先依赖管理页面的流程已改用真实按钮操作。

```bash
npm run test:e2e      # 浏览器跨页流程，自动管理 Vite 服务器
npm run test:perf     # 仅性能采集
npm run verify:xunan  # 保留原有阶段核查入口
npm run verify:team   # 完整集成检查，要求跨页流程全部可用
```

原生环境需先准备 Playwright 支持的浏览器。在 WSL 中使用独立的 Windows Edge 调试实例。已安装本机 Edge 启动工具时可运行以下命令，其他机器请将地址替换为自己已启动的专用 Edge 的 CDP 地址。

```bash
node "${CODEX_HOME:-$HOME/.codex}/skills/wsl-windows-edge/scripts/edge.mjs" start
EDGE_CDP_URL=http://127.0.0.1:9334 npm run verify:team
```

本机也可在 PowerShell 设置 `$env:PLAYWRIGHT_CHANNEL='msedge'` 后使用已安装的 Edge。测试依赖仅用于开发，不引入生产 UI 库。HTML 报告位于 `playwright-report/index.html`，回放轨迹位于 `test-results/`，一键验证原始输出位于 `.local/evidence/`；这些本地文件均不上传。

[徐楠个人报告阶段稿](docs/xunan/personal-report.md)与[答辩演示步骤](docs/xunan/defense-guide.md)按实际实现整理，待联调事项见[接口交接](docs/xunan/handoff.md)。

开发服务器通过 `/?profile=1` 显式开启编程式 React Profiler；正常生产构建会移除该采集分支。开发态与 StrictMode 有额外开销，测量结果仅代表本机种子数据场景。
