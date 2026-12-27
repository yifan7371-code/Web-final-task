# R1 轻量接口交接

基线 `d8e917c`，本地 D1 按顺序应用 0001～0008。下表路径均以 `/api` 开头，A 代表 `/activities/:id`，其中 id 为活动编号。时间均为 Unix 毫秒。成功为 200（发表评论为 201），响应 `{ok:true,data}`。失败为 `{ok:false,code,error}`。读写均不缓存。

写入使用同源 Session Cookie、浏览器正常提供的 Origin 与同源 Fetch Metadata，按表发送 JSON，空对象也带 `Content-Type: application/json`。删除收藏、删除评论与撤销签到的 DELETE 均应显式发送 JSON 空对象 `{}`。真正没有正文流的请求可能被接受，经过 HTTP 转换后可能带空流并因缺少 JSON 类型返回 415。禁止额外字段、查询参数、自报身份或时间。通用错误有 400 INVALID_INPUT、401 LOGIN_REQUIRED、403 ORIGIN_DENIED、404 ACTIVITY_NOT_FOUND、405 METHOD_NOT_ALLOWED、415 JSON_REQUIRED 和 503 SERVICE_UNAVAILABLE。未知路径返回 404 API_NOT_FOUND。写入遇到网络中断或 503 先重新读取，尤其不要盲目重发评论或刷新签到码。

## 柳一帆与李本灏 · 收藏、日程与通知

| 方法和路径               | 身份与请求体 | data 与边界                                                             |
| ------------------------ | ------------ | ----------------------------------------------------------------------- |
| GET /me/bookmarks        | 登录         | 去重活动编号 `string[]`                                                 |
| PUT /me/bookmarks/:id    | 登录，`{}`   | `{activityId,bookmarked:true}`，重复添加幂等                            |
| DELETE /me/bookmarks/:id | 登录，`{}`   | `{activityId,bookmarked:false}`，未收藏也成功。增删不存在的活动均为 404 |
| GET /me/schedule         | 登录         | `{today,items}`，含本人真实报名历史                                     |
| GET /me/notices          | 登录         | `{items,unreadCount}`，新通知在前                                       |
| PATCH /me/notices/:id    | 登录，`{}`   | 返回更新后的列表与未读数，未知或他人通知返回 404 NOTICE_NOT_FOUND       |
| PATCH /me/notices        | 登录，`{}`   | 将当时全部本人通知标为已读，返回同上。两种已读都保留首次 readAt         |

日程项含 `id,title,startTime,endTime,location,checkInEnabled,enrollmentId,status,position,cancelReason,checkedInAt`。id 是活动编号，用 enrollmentId 区分同场多次报名。`enrolled` 占用时段，`waitlisted` 仅显示全场当前顺位（从 1 开始，其余状态为 null）。`cancelled_by_activity` 灰态显示取消原因。`withdrawn` 和 `waitlist_expired` 仅作历史，退出前的签到时间只属于原报名。非正式报名均不计入冲突。候补在开场前恰好 60 分钟起清退。

通知项含 `id,activityId,kind,message,createdAt,read,readAt`。未读的 readAt 是 null。id 是三列主键序列化后的 SHA-256 十六进制摘要，按原值传入路径。单条标记在本人范围内比对三列，不能按活动合并。类型为 `waitlist_promoted`、`waitlist_expired_1h`、`waitlist_skipped_conflict`、`activity_changed`（另有 before 和 after，各含 startTime、endTime、location）和 `activity_cancelled`（另有 cancelReason）。

## 徐楠 · 独立评论

| 方法和路径             | 身份与请求体           | data 与边界                                                                                                    |
| ---------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| GET A/comments         | 公开                   | 评论数组，时间从早到晚，同毫秒按编号排序                                                                       |
| POST A/comments        | 登录，`{content}`      | 201，返回新评论。首尾 trim 后按 Unicode 码点计 1～300 字，保留内部换行。拒绝纯不可见内容、空字符和无效代理码点 |
| DELETE A/comments/:cid | 作者或本场发起人，`{}` | `{id,deleted:true}`，无权 403 COMMENT_FORBIDDEN，错场或已删除 404 COMMENT_NOT_FOUND                            |

评论为 `{id,activityId,nickname,content,createdAt,isOrganizer,canDelete}`。昵称为发表时快照，canDelete 随会话变化。React 直接渲染文本，禁止注入 HTML。单独处理加载、重试和取消请求，评论故障不影响主详情。

## 徐楠与李本灏 · 到场核验

| 方法和路径             | 身份与请求体                                 | data 与边界                                                                                                                                    |
| ---------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| POST A/checkin-code    | 本场发起人，`{}`                             | `{activityId,checkinCode,updatedAt}`。生成即开放，刷新立即替换当前码                                                                           |
| GET A/checkins         | 本场发起人                                   | `{activityId,today,status,endTime,checkinCode,updatedAt,enrolled,checkedIn,items}`。未生成时码和更新时间均为 null，结束或取消后只读且码为 null |
| POST A/checkins        | 正式报名者，`{method:"code",code}`           | 本人到场项。code 为六位 ASCII 数字字符串，保留前导零                                                                                           |
| POST A/checkins        | 本场发起人，`{method:"manual",enrollmentId}` | 到场项。无需先生成码                                                                                                                           |
| DELETE A/checkins/:eid | 本场发起人，`{}`                             | eid 即 enrollmentId，返回 `{enrollmentId,checkedIn:false}`。当前正式报名重复撤销也成功                                                         |

到场项只有 `enrollmentId,checkedInAt,method`，按 enrollmentId 关联原 `GET A/roster`，原名单及守卫不变。两种签到并发或重复时返回首次时间和方式，撤销后可重新签到。详情页重入从本人日程中同场 enrolled 项恢复 checkedInAt。仅发起人生成或查询可得码。已有有效签到时改起止时间返回 409 ACTIVE_CHECKINS，换地点仍按原规则，撤销最后一条或该人退出后重新判断。

仅开启签到的活动可用。关闭为 400 CHECKIN_DISABLED，未生成或错码分别为 400 CODE_NOT_READY、CODE_INCORRECT。非本场发起人或目标非当前正式报名分别为 403 ORGANIZER_REQUIRED、ENROLLMENT_REQUIRED。取消或结束后写入为 409 ACTIVITY_CANCELLED、ACTIVITY_ENDED。每账号每场首次错码起 300 秒内累计 5 次后，后续填码一律 429 CHECKIN_LIMIT，到期恢复，刷新码不重置。手动点到独立。

## 集成提示

`95e5199` 的收藏契约一致。B2 仍从公开活动投影日程，Inbox 为可选适配器。R2 应保留现有贡献，接入本人日程，区分历史，适配列表与未读数，切号取消旧请求。B3 票码和旧管理页的扫码、提前时窗、summary 预检、按签到记录号撤销均不属于本接口。管理侧应改用独立 checkins 查询及报名编号，参与侧改用数字码。原前端拦截测试只验证页面行为。

本地回归依次执行 `npm run test`、`npm run test:enrollment`、`npm run test:organizer`。新增用例分别在 tests/unit/light-extensions.test.mjs、tests/enrollment/light-extensions.spec.mjs 和 tests/organizer/light-upgrade.spec.mjs。前者含内存 SQLite，后两者分别覆盖本地 HTTP 与独立 Miniflare D1。
