# A3.3 本地复验记录

AI 在本机用虚构账号、两个独立 Edge 进程、临时 D1 和原静态版执行。没有真人或双真机验收。证据根目录为 `.local/evidence/a3-3/`，与以前的记录分开。接口约定、真实响应节选和受控复验方法见[报名交接](A3-3.md)。

## 实际结果

| 本机命令                                                        | 结果                                             | 证据                                                           |
| --------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| npm run test:enrollment                                         | 11 项通过                                        | enrollment-full.txt、samples.json                              |
| npm run test:shared                                             | 8 项通过                                         | shared-full.txt                                                |
| npm run test:auth                                               | 13 项通过，保留原 90 秒限制                      | auth-full.txt                                                  |
| npm run test:nickname                                           | 11 项通过                                        | nickname-full.txt                                              |
| npm run test:creation                                           | 10 项通过                                        | creation-full.txt                                              |
| npm run test:cover                                              | 9 项通过，按球场、星空顺序给出原指定照片         | cover-full.txt                                                 |
| npm run test:pages                                              | 1 项通过                                         | pages-full.txt                                                 |
| npm run verify:team -- --evidence-dir .local/evidence/a3-3/team | 26 个单测文件共 200 项，原版浏览器 23 项，未跳过 | verify-team.txt、team/verification-summary.json                |
| npm run lint、npm run check:functions、npm run format:check     | 通过                                             | lint-full.txt、check-functions-full.txt、format-check-full.txt |
| git diff --check                                                | 通过，另核对基线至本轮的完整差异                 | diff-check.txt                                                 |

临时库的旧表迁移和静态顺位单测已计入团队单测。示例沿用项目严格配置，使用 `node node_modules/typescript/bin/tsc -p .local/evidence/a3-3/example-tsconfig.json`，见 examples.txt。封面回归运行前根据 [A3.2 说明](A3-2.md)设置两个本机环境变量。测试保留原有运行限制，未增加自动重试。

## 场景与观察

- T04 验证旧 D1 同名预览身份不能认领。旧两条候补按原顺序得 1、2，新报名取 3。另一次回拨与同毫秒入队、退出再排取到 1～5，剩余三人按 3、4、5 转正。每次都核对有效顺位。
- T05 验证距开场 3660000 和 3600001 毫秒可入队和递补。3600000、3599999 和 3540000 毫秒清退，原正式报名保留。开场前仍可直接报空位。并发读取三次再刷新只产生一条清退通知。业务时钟跨过七天不会延长或缩短会话。
- 两人抢最后一席和最后一个候补位置各成功一人。一个账号分开登录同时报撞期活动只成功一次，前后首尾相接都可参加。同号请求并发返回 201、200、200，只有一条有效报名。退出再报后重放旧退出和迟到的原报名编号均不改变新报名。
- 摄影社空位遇到两名撞期者，写入两条跳过通知。第一人退出另一场后，读取页面前直接查库已转正，另一人为第 1 位。分别验证了队首撞期顺延、全部撞期时新人直接报名，以及一次释放涉及三个场次，先按开始时间再按编号补位，不能同时进入重叠场次。
- 14 次注入写入错误或静默跳过，报名、通知、活动和回执均未留下部分结果。恢复后按原号成功。会话在读取后、提交前失效时返回 401。双浏览器实测写入后丢包、第一次查回执也断网、保留待确认、再次核对和原号重试。跨标签换号后释放旧响应，旧报名不再显示。
- T08 约球和讲座分别验证默认无需签到与现场扫码选项。另存带图讲座后重读同一版本图片，确认人数、设置和时间。签到、完整名单、通知页面、正式发布页面和双真机留待后续联调。
- `npm run review:enrollment` 缺少授权或指定其他域名均退出。另拦截 fetch，11 组拒绝输入调用次数为零。见 review-off.txt、review-wrong.txt、no-fetch.txt。本轮没有执行公网业务写入。

## 过程中的失败和修复

1. 首次后端检查返回批量读取类型 unknown。补充返回类型后，路由复杂度 11 超过限值 10，拆出目标校验。见 backend-first.txt、backend-2.txt、backend-3.txt。
2. 本机时钟测试初始化时，旧版构造参数与两处绑定层级均被 Miniflare 5 拒绝。查本机定义改用 workers 中的 config.env。命令行 ESM 探针还影响内部线程的 require，改为普通 Node 进程跑通。见 clock-probe.txt 至 clock-probe-5.txt，精确时间正式复测见 clock-first.txt 和 enrollment-full.txt。
3. 首次并发专项 4 项通过、2 项失败。空退出没有 JSON 类型，实际拒绝为 415。保留该断言并另验带 JSON 的空对象为 400。注销空 DELETE 仍按原约定成功。另一个失败是合成 8×8 样图已整字节结束，编码器又补入 FF 00，服务端返回 422。保留拒绝断言，再用原封面专项的有效 16×16 样本核对报名后图片不变。见 race-first.txt、race-after.txt 和最终 enrollment-full.txt，未修改封面校验。
