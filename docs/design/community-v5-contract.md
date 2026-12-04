# 社区三模块契约（闲置出租 / 社区活动 / 邻居达人）

写于 2026-12-04，对应原型 `社区模块原型/ai_v5_1.html`（v5）。
目标：**每一条都是真跑通**——报名真的占名额、求助真的能被别人看到并接单、达人预约真的占档期。

## 一、先看现在有什么（能复用的）

| 已有 | 位置 | 能干什么 |
|---|---|---|
| 邻里社区帖子 | `models/community.py` 的 `CommunityPost` | 发帖、图片、话题、评论、点赞、收藏、举报 |
| **求助单** | `CommunityHelpOffer` + `rules/community.py` 的 `HELP_KINDS / HELP_STATUS / HELP_FLOW` | **已经是"发请求 → 别人接单"的完整状态机** |
| 私信 | `CommunityMessage` | 接单后双方沟通 |
| 通知 | `services/notify.py` | 站内信（微信模板消息依赖 A3-03，未做） |
| 积分 | `CommunityPointLog` | 发帖/助人加积分，激励供给 |
| 商户/周边好店 | `models/nearby.py` | 周边商户作为活动主办方 |

**结论：三块里"邻居达人"和"闲置出租的求借"可以长在求助单上，不需要从零造。**

## 二、三块各自的契约

### 1. 社区活动

**状态机**

```
draft → published → (full) → ended
            └→ cancelled
```

| 状态 | 含义 |
|---|---|
| `draft` | 主办方在填，别人看不到 |
| `published` | 已发布，可报名 |
| `full` | 名额满，可候补 |
| `cancelled` | 主办方取消，已报名自动退位并通知 |
| `ended` | 结束后归档（定时任务按 `ends_at` 推进） |

**报名规则（必须真占名额）**

- 一个居民对同一活动只能有一条有效报名（`unique(event_id, resident_id)` 去掉已取消的）
- 占名额用**原子更新**：`update event set joined = joined + 1 where id = :id and joined < capacity`，受影响行数为 0 就是满了
- 取消报名把 `joined` 减回去，同时**通知候补第一位**
- 候补按报名时间排队，有名额时按顺序转正（定时任务或取消时即时处理）

**主办方三类**（对应 v5）：`property`（物业）、`committee`（居委会/社区办）、`merchant`（周边商户）。**没有"官方"**——谁办的写谁。

### 2. 闲置出租

v5 分两档，**第一档和第二阶段差别很大，必须分开建模**：

| 档 | 内容 | 交易形态 | 一期做不做 |
|---|---|---|---|
| 第一档 | 房屋、车位 | 合约（月租、押一付三、产权核验） | **不做**，涉及合同与资质 |
| 第二档 | 闲置物品、适老应急 | 短借（按天/按次） | **做** |

**第二档状态机**

```
available → requested → agreed → borrowed → returned
                              └→ cancelled
```

- `requested`：借用人发起，**出借人可见并收到站内信**
- `agreed`：出借人同意，约定时间地点
- `borrowed` / `returned`：线下交接后双方各点一次
- **一期不收押金、不做资金托管**（见第四节）

**适老应急**走**求借**而不是租：`CommunityHelpOffer` 加一种 `kind=borrow`，轮椅、爬楼机这类。

### 3. 邻居达人

**服务项**：`talent(id, resident_id, skills[], price_fen, price_unit, service_area, accepts_home, status)`
**档期**：`talent_slot(id, talent_id, start_at, end_at, state)` —— `free / held / booked`

**预约状态机**

```
requested → accepted → done
        └→ declined / cancelled / no_show
```

- 预约必须**锁档期**：`update talent_slot set state='held' where id=:id and state='free'`，抢不到就报"该时段已被约"
- `held` 超过 30 分钟未确认由定时任务释放（复用 `jobs.every`）
- 完成后双方评价，评价进 `service_count` 与评分

**资质**：`电工证 / 教师资格证 / 健康证` 只做**上传+人工审核**，一期不做自动核验。

## 三、接口清单（全部要真写库）

```
# 活动
POST   /api/community/events                      创建（draft/publish）
GET    /api/community/events?kind=&before=        列表（分页，按开始时间）
GET    /api/community/events/{id}                 详情
POST   /api/community/events/{id}/signup          报名（原子占位）
DELETE /api/community/events/{id}/signup          取消（释放名额+通知候补）
POST   /api/community/events/{id}/waitlist        候补
GET    /api/community/events/{id}/signups         主办方看名单
POST   /api/community/events/{id}/checkin         核销（主办方扫码/输码）

# 闲置
POST   /api/community/items                       发布
GET    /api/community/items?cat=&sort=            列表
POST   /api/community/items/{id}/request          申请借（通知出借人）
POST   /api/community/items/{id}/orders/{oid}/agree|reject|borrow|return

# 达人
POST   /api/community/talents/apply               申请成为达人（待审核）
GET    /api/community/talents?skill=              列表
GET    /api/community/talents/{id}/slots          档期
POST   /api/community/talents/{id}/book            预约（锁档期）
POST   /api/community/talents/{id}/orders/{oid}/accept|decline|done
```

## 四、一期明确不做（写清楚，避免半成品）

| 不做 | 原因 | 替代 |
|---|---|---|
| 押金、资金托管 | 支付是 mock；涉资金要牌照与对账 | 线下一手交钱一手交货，平台只记录 |
| 芝麻分/微信支付分免押 | 需要第三方接入与商户资质 | 展示"已实名 + 邻里认证"，不承诺免押 |
| 产权核验、合同签署 | 法律效力问题 | 第一档房屋/车位整体不做 |
| 微信模板消息 | 公众号授权（A3-03）未做 | 站内信（已有），进 App 可见红点 |
| 实时推送 | 无 WebSocket 基建 | 列表轮询（现有 `useLoad` 模式，10 秒一次） |

## 五、并发与一致性（这几条不写清楚一定出 bug）

1. **报名超额**：必须用 `update ... where joined < capacity` 的原子写，不能先查后写
2. **重复报名**：`unique(event_id, resident_id, active)`，用部分索引或应用层判重 + 唯一约束兜底
3. **接单抢单**：求助单接单必须 `update ... where status='open'`，只有一个能成功
4. **档期抢占**：同上，`where state='free'`
5. **通知不阻塞主流程**：通知失败只记日志，不回滚业务（已有 `notify.send` 的行为）

## 六、验收标准（可跑通的 e2e）

每条都要写成测试，跑不过就不算"真跑通"：

| # | 场景 | 断言 |
|---|---|---|
| 1 | A 发活动 → B 报名 | B 的报名记录存在；`joined` +1；A 收到站内信 |
| 2 | 名额满后再报名 | 返回 409 `event_full`；`joined` 不变 |
| 3 | B 取消报名 | `joined` −1；候补第一位收到"有名额了"站内信 |
| 4 | A 发闲置 → B 申请 | A 的列表里出现该申请；A 收到站内信 |
| 5 | 同一件物品两人同时申请 | 只有一个成功，另一个 409 |
| 6 | B 发求助 → C 接单 | 单子状态 `open → taken`；B 收到通知；第二次接单 409 |
| 7 | A 约达人某时段，B 同时约同一时段 | 一个成功，另一个 400 `slot_taken` |
| 8 | 预约 30 分钟未确认 | 定时任务释放档期，双方收到通知 |

## 七、实施顺序

1. **规则双写**：`app/rules/community.py` 加 `EVENT_STATUS / ITEM_STATUS / TALENT_SLOT_STATE`，`docs/rules/community.md` 同步，`tests/test_rules_community.py` 比对
2. **迁移**：event / event_signup / idle_item / rent_order / talent / talent_slot / talent_order
3. **活动**（先做，纯内部、无钱）：完整 e2e + 测试 1–3
4. **闲置 + 达人**：复用求助单与档期锁，测试 4–8
5. **前端**：按 v5 的三个 Tab 接真实接口
