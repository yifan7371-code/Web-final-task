# 荔园活动站

[访问正式站](https://campus-hub-yf7371.pages.dev/)　[查看场馆地图](https://campus-hub-yf7371.pages.dev/?view=map)　[我的日程](https://campus-hub-yf7371.pages.dev/schedule)

《基于 Web 的编程》期末项目，第 23 组，题目Ⅰ（完整型 Web 应用）。

在学校公文通或企业微信里看到一场活动，几天后再想找回来，往往只记得大概的时间或地点。荔园活动站让师生按时间、场馆和关键词查找站内活动，把已报名、候补和变更通知放在同一份个人日程里。活动由发起人在站内发布，目前没有接入校内身份认证或抓取学校通知。

## 怎样使用

- 访客可以浏览活动和地图，选中场馆后核对活动时间、剩余名额及候补情况。
- 注册后可以收藏、报名、主动加入候补、查看活动票或导出日历。若两人同时争最后一席，只有一人成功，另一人看到最新名额后自行选择是否候补。
- 发起人可以发布活动、上传封面、预览变更影响、取消场次、回复评论、核对名单。签到可选，启用后使用现场六位码或由发起人手动点到。
- 同一账号可以兼任参加者和发起人。只有本场发起人可管理该场名单、变更安排和撤销签到。

## 从源码运行

使用 Node.js 24 或 22.19 以上的 22.x 版本及 npm。首次启动在仓库根目录依次执行以下命令。

```sh
npm ci
npm run db:init
npm run dev
```

打开 [本机站点](http://127.0.0.1:8788/)。`db:init` 在本地应用 0001 至 0009 迁移，加入两场供测试的活动，不会写入线上库。已有本地库可以直接执行 `npm run dev`，启动时自动检查迁移。修改前端后重新运行该命令构建页面。若只需空库，首次启动也可略过 `db:init`。

`npm run build` 执行前端类型检查并生成 `dist/`。应用使用同源的 `/api` 接口，单独打开 HTML 不能运行账号和报名业务。前端标题可按 [.env.example](.env.example) 设置。使用仓库中的 [Wrangler 配置](wrangler.jsonc) 做本地验证即可，部署时由 Cloudflare Pages 配置独立的 D1 绑定 `DB`。请勿将密钥、会话或生产数据写进仓库。

## 验证

请先安装 Playwright 的 Chromium 浏览器，也可以设置 `PLAYWRIGHT_CHANNEL=msedge` 使用已安装的 Edge。下列命令使用本地测试数据，浏览器专项请依次执行。

```sh
npx playwright install chromium
npm run verify:team
npm run test:shared
npm run test:auth
npm run test:nickname
npm run test:creation
npm run test:cover
npm run test:enrollment
npm run test:organizer
```

- `verify:team` 依次运行 ESLint、Prettier、Vitest、前后端类型检查、Vite 构建和校园端到端场景。有失败、跳过或缺失浏览器报告时，团队验收不会通过。结果写入 `.local/evidence/`。
- `npm test` 只跑单元及组件测试。`npm run test:campus` 单独复跑校园场景，包括 [两人争最后一席](tests/campus/capacity.spec.ts)、[封面中断与换场](tests/campus/host.spec.ts)、[评论与签到](tests/campus/participant.spec.ts)。
- `test:shared` 检查访客查询、详情和子页面。`test:enrollment` 已包含 `test:participant` 场景。同一用例复跑只计一次。
- 封面专项默认使用项目内的两张分类照片。自选测试照片时请在本地同时指定 COVER_SPORT 和 COVER_SKY 两个 JPEG 路径，无须提交原图。
- [本轮复测记录](docs/verification.md) 列出执行环境、用例数和异常处置。

## 系统与接口

浏览器使用 React 18、TypeScript 5 和 React Router 7。页面调用 [统一请求层](src/services/httpApi.ts)，同域请求进入 [Pages Functions](functions/api/%5B%5Bpath%5D%5D.ts)。服务端检查当前会话、资源归属、活动版本及业务规则，再在 D1 中写入。项目按北京时间展示时间。

| 模块             | 接口示例                                                                                 | 技术说明                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 公开查询和账号   | `GET /api/activities`、`POST /api/session`                                               | [查询](docs/liuyifan/A1.md)、[账号](docs/liuyifan/A2.md)                                       |
| 发布和图片       | `POST /api/activities`、`PUT /api/activities/:id/cover`                                  | [创建回执](docs/liuyifan/A3-1.md)、[封面回执](docs/liuyifan/A3-2.md)                           |
| 报名和发起管理   | `POST /api/activities/:id/enrollments`、`GET /api/activities/:id/roster`                 | [名额与候补](docs/liuyifan/A3-3.md)、[管理](docs/liuyifan/A3-4.md)                             |
| 日程、通知和签到 | `GET /api/me/schedule`、`PATCH /api/me/notices/:id`、`POST /api/activities/:id/checkins` | [接口交接](docs/liuyifan/R1-light-extensions.md)                                               |
| 评论与发起人回复 | `POST /api/activities/:id/comments`                                                      | [评论实现](functions/_shared/commentsHttp.ts)及[回复迁移](migrations/0009_comment_replies.sql) |

成功返回 `{ok: true, data}`，失败返回 `{ok: false, code, error}`。报名携带 `requestId`、`expectedRev` 和 `operation`。版本过期后重读状态，网络中断时按原请求编号核对回执。评论传入 `content`，本场发起人的回复还要带原评论的 `parentId`。

## 团队与版本

| 成员   | 主要工作                                                 |
| ------ | -------------------------------------------------------- |
| 柳一帆 | 账号与个人中心、周表和通知、同源接口、D1、版本集成与部署 |
| 徐楠   | 详情、报名与候补、活动票、评论、填码签到与跨页验证       |
| 李本灏 | 大厅、地图、收藏、发起管理、封面、现场管理与无障碍验证   |

`main` 只提供正式站入口。早期在单个浏览器中验证的版本可从 [初版提交](https://github.com/yifan7371-code/Web-final-task/commit/80d494c018408df8c8684e7169b97db835062708) 追溯。多人共享的业务代码来自 [集成提交](https://github.com/yifan7371-code/Web-final-task/commit/e0b54e77c3c10bef6b200ac3055eca522db6be3f)。分阶段交接文档保留了当时的环境和测试条件，当前启动步骤以本页为准。

[校园照片与分类封面来源](docs/校园照片来源.md)
