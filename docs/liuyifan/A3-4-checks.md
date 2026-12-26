# A3.4 实现和复验依据

## 第一轮返工

基线 `e6ccf67`。本次仅修正取消提示、响应检查和管理读取顺序，没有新迁移，也未修改路由或业务写入。证据目录为 `.local/evidence/a3-4-r1/`，下方另保留首版记录。

### 怎样区分这三件事

1. **真实页面。** 建立容量 2、候补上限 1 的场次，2 人正式报名、1 人候补，再由发起人取消。在 375 和 1360 像素下，访客、发起人、原正式和原候补分别查看大厅和详情并刷新。修前 32 次取消后检查都显示余位，16 次详情检查还有报名按钮。修后 32 次均显示“报名已停止”，余位提示和报名按钮均为 0 次。开放场次仍核对人数、余位、本人状态和顺位。
2. **本机模拟矛盾数据。** 从真实本地 D1 读取，浏览器仅替换几个字段。修前登录或访客列表与详情共 12 组没有拒绝旧占位。管理示例也接受了 4 组错误预览和开放名单中的取消历史。修后全部拒绝，原本已拦截的 2 组取消名单混入有效记录也继续拒绝。恢复真实响应后能重新读取，模拟前后业务表逐项一致。真实取消接口未返回这些错误数据。
3. **真实回包延迟。** 先取得旧名单和预览，暂扣响应，实际编辑或取消并读到新版后再交付原文。修前已见第 4 版仍能收到第 3 版，取消后已见第 5 版仍能收到第 4 版。修后旧读取均被忽略。分别核对仅保存、仅查回执、冲突后刷新、名单和预览交错的情况。重复同版读取还用改昵称验证旧名单不回显。同版名单与预览可并行，旧回执重放成功也不会倒退版本。

`a693a1d` 先提交修前测试，`163be4b` 修正显示与状态校验，`562d145` 处理迟到读取并实测 `displayCurrent`。初次两场同名导致测试定位不唯一，改用不同测试标题。一次按多个名称筛选的命令被 Windows 拆开，改为按文件运行。两份原始记录为 `cancel-before.txt` 和 `revision-before.txt`。自动生成的报错页面快照已遮去虚构昵称、账号名与编号，保留断言输出。

### 如何复验

- 在上述修前测试提交与修后版本分别执行 `npm run test:organizer -- cancelled.spec revision.spec`。同样 6 组从失败到通过，见 `repro-before.txt` 和 `repro-after.txt`。后续增加了单独一组实际调用显示函数和冲突晚到的验证。
- `node node_modules/vitest/vitest.mjs run tests/unit/organizer.test.ts tests/unit/enrollment-replies.test.mjs` 从 3 失败、9 通过变为 12 通过，见 `unit-before.txt` 和 `unit-after.txt`。覆盖旧历史省略结束前身份、明确空值、已清退、已退出、重名、访客和撞期仍有空位的合法组合。单测包含在团队结果中。
- `npm run test:organizer` 共 27 项通过，见 `organizer-1.txt`。编号 `roster`、`cancel`、`enrollments` 和 `cover` 都经真实创建和原号查询，返回本人活动。其他账号查询 404，访客 401。既有权限、变更提醒、时钟、迁移、失败回滚和跨标签换号继续验证。
- `node node_modules/typescript/bin/tsc -p .local/evidence/a3-4-r1/example-tsconfig.json` 按下方相同配置严格编译示例。`npm run review:organizer` 缺授权或域名错误均在联网前退出。拦截 11 组无效输入，fetch 调用为 0。见 `example-1.txt`、`review-no-args.txt`、`review-wrong-domain.txt` 和 `review-no-fetch.txt`。未部署、未向测试站写入。

### 返工后全量回归

- 依次运行 `npm run test:enrollment`、`npm run test:creation`、`npm run test:cover`、`npm run test:auth`、`npm run test:nickname`、`npm run test:shared`、`npm run test:pages`，分别通过 15、10、9、13、11、8、1 项。球场和星空仍用原实拍文件参数。对应记录在本轮目录中，按专项名加 `-1.txt` 查找。
- `npm run lint`、`npm run check:functions`、`npm run format:check`、`git diff --check` 分别见 `lint-2.txt`、`backend-1.txt`、`format-final.txt` 和 `diff-final.txt`。
- `npm run verify:team -- --evidence-dir .local/evidence/a3-4-r1/team` 通过 212 项单测、23 项浏览器测试，零跳过。原始结果见 `team/unit.txt`、`team/verification-summary.json` 和 `verify-team.txt`。本次没有改动原有超时、重试或验收门槛。

## 保存一次改动时发生什么

- 从 `0006` 升级到 `0007_activity_management.sql`。活动增加取消时间及原因，报名增加结束前的身份。旧数据没有记录这项时保留空值。原有通知先逐列复制再恢复，沿用原三种队列通知的去重方式。`activity_changed` 另按本次请求编号与参加者去重，保留 `before_event` 和 `after_event` 两组时间、地点。连续两次换地点是两次独立事件。
- 发起人和参加者共用 `enrollment_epoch`。读取活动、有效报名、会话和原回执后先认本人同场同内容的成功记录，再判断版本。用原数据空间版本做条件写入，提交时再次核实会话有效期、账号版本、发起人、活动状态和版本。另一场有新报名也必须重算日程。争用超过现有重算次数就返回待确认。
- 修改内容只允许白名单字段。`organizer_commits` 和 `enrollment_commits` 在一次 D1 写语句内完成修改、报名状态、跨场版本、通知和回执。每一步核对实际行数及提交标记，失败时整笔撤销。管理回执与报名回执共用 `enrollment_results`，接口区分操作和本人身份。创建、封面、报名和管理共用 `activity_requests` 的编号约束。
- 先按原时间排除已经到期的候补，再选本次正式和候补收件人。改期或换地点时，同一次操作每人一条变更通知。随后按新时间立即清退，按开场时间、活动编号、候补序号跨场复查，每转正一人就更新日程。被跳过、转正或被清退的同学仍分别收到对应事件。取消只通知当时有效的参加者。退出者与预览身份不收新通知。
- 原样保存按一次确认推进当前活动版本并保留回执，不产生变更提醒。仅换图走独立版本，上传时核对是否仍可编辑。旧图上传回执仍可查，取消和开始后不能换新图。当前活动版本每次管理写入只加一，跨场递补涉及的其他活动也分别更新。
- 真实冲突只读最新详情。格式矛盾、丢包或服务端不能确认时，封装只查一次原号，附带规范化命令的 SHA-256 摘要 `X-Management-Content` 核对原草稿。身份仍取同源会话，摘要不参与授权。名单、管理回执均为私有且禁止缓存。

## 首版本机实际结果

证据保存在 `.local/evidence/a3-4/`，不进 Git。临时库由 Playwright 启动，调时只在独立 Miniflare D1 测试进程传入。浏览器采用 Edge，证据不保存请求正文、账号凭据或原始名单。

| 检查                                                                    | 通过结果                                            | 记录                                                                                   |
| ----------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run test:organizer`                                                | 20 项，含 11 项接口、3 项浏览器、6 项隔离 D1        | `organizer-route.txt`                                                                  |
| `npm run test:enrollment`、`npm run test:creation`                      | 15、10 项                                           | `enrollment-route.txt`、`creation-route.txt`                                           |
| `npm run test:cover`                                                    | 9 项，按 [A3.2](./A3-2.md) 输入球场、星空两张实拍图 | `cover-route.txt`                                                                      |
| `npm run test:auth`、`npm run test:nickname`                            | 13、11 项                                           | `auth-route.txt`、`nickname-route.txt`                                                 |
| `npm run test:shared`、`npm run test:pages`                             | 8、1 项                                             | `shared-route.txt`、`pages-route.txt`                                                  |
| `npm run verify:team -- --evidence-dir .local/evidence/a3-4/team-route` | 28 份单测文件共 209 项，浏览器 23 项，未跳过        | `team-route/verification-summary.json`、`team-route/unit.txt`、`verify-team-route.txt` |

`npm run lint`、`npm run check:functions`、`npm run format:check`、`git diff --check` 单独执行，分别见 `lint-route.txt`、`backend-route.txt`、`format-route.txt`、`diff-route.txt`。示例严格编译继承项目路径别名和严格模式。浏览器测试直接打包并运行交接示例。

```json
{
  "extends": "../../../tsconfig.json",
  "include": ["../../../docs/liuyifan/A3-4.examples.ts"]
}
```

把配置存到 `.local/evidence/a3-4/example-tsconfig.json`，执行 `node node_modules/typescript/bin/tsc -p .local/evidence/a3-4/example-tsconfig.json`。结果见 `example-route.txt`。

## 失败与复测

初次后端检查和两次 lint 都发现函数复杂度超过项目上限。拆出成功状态、回执校验、字段解析、标签展示和错误分类，保留原 10 分限制。原始记录为 `backend-1.txt`、`lint-1.txt`、`lint-2.txt`。拆分后通过，见 `backend-3.txt`、`lint-3.txt`。原 PATCH 尚未接通时的 405 已改验真实访客 401，另保留 PUT 405 和 Allow 检查。

第一次双场接口试跑、10 项接口、5 项时钟及初次合跑分别见 `smoke-1.txt`、`api-1.txt`、`clock-1.txt`、`organizer-1.txt`。随后把跨标签换号的迟到名单改成含一名真实虚构参加者的响应，增加另一场在提交前刚报名的用例。这 19 项最初通过的记录见 `organizer-2.txt`。

随后自查发现，原先合法的发布编号可能正好叫 `roster` 或 `cancel`。在本机实际创建成功后，按原号查回执分别得到 404 和 405，见 `receipt-before.txt`。先匹配固定的发布回执路径后，两项都返回 200 且指向原活动。新增这个回归用例后共 20 项，见 `organizer-route.txt`。初次回归输出保留在 `*-1.txt`，路由修正后分别用 `-- --output=.local/evidence/a3-4/route-专项名` 另存测试产物。早先的公共样例和截图见 `before-route-fix/`。

## 实际复验场景

- 空库正常迁移。已有 0006 库升级后，4 个账号、4 条会话、1 场活动、1 份封面、4 条报名历史、6 条请求、4 条结果、1 条原通知和全局版本逐列一致。旧昵称与预览记录分别显示。
- 正式与候补上限低于现有人数均拒绝。改期允许首尾相接，重叠 1 毫秒会拒绝。读取名单后另一场刚完成报名时，原场版本没有增加也能拦截新冲突。
- 同毫秒与回拨下退队再排，队号 2、3 先转正，4 成为第 1 位。解除撞期后在 GET 前查库，两场有空位只补入较早一场。距截止还有 1 毫秒可递补，正好截止和过后 1 毫秒立即清退。扩容、改期都包含 61、60、59 分钟对照。
- 两次改地点及一次同时改期换地点，2 名有效参加者各收到 3 条变更和 1 条取消。退出者 0 条。另验改期中清退、跳过、转正，原样保存、仅换封面和重复提交均未多发。
- 编辑、报名、退出和取消争同一版，各组均只有一个成功。10 个写入位置各注入报错和忽略，直接比较失败前后业务表，恢复后原号重试成功。测试注入只作用于临时库。
- Edge 模拟丢失成功响应、错误版本、异常 409 和回执离线。真实接口已保存时只写一次，模拟未写入且回执不存在时保留待确认，真实冲突只重读。两进程分别以 1280 和 375 像素查看约球和讲座，刷新大厅与详情后变动一致。另一标签退出换号后旧名单不再回显。上述异常由本机模拟，未在公网复现。

## 交接方受控验收

只有交接方确认已把本次代码和 0007 迁移用于独立测试库后才执行。默认关闭，仅接受下面的精确 HTTPS 源或其前面带 8 位小写十六进制版本号的固定域名。禁止重定向。`X-Campus-Check: review-a3` 只用于观察。

```sh
npm run review:organizer -- --allow-test-write https://campus-hub-yf7371-test.pages.dev
```

脚本只以本轮新建的 3 个虚构账号操作两场标题含“发起管理联调 A3.4”的活动。完整运行后两场都已取消，活动版本各为 6，正式和候补人数均为零。各保留 2 条参加历史、1 条创建、2 条参加、2 条编辑和 1 条取消回执，各有 4 条变更、1 条递补和 2 条取消通知。账号和历史保留，成功结束会退出登录。可在测试库按本次两场编号分别核对数量，不导出用户资料。失败中止可能只留下已执行的部分，先核对再决定是否重跑。

开发窗口仅在本机执行同一套业务步骤。无参数被拒绝，另验错误域名，拦截 11 组不合规参数，联网次数为零，见 `review-no-args.txt`、`review-wrong-domain.txt` 和 `review-no-fetch.txt`。公网迁移、实际部署、双真机、真人评审、队友页面与 A5 免费环境持续预算均待验证。
