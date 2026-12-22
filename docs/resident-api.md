# 居民端接口约定

居民端（`web/resident/`）调中台的接口约定：通用规则、错误码、接口清单、每个接口的请求与返回示例（计划表 A3-07～A3-09）。
接口还没做的按这里的约定做；做的时候要改返回字段，先改这份文档、两人同意再写代码，和 MCP 工具文档一样（CLAUDE.md 第 4 节）。
`backend/tests/test_resident_api_doc.py` 检查：清单里标「已有」的接口中台真有、标「待做」的还没有（做好了要把状态改成「已有」）；每个接口都有一个成功、一个失败示例；失败示例的错误码和状态码对得上；错误码表和 `backend/app/errors.py` 一致；用居民令牌的服务都列在「已有的服务接口」里。

## 通用约定

- **地址**：居民端核心接口（登录、绑定、上传、对话、工单、评价、通知活动）统一放在 `/api/resident/` 下；各服务自己的接口在 `/api/<服务>/` 下（见「已有的服务接口」），不再搬。
- **身份**：请求头 `Authorization: Bearer <居民令牌>`。令牌由 `POST /api/resident/auth/wechat` 或 `POST /api/resident/bind` 签发（A3-05），里面有居民和房屋；儿童模式换成儿童令牌（D-207）。居民的编号不放在参数里，中台从令牌取。
- **时间**：一律 ISO 8601 带时区（中台输出北京时间 `+08:00`）；只有日期的写 `YYYY-MM-DD`，按北京时间。
- **金额**：整数，单位分，字段名带 `_fen`。
- **分页**：按时间倒序翻的用游标：请求带 `before`（上一页最后一条的 id），返回 `next`（下一页的 `before`，没有更多是 null）；要显示总数的用 `page`、`size`，返回 `total`。
- **防重复提交**：会建东西的（报修、下单）请求体带 `idempotency_key`，同一个键返回同一个结果。
- **没有正文的成功**：删除、标已读这类返回 `204`。
- **照片**：先走两步上传拿 `file_id`（D-100，`docs/storage.md`），业务接口只收 `file_id`；返回的图片地址是会过期的临时链接，不要存。

## 错误码

出错时状态码照 HTTP 语义，正文统一是：

```json
{
  "code": "not_found",
  "message": "没有这张工单",
  "detail": "没有这张工单"
}
```

- `code` 给程序判断用，`message` 是页面直接显示的中文提示。`detail` 通常是字符串或字段校验错误列表，`pilot_not_open` 携带楼栋的服务时段与值班电话。
- 中台接口照常 `raise HTTPException(状态码, "中文提示")`，由 `backend/app/errors.py` 统一包成上面的样子；字段校验没过（422）的提示由它翻成中文（如「缺少 phone」「description 太长了，最多 200 个字」）。没写提示的用下表的默认提示。

| 状态码 | 错误码 | 什么时候用 | 默认提示 |
|---|---|---|---|
| 400 | invalid_argument | 参数不合规则：超出范围、状态不允许这样操作 | 请求有误 |
| 401 | unauthorized | 没登录、令牌过期或无效，要重新登录 | 请先登录 |
| 403 | forbidden | 登录了但没有权限；还没绑定房屋用 not_bound | 没有权限 |
| 404 | not_found | 没有这条记录，或者看不了（看不了的和不存在一样返回） | 没有找到 |
| 405 | method_not_allowed | 接口不支持这个请求方法 | 请求方式不对 |
| 409 | conflict | 和现有数据冲突：重复提交、名额满了、已经处理过 | 操作冲突，请刷新后再试 |
| 410 | gone | 之前的访问已永久失效 | 该链接已失效 |
| 413 | too_large | 上传的文件或内容太大 | 内容太大了 |
| 415 | unsupported_type | 文件类型不支持 | 文件类型不支持 |
| 422 | invalid_argument | 字段校验没过：少填、类型不对、超长 | 填写的内容有误 |
| 423 | locked | 证件箱需要解锁后才能操作 | 请先解锁机密证件箱 |
| 429 | too_many_requests | 太频繁：验证码冷却、催单限频 | 操作太频繁，请稍后再试 |
| 500 | server_error | 中台自己出错 | 服务暂时出了点问题，请稍后再试 |
| 502 | upstream_error | 调用的外部服务（模型、存储、短信）出错 | 服务暂时出了点问题，请稍后再试 |
| 503 | unavailable | 功能暂时不能用（没配密钥、维护中） | 服务暂时不能用，请稍后再试 |

要单独区分的业务错误码（用 `errors.Fail(状态码, 提示, code=...)`）：

| 错误码 | 状态码 | 什么时候用 | 默认提示 |
|---|---|---|---|
| points_confirm | 428 | 使用 AI 前须确认价格 | 请确认积分费用 |
| points_low | 402 | 居民积分不足 | 可用积分不足 |
| not_bound | 403 | 居民还没绑定房屋，要先去绑定 | 请先绑定房屋 |
| pilot_not_open | 403 | 家庭守护或家庭私档在当前楼栋未开放 | 本楼栋暂未开放家庭守护试点 |
| vault_passcode_incorrect | 403 | 机密证件箱二次口令不正确 | 二次口令不正确 |
| vault_passcode_backoff | 429 | 机密证件箱口令尝试暂时锁定 | 请等待锁定结束后重试 |

居民端怎么处理（`web/resident/src/api/client.ts` 的 `ApiError` 带 `status`、`code`、`message`）：

- `unauthorized`：清掉令牌，重新走公众号授权，回来后回到原页面（A3-06）。
- `not_bound`：跳绑定页。
- 没连上（断网、超时）：`status` 是 0、`code` 是 `network`，提示「网络连不上，请检查网络后再试」。
- 其他：把 `message` 用轻提示显示出来，不吞掉；表单类的显示在表单上。

## 接口清单

| 类别 | 接口 | 做什么 | 负责 | 编号 | 状态 |
|---|---|---|---|---|---|
| 登录与身份 | `POST /api/resident/auth/wechat` | 公众号网页授权回来后，用 code 换居民令牌；还没绑定的拿到只能绑定用的令牌 | A | A3-03、A3-05 | 待做 |
| 登录与身份 | `GET /api/resident/me` | 当前居民及其已绑定的房屋 | A | A3-05 | 已有 |
| 登录与身份 | `POST /api/resident/login-code` | 获取居民登录的专用验证码 | A | 待定 | 已有 |
| 登录与身份 | `POST /api/resident/login` | 已核验居民使用专用验证码重新登录 | A | 待定 | 已有 |
| 登录与身份 | `GET /api/resident/meta` | 居民端字典：报修分类、紧急度与处理时限、物业客服电话、协议版本；前端不写死规则 | A | A3-07 | 待做 |
| 绑定 | `POST /api/resident/phone-code` | 给要绑定的手机号发 6 位验证码（5 分钟有效、60 秒冷却） | A | A3-10～A3-12 | 已有 |
| 绑定 | `GET /api/resident/houses/options` | 选房：不带参数给楼栋，带 building_id 给单元，再带 unit 给房号 | A | A3-13、A3-15 | 已有 |
| 绑定 | `POST /api/resident/bind` | 姓名 + 手机号 + 验证码 + 房号和台账核对，对上了激活居民、换成正式令牌；已绑定的再添一套房 | A | A3-14～A3-16 | 已有 |
| 上传 | `POST /api/resident/uploads` | 申请上传照片：中台按用途检查类型和大小，返回直传表单（文件不经过中台） | A | A3-20 | 已有 |
| 上传 | `POST /api/resident/uploads/{file_id}/complete` | 浏览器传完后确认：中台核对大小和真实类型，压成大图和缩略图，返回只有本人能看的临时链接 | A | A3-20、A3-21 | 已有 |
| 对话 | `POST /api/resident/chat` | 和家庭管家对话：流式返回（SSE），带居民身份调智能体 | B | B3-12 | 待做 |
| 对话 | `GET /api/resident/chat/messages` | 对话历史，按时间倒序分页 | B | B3-13 | 待做 |
| 工单 | `GET /api/resident/tickets/meta` | 当前绑定房屋、报修分类、紧急程度和照片张数上限 | A | A5-08 | 已有 |
| 工单 | `POST /api/resident/tickets` | 表单报修，地点写在问题描述里，可选照片 | A | A5-08 | 已有 |
| 工单 | `GET /api/resident/tickets` | 我的报修，只返回当前住户组的工单，已结束的工单分页 | B | B3-23 | 已有 |
| 工单 | `GET /api/resident/tickets/{no}` | 工单详情，含状态、截止时间、师傅、照片和处理记录 | B | B3-24 | 已有 |
| 工单 | `POST /api/resident/tickets/{no}/urge` | 催一下：提醒师傅和主管，限频 | B | B4-08、B4-10 | 待做 |
| 工单 | `POST /api/resident/tickets/{no}/cancel` | 取消报修：要选原因，写进处理记录 | B | 待定 | 待做 |
| 工单 | `POST /api/resident/tickets/{no}/accept` | 验收：确认修好了，或者说还没修好退回处理 | B | 待定 | 待做 |
| 评价 | `POST /api/resident/tickets/{no}/rating` | 评价：1～5 星、标签、文字 | B | B4-25 | 待做 |
| 通知活动 | `GET /api/resident/notices` | 通知列表：置顶在前，按发布时间倒序 | B | B5-20 | 待做 |
| 通知活动 | `GET /api/resident/notices/{id}` | 通知详情：正文是中台过滤过的 HTML | B | B5-20 | 待做 |
| 通知活动 | `GET /api/resident/activities` | 活动列表：名额、时间、地点、我报没报 | B | B5-21 | 待做 |
| 通知活动 | `GET /api/resident/activities/{id}` | 活动详情 | B | B5-21 | 待做 |
| 通知活动 | `POST /api/resident/activities/{id}/signup` | 报名：校验名额 | B | B5-22 | 待做 |
| 通知活动 | `DELETE /api/resident/activities/{id}/signup` | 取消报名，名额退回 | B | B5-22 | 待做 |
| 消息 | `GET /api/notify/inbox` | 站内信：通知、提醒、回复都在这里；带未读数 | A | A3-24～A3-26 | 已有 |
| 消息 | `POST /api/notify/inbox/{message_id}/read` | 标一条已读 | A | A3-24～A3-26 | 已有 |
| 消息 | `POST /api/notify/inbox/read-all` | 全部标已读 | A | A3-24～A3-26 | 已有 |

「待定」的编号由负责人在计划表里补上。

### 对话的流式事件

`POST /api/resident/chat` 成功时返回 `text/event-stream`，每个事件一行 `event:`、一行 `data:`（JSON）：

| 事件 | data | 说明 |
|---|---|---|
| start | `{"conversation_id": 31, "message_id": 880}` | 新会话也在这里给出编号 |
| delta | `{"text": "收到，"}` | 回复的一小段，页面接着往后拼 |
| card | `{"type": "ticket", "no": "BX20261120001", "title": "厨房水槽下面漏水", "link": "/s/tickets/BX20261120001"}` | 服务卡：工单、报修确认、通知活动、转人工等，`type` 见 D-102 |
| quick | `{"replies": ["是的", "不是"]}` | 快捷回复按钮 |
| done | `{"message_id": 881}` | 这一轮说完了 |
| error | `{"code": "upstream_error", "message": "管家走神了，请再说一次"}` | 说到一半出错；字段和错误码表一样 |

## 已有的服务接口

各服务自己的接口，用的也是居民令牌、上面的错误码；请求和返回见各服务的接口文件和决策记录。

| 服务 | 地址前缀 | 负责 | 接口文件 |
|---|---|---|---|
| AI 相册 | `/api/album` | A | `backend/app/routers/album.py` |
| 居民积分、计费与会员 | `/api/resident/points` | B | `backend/app/routers/resident_points.py` |
| 家庭行动 | `/api/family-action` | B | `backend/app/routers/family_action.py` |
| AI 会话（ICTrek Responses；会话和消息按居民隔离，只有模型成功返回才成对保存） | `/api/ai/conversations` | A | `backend/app/routers/ai_conversation.py` |
| 家庭规划（同房屋同住户组共享；新建请求带 `request_key` 保证重试幂等） | `/api/family-plans` | A | `backend/app/routers/family_plan.py` |
| 投诉建议（居民提交与时间线；`/staff` 子路由供物业管家、主管、客服、值班处理） | `/api/complaints` | A | `backend/app/routers/complaints.py` |
| 健康档案（本人读取与保存，身高和体重齐全时计算 BMI） | `/api/health-archive` | A | `backend/app/routers/health_archive.py` |
| 学习规划（同住址且已绑定儿童档案的监护人可生成、查阅、编辑和删除） | `/api/learning-plans` | A | `backend/app/routers/learning_plan.py` |
| 家人绑定 | `/api/resident/family` | A | `backend/app/routers/resident_family.py` |
| 家庭共享相册（D-238） | `/api/album/collections` | A | `backend/app/routers/album_collection.py` |
| 闲置短借（D-249；申请即锁物品、同意/借出/归还，一期不收押金） | `/api/community/items` | B | `backend/app/routers/community_items.py` |
| 邻居达人（D-249；入驻待审核、档期锁、预约确认与完成） | `/api/community/talents` | B | `backend/app/routers/community_talents.py` |
| 社区活动报名（D-250；居民看物业在后台发的活动、报名、取消，名额满返回 409） | `/api/community/notices` | B | `backend/app/routers/resident_notices.py` |
| 居民消息中心（D-250；站内信列表、未读数、已读） | `/api/community/messages` | B | `backend/app/routers/resident_messages.py` |
| 社区未读汇总（D-254；闲置私信 + 站内信，给侧边栏和首页提醒用） | `/api/community/unread` | B | `backend/app/routers/community_unread.py` |
| 社区评价（D-256；闲置/达人/活动，一单一次） | `/api/community/reviews` | B | `backend/app/routers/community_reviews.py` |
| 社区举报（D-258；闲置/达人，闲置满 3 次自动下架） | `/api/community/reports` | B | `backend/app/routers/community_reports.py` |
| 社区草稿（D-259；一句话→表单字段，不写库） | `/api/community/draft` | B | `backend/app/routers/community_draft.py` |
| AI 问诊 | `/api/health` | A | `backend/app/routers/health.py` |
| AI 用药提醒 | `/api/medication` | A | `backend/app/routers/medication.py` |
| 消息通知 | `/api/notify` | A | `backend/app/routers/notify.py` |
| 支付 | `/api/payments` | A | `backend/app/routers/payments.py` |
| 社区 | `/api/community` | A | `backend/app/routers/community.py` |
| 接单赚钱（手艺人） | `/api/opc` | A | `backend/app/routers/opc.py` |
| 居民反馈 | `/api/feedback` | A | `backend/app/routers/feedback.py` |
| AI 绘画 | `/api/drawing` | B | `backend/app/routers/drawing.py` |
| AI 生活助手 | `/api/life` | B | `backend/app/routers/life.py` |
| AI 惠民政策助手 | `/api/policy` | B | `backend/app/routers/policy.py` |
| AI 成长伙伴 | `/api/study` | B | `backend/app/routers/study.py` |
| 周边好店 | `/api/resident/shops` | B | `backend/app/routers/shops.py` |
| 居民首页、绑定房屋、照片上传 | `/api/resident` | A | `backend/app/routers/resident.py` |
| 居民报修（当前住户组工单、住户组权限、请求幂等） | `/api/resident/tickets` | A | `backend/app/routers/resident_tickets.py` |
| 附近商圈 | `/api/nearby` | A | `backend/app/routers/nearby.py` |
| 生活记账（D-131，事项使用 `merchant`，新版可省略 `category`，旧导入接口返回 410。自动条目的 `payment` 带实付、已退款和净支出，金额用分。缴费保留 `bill_payment_id`，其他消费包含 `biz`、`biz_name`、`biz_id` 和 `pay_no`。详情接口按权限返回 `order_path`） | `/api/ledger` | A | `backend/app/routers/ledger.py` |
| 智能菜谱（D-131，自建菜谱使用 `/api/recipes/mine` 列表、创建、详情、修改和删除，详情包含整道菜和每份营养估算） | `/api/recipes` | A | `backend/app/routers/recipes.py` |
| 宠物管家（D-131） | `/api/pets` | A | `backend/app/routers/pets.py` |
| 邻里闲置 | `/api/swap` | A | `backend/app/routers/swap.py` |
| 社区优选（D-146） | `/api/select` | A | `backend/app/routers/select.py` |
| 证件照 | `/api/idphoto` | A | `backend/app/routers/idphoto.py` |
| 家族回忆录 | `/api/memoir` | A | `backend/app/routers/memoir.py` |
| 私人助理（D-136） | `/api/assistant` | A | `backend/app/routers/assistant.py` |
| 求职（D-136） | `/api/career` | A | `backend/app/routers/career.py` |
| 写作翻译（D-136） | `/api/writing` | A | `backend/app/routers/writing.py` |
| 慢病管理 | `/api/chronic` | A | `backend/app/routers/chronic.py` |
| 报告解读 | `/api/report` | A | `backend/app/routers/report.py` |
| 康复训练 | `/api/rehab` | A | `backend/app/routers/rehab.py` |
| 健身教练 | `/api/fitness` | A | `backend/app/routers/fitness.py` |
| 物业缴费（居民端 `/api/bills/mine/payments` 支持 `start`、`end` 北京日期筛选，`/api/bills/mine/payments/export` 按相同范围导出 CSV，默认均取最近 50 笔线上缴费） | `/api/bills` | A | `backend/app/routers/bills.py` |
| AI 家庭安防 | `/api/security` | A | `backend/app/routers/security_home.py` |
| 银发守护（D-138） | `/api/eldercare` | A | `backend/app/routers/eldercare.py` |
| 家庭守护试点与演练 | `/api/family-care` | A／B | `backend/app/routers/family_care.py`，按当前楼栋及居民授权开放 |
| 家庭私档与急救卡 | `/api/vault` | A | `backend/app/routers/vault.py`，急救卡、单独同意、应急调阅和回执 |
| 老人陪伴（D-134） | `/api/companion` | A | `backend/app/routers/companion.py` |
| 心理陪伴（D-134） | `/api/mind` | A | `backend/app/routers/mind.py` |
| 法律咨询（D-134） | `/api/legal` | A | `backend/app/routers/legal.py` |
| 口语陪练（D-135，儿童令牌） | `/api/speaking` | A | `backend/app/routers/speaking.py` |
| 作文批改（D-135，孩子提交、收藏错题和标记复习，已登记家长可查看） | `/api/essay` | A | `backend/app/routers/essay.py` |
| 绘本伴读（D-135，儿童令牌） | `/api/picturebook` | A | `backend/app/routers/picturebook.py` |
| 学情周报（D-135） | `/api/weekly` | A | `backend/app/routers/weekly.py` |
| 社区治理（D-147，工作人员处理报事的 `/api/gov/staff/...` 用后台账号令牌） | `/api/gov` | A | `backend/app/routers/gov.py` |
| 服务菜单（运营端「服务分发」按端、按小区下发的服务和开关：`GET` 返回 `{"items": [{"key", "on"}]}`，`on` 为 false 的服务不显示入口；运营端连不上 502） | `/api/resident/menu` | A | `backend/app/routers/menu.py` |

### 家庭私档与急救卡（BE-20～BE-21）

以下接口使用居民令牌。省略 `member_id` 指本人。指定其他成员时，服务端按当前台账核查同房且同住户组，越界返回 `404 not_found`。
同户成员可在资料本人完成单独同意后协助编辑，只有本人可变更用药共享和应急预授权设置。普通读取、签署和保存受楼栋试点开关限制（`403 pilot_not_open`）。

| 接口 | 请求 | 响应 |
|---|---|---|
| `GET /api/vault/capsule` | 可选查询参数 `member_id` | `200` 急救卡视图 |
| `POST /api/vault/capsule/consent` | `{"agreed":true,"version":1}`，可选 `member_id` 须为本人 | `200` 急救卡视图，旧版本返回 `409` |
| `PUT /api/vault/capsule` | 可选 `member_id` 和完整的急救卡内容，字段见下文 | `200` 急救卡视图，未同意返回 `403`，字段无效返回 `422` |
| `POST /api/vault/capsule/ocr-draft` | 可选查询参数 `member_id`，`multipart/form-data` 中用重复的 `file` 字段上传 1～2 张照片 | `200` 待确认草稿，计算节点或模型未启用返回 `503` |
| `DELETE /api/vault/capsule/consent` | 可选查询参数 `member_id` 须为本人 | `204`，重复撤回同样成功，试点关闭或主密钥不可用时仍可撤回 |

视图含 `pilot_enabled`、`service_hours`、`duty_phone`，以及 `member_id`、`member_name`、`house_label`、`members`（本人及已同意的同组成员，每项含 `id`、`name`、`relation`、`is_self`）。此外返回 `consented`、`consented_at`、`consent_version`、`key_version`、`confirmed_at`、`capsule` 和 `receipts`。未同意或尚未保存时 `capsule` 为 `null`。`receipts` 仅在本人的视图返回回执。

`PUT` 接受 `blood_type`、`allergies`、`no_known_allergy`、`conditions`、`implants`、`emergency_med_location`、`include_active_medications`、`allow_auto_break_glass`、`entry_guide`、`emergency_contact`（`name`、`relation`、`phone`）和 `source`（`manual` / `ocr_confirmed`）。省略字段按空值或关闭处理。详情见 [家庭私档业务规则](rules/vault.md)。

急救卡响应带 `Cache-Control: private, no-store`。主密钥不可用或已有卡片解密失败时，涉及密文的操作返回 `503 unavailable`。

### 急救卡本地识图（BE-23、BE-24）

上传限 JPEG、PNG、WebP 静态照片，每张最多 4 MB，长边最多 4096 像素。提交前需有楼栋试点准入，以及该成员当前版本的健康信息单独同意。格式或大小不符返回 `415` 或 `413`。本地节点不可用、重定向或返回无效数据时返回 `502 upstream_error`。

成功响应包括 `local_compute: true`、`endpoint_scope`、`confidence_note` 和候选字段 `blood_type`、`allergies`、`conditions`、`implants`、`emergency_med_location`。缺失的候选值为空字符串或空数组。本接口只返回草稿。逐项核对并采纳后，通过现有的 `PUT /api/vault/capsule` 提交完整卡片和 `source: "ocr_confirmed"`。

### 应急调阅和回执（BE-22、BE-25、BE-26）

| 接口 | 身份与请求 | 响应 |
|---|---|---|
| `GET /api/vault/emergency/unlock` | 告警老人的已绑定家属，查询参数 `alert_id` | 本账号当前授权，或 `{"active":false}` |
| `POST /api/vault/emergency/unlock` | 同上，正文含 `alert_id`、可选 `approved_fields` | 开启授权，重复请求返回当前授权，其他家属已有授权时返回 `409` |
| `DELETE /api/vault/emergency/unlock` | 授权家属，查询参数 `alert_id` | `204`，收回本账号为这条告警发出的授权 |
| `POST /api/vault/emergency/duty/{alert_id}` | 告警楼栋当前当班值班令牌 | 优先使用家属授权。若无家属授权，要求告警已升级并有本人预授权 |
| `GET /api/vault/emergency/{token}` | 告警楼栋当前当班值班令牌 | 只读急救卡，告警结案、授权撤回或到期后返回 `410 gone` |
| `GET /api/vault/emergency/receipts` | 本人居民令牌 | `{"items":[...]}`，最新 50 条调阅回执 |

有效授权返回 `active`、`alert_id`、`token`、`url`、`expires_at` 和 `remaining_seconds`。家属可从 `approved_fields` 选择 `blood_type`、`allergies`、`no_known_allergy`、`conditions`、`implants`、`emergency_med_location`、`entry_guide`、`emergency_contact` 和 `active_medications`。省略时使用卡片允许的字段。家属授权从开启起计时，本人预授权从告警升级起计时，有效期最长两小时。

读取响应含 `alert_id`、`alert_kind_name`、`patient_name`、`house_label`、`channel_label`、`expires_at` 和 `remaining_milliseconds`，以及本次许可内的急救字段。开启共享且用药同意有效时，`active_medications` 返回当时的在服药物，每项含 `name`、`spec` 和 `frequency`。所有响应禁止缓存。

每位值班员首次成功读取时生成回执。授权失效时给本人及仍有权限的家属发送站内通知。回执含 `id`、`alert_id`、`alert_kind_name`、`viewer_name`、`channel_label`、`viewed_at`、`approved_fields`（展示过的字段名称）、`destroyed_at` 和 `destroy_reason`。

### 家庭机密证件箱（BE-28、BE-29）

以下接口只接受已绑定且在试点楼栋的居民令牌。证件按当前房屋与住户组隔离，其他户组的证件统一返回 `404`。

| 接口 | 说明 |
|---|---|
| `GET /api/vault/items` | 返回 `items`、`used_bytes`、`quota_bytes`、`category_counts`、`key_version` 和试点信息 |
| `POST /api/vault/items` | `multipart/form-data` 上传 `file`、`title`、`category` 和可选 `note`，成功返回 `201` 与证件元数据 |
| `GET /api/vault/items/{item_id}` | 返回单件证件元数据 |
| `PATCH /api/vault/items/{item_id}` | 修改 `title`、`note`、`category` 中的非空参数。传空字符串可清空备注 |
| `GET /api/vault/items/{item_id}/content` | 返回认证通过的文件字节，携带真实内容类型及 `Cache-Control: private, no-store` |
| `DELETE /api/vault/items/{item_id}` | 从证件箱移除并删除原件密文，成功返回 `204`。存储不可用时先移除可见性并重试清理 |

四类证件键为 `property`（产权与租赁合同）、`identity`（户口和身份证件）、`insurance`（保单和重要凭证）、`utility`（水电燃气和保修卡）。原件支持 JPEG、PNG、WebP、PDF，单件最多 20 MB，超过限制返回 `413`，文件头与声明类型不符返回 `415`。户级配额为 2 GB，空间不足返回 `409`。所有内容均通过中台读取，无对象存储直链。

### 机密证件箱二次口令（BE-30）

户主可设置独立数字口令。开启后，`GET /api/vault/items` 在锁箱时仅返回锁状态及权限标记，无证件条目或配额用量。其他证件操作须携带 `X-Vault-Unlock`，缺失、过期或已撤回返回 `423 locked`。解锁凭据与签发它的居民和住户组绑定，最长有效 15 分钟。

| 接口 | 请求与返回 |
|---|---|
| `POST /api/vault/passcode` | 户主提交 `{"passcode":"123456"}`，返回 `unlock_token`、`unlocked_until`。修改口令须带当前有效的解锁凭据，并撤回上一份配置下的所有凭据。 |
| `POST /api/vault/passcode/verify` | 同住户组居民提交 `passcode`，验证成功返回短期凭据。退避时返回 `429`，带 `Retry-After` 和 `detail.remaining_lock_seconds`。 |
| `POST /api/vault/passcode/lock` | 携带 `X-Vault-Unlock` 撤回本次凭据，返回 `204`。 |
| `POST /api/vault/passcode/reset/code` | 户主提交本人绑定的 `phone`，发送专用重置验证码。 |
| `POST /api/vault/passcode/reset` | 户主提交 `phone`、`code` 和 `confirm_clear_box:true`，返回 `204`。重置立即清空旧版证件、撤回所有解锁凭据并轮换箱密钥。原件密文由后台清理。 |

## 请求与返回示例

每个接口一个成功、一个失败示例（失败示例前写了「失败时的请求」的，测试照它真打一遍）；字段以这里为准，做的时候可以加字段，改名、删字段要先改这里。查询参数写成 JSON 只是为了好看，实际放在地址上。

### `POST /api/resident/auth/wechat`

请求：

```json
{
  "code": "061Abc0w3Gx...",
  "state": "/r/demo/"
}
```

成功 `200`：

```json
{
  "token": "eyJhbGciOi...",
  "expires_at": "2026-12-20T09:30:00+08:00",
  "bound": true,
  "resident": {
    "id": 900001,
    "name": "王建国"
  },
  "next": "/r/demo/"
}
```

失败 `400 invalid_argument`：

```json
{
  "code": "invalid_argument",
  "message": "授权已过期，请重新打开",
  "detail": "授权已过期，请重新打开"
}
```

- `bound` 是 false 时 `resident` 为 null，令牌只能调绑定的三个接口，页面跳绑定页。令牌放请求头 `Authorization: Bearer <token>`。

### `GET /api/resident/me`

成功 `200`：

```json
{
  "id": 900001,
  "name": "王建国",
  "phone": "138****5678",
  "relation": "业主",
  "house": {
    "id": 101,
    "building": "3 栋",
    "unit": "2",
    "room": "0502",
    "address": "3 栋 2 单元 0502"
  },
  "bound": true
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 在家人管理遇到 401 时，已绑定的居民可用手机号重新登录。首次使用前填写姓名、房号和登记手机号核验身份。

### `POST /api/resident/login-code`

请求

```json
{"phone": "10000001501"}
```

成功 `200`：

```json
{"cooldown_seconds": 60, "expires_in_seconds": 300, "dev_code": "123456"}
```

登录与绑定验证码用途独立。开发环境只对 `RESIDENT_LOGIN_DEMO_PHONES` 配置的虚构号码返回 `dev_code`。正式登录需要接入短信通道。

失败时的请求：

```json
{"phone": "123"}
```

失败 `400 invalid_argument`：

```json
{
  "code": "invalid_argument",
  "message": "手机号要填 11 位、1 开头的数字",
  "detail": "手机号要填 11 位、1 开头的数字"
}
```

### `POST /api/resident/login`

请求

```json
{"phone": "10000001501", "code": "123456"}
```

成功 `200`：

```json
{
  "token": "<resident-token>",
  "expires_at": "2026-12-31T09:00:00+08:00",
  "resident": {
    "id": 900001,
    "name": "演练居民",
    "phone": "100****1501",
    "relation": "业主",
    "house": {"id": 101, "building": "3栋", "unit": "2", "room": "0502", "address": "3栋2单元0502"},
    "bound": true
  }
}
```

已通过验证码但还没有可识别的已核验住户身份时，返回 `403 not_bound`，页面引导补做住户核验。

失败时的请求：

```json
{"phone": "123", "code": "123456"}
```

失败 `400 invalid_argument`：

```json
{
  "code": "invalid_argument",
  "message": "手机号要填 11 位、1 开头的数字",
  "detail": "手机号要填 11 位、1 开头的数字"
}
```

### `GET /api/resident/home`

开发和正式模式均可使用。凭居民令牌获取姓名、脱敏手机号和本户首页信息。

### 家人邀请与确认

- `GET /api/resident/family` 返回当前居民的有效关系及发出的待确认邀请。
- 家属首页通过 `GET /api/resident/family/checkins` 读取当前仍有效且已获授权的报平安摘要。按北京时间判定今天。旧记录只有日期时，只返回日期。
- `POST /api/resident/family/invite` 与原有 `POST /api/resident/family/invitations` 接收受邀者的 `phone` 和可选的 `share_checkin`。发起人手动转发邀请链接，受邀人须在 48 小时内以登记手机号登录并确认。每个邀请者手机号按北京时间每天最多生成 10 份，重复发送同一有效配置复用原邀请。
- 受邀人通过 `GET /api/resident/family/invitations/{invitation}` 查看邀请，使用同一路径的 `/accept` POST 确认。确认只能成功一次，重复接受返回 `404 not_found`。确认后可通过 `/checkin` GET 读取发起人主动共享的最近一次报平安时间。
- 在邀请详情路径发送 DELETE 可以撤回或解除。已确认的关系可由任一方解除，旧链接立即失效。住户身份以当前台账为准。
- 报平安共享开启后，老人本人可通过 `PATCH /api/resident/family/invitations/{invitation}/reminder-permission` 单独设置 `allowed`。提醒权限默认关闭。
- 获授权的家属通过 `POST /api/resident/family/invitations/{invitation}/reminder` 发送提醒。同一位家属对同一位老人按北京时间每天最多一条。当天已报平安返回 `already_reported`，同一位家属重复提交返回 `already_sent`。同一老人最近 30 分钟已收到任何家属的提醒时返回 `429`。授权关闭、关系解除或老人暂停提醒时返回 `404`。冷却期间，家属首页会隐藏发送入口。
- `sent` 表示站内信已生成。服务端可用 `FAMILY_CHECKIN_REMINDER_CHANNEL=sms` 或 `voice` 加送一个外部渠道，默认仅发站内信。短信使用 `checkin` 业务模板。交互外呼使用 `CHECKIN_VOICE_START_CODE` 配置审核通过、无需变量且引导按 `1` 的开场音，主叫号码使用 `VOICE_CALLED_SHOW`。
- 语音接入层验证服务商按键回执后，用服务令牌调用 `POST /api/internal/eldercare/checkin/voice`，提交 `call_id`、`key` 和带时区的原始按键时间 `confirmed_at`。只有已发出的报平安外呼、当前仍匹配的老人住户和有效按键才能确认。设备、居民端与语音确认共用最近一次报平安记录。

### 居民会话与家庭守护试点

- `POST /api/resident/auth/phone-code`、`POST /api/resident/auth/login-code`、`POST /api/resident/auth/login` 和 `GET /api/resident/auth/me` 分别兼容原有无 `/auth` 前缀的地址。`POST /api/resident/auth/renew` 凭有效居民令牌续期，返回与登录相同的 `token`、`expires_at`、`resident`。迁出、绑定状态失效或令牌过期返回 401。
- `GET /api/family-care/home` 保留 `me`、`guarded`、`checkin`、`visits`，增加 `pilot_enabled`（布尔值）、`service_hours`（字符串）、`duty_phone`（字符串）。非试点楼栋返回 `403 pilot_not_open`，同三项放在 `detail`。本楼栋开关不影响居民登录、绑定和其他社区服务。
- `PATCH /api/family-care/grants/{family_id}` 可分别提交 `checkin`、`visit_apply`、`medication_rate`、`medication_name`、`chronic`、`security` 布尔值。`view_checkin` 和 `request_visit` 是前两项的兼容字段，同时提交时同一项的值须一致。返回和首页的授权对象同时包含两组字段名。开启药名须同时允许服药进度，关闭服药进度会撤回药名授权。
- 指定 `GET /api/family-care/home?focus={elder_id}` 时按当前授权返回 `medication`（`total`、`completed`、`items`、`updated_at`）、`chronic_summary`（`level`、`label`、`days`、`count`、`bp_summary`、`glucose_summary`、`updated_at`）和 `security_summary`（`level`、`label`、`detail`、`updated_at`）。无相应授权时该摘要为 `null`。服药完成率权限仅返回计数和摘要更新时间，只有同时授权药名时 `items` 才含 `slot`、`name`、`done`。家庭守护首页响应使用 `private, no-store`。
- 家属选中长辈且有已授权状态时，`summary_brief` 返回 `text`、`local_compute` 和 `updated_at`。内网模型成功选择并排列短句时 `local_compute` 为 `true`，规则简报为 `false`。没有可用的授权状态时为 `null`。
- 内网模型使用 `CARE_BRIEF_MODEL_URL` 和 `CARE_BRIEF_MODEL`，可选 `CARE_BRIEF_MODEL_TOKEN`。地址使用社区内网 IP 或回环 IP，路径为 `/v1/chat/completions`。模型配置为空或调用失败时使用规则简报。
- `PATCH /api/family-care/pilot` 只接受管理员令牌。请求填写 `building_id` 或当前部署的 `community`、`enabled`，首次配置另需 `service_hours`、`duty_phone` 和 `duty_staff_id`。可选 `accept_timeout_minutes` 配置无生效班次时的接单时限，默认 10 分钟。返回 `community` 和按楼栋列出的 `items`；每项包含 `building_id`、`duty_staff_id`、`accept_timeout_minutes` 和上述三个楼栋字段。
- `GET /api/family-care/pilot/{building_id}/roster` 只接受管理员令牌，返回该楼栋最多 128 个排班时段，包含时区归一化后的开始/结束时间、当班/替班账号和接单时限。`PUT` 使用 `{ "shifts": [{ "starts_at": "2026-12-02T09:00:00+08:00", "ends_at": "2026-12-02T18:00:00+08:00", "primary_staff_id": 12, "substitute_staff_id": 13, "accept_timeout_minutes": 10 }] }` 整体替换未结束的排班，保留已结束时段；同楼栋时段不可重叠，账号必须为有效值班员，接单时限为 1～120 分钟。修改排班会记录操作审计，在途待接单工单由每分钟调度任务平滑转给生效的新班次。
- 新核实单优先派给当前排班的当班员；没有生效排班时交给楼栋配置的值班室账号，家属响应带 `fallback_phone`。当班员超时未接单时先转替班，再转值班室；交接班也会重新派发未接单工单，已接单工单不自动转派。通知失败时路由更新回滚并在下轮重试；值班室不可用时保留原承办人并记录一次电话兜底事件，家属响应显示已配置的值班电话。
- 开关关闭后拒绝新增照护授权与核实申请。在途核实单仍由原承办值班员处置，已失去居民授权的一方无法从列表、详情或后续通知读取该单。
- `POST /api/family-care/elders/{elder_id}/visits` 提交 UUID `request_key` 和 `explanation`。断网后用原键重试，返回原单而且保留原说明。新增情况使用新的键提交。同一老人只建一张在途单，后续提交追加到原单，返回 `merged: true`。工单和首次值班通知同一事务落库。
- 发起新核实单时没有可用值班账号，返回 `409 conflict`，已配置的值班电话通过 `detail.fallback_phone` 返回。
- 承办值班员在 `GET /api/family-care/duty/visits/{visit_id}` 可见 `explanation_timeline`，包含按写入时间顺序排列的 `items`（`id`、`at`、`text`）与更早一页的 `next`。用 `?before_note={next}` 向前翻页。旧说明的 `at` 可为 `null`。现有 `explanations` 仍返回最近 5 条不同的说明文字。
- 核实单回执保留中文 `outcome`，并返回稳定的 `outcome_code`（`safe`、`no_answer` 或 `referred`）。未回执时两项均为 `null`。状态只允许 `pending → assigned → processing → done`，越序或改写已结案回执返回 409；重复相同回执直接返回原结果。只有 `referred` 必填 `handoff`，该交接说明仅在承办值班员详情返回。
- 值班详情只提供工单处置状态和计时、房号、老人姓名、仍有授权的参与家属回拨号码、核实说明及应急交接去向。普通工单入口无法读取核实单。老人档案、告警和后台概览不会向值班角色返回健康备注。居民用药和慢病接口仍需独立居民身份与权限，不接受值班令牌。
- 核实单列表、详情和状态更新响应沿用 `created_at`、`accepted_at`、`arrived_at`、`replied_at`，并返回 `ack_seconds`（提交至接单）、`arrive_seconds`（接单至到场）、`complete_seconds`（到场至回执）。按实际业务时间计算整秒，未完成或历史时间缺失、倒序时该段为 `null`。追加说明、转派和重复提交不重置提交时间。
- `PATCH /api/family-care/duty/visits/{visit_id}` 的 `reported_at` 仅用于补录。传入带时区的现场时间，该阶段标为补录。省略时用服务端收单时间。补录时间须不早于上一阶段（接单还须不早于本次派单）且不得晚于服务端当前时间，越界返回 400。任何阶段有补录时，核实单顶层 `backfilled` 为 `true`。值班详情另返 `backfilled_stages`，键为 `assigned`、`processing`、`done`，未完成或历史来源未知的阶段为 `null`。

### `GET /api/resident/meta`

成功 `200`：

```json
{
  "categories": {
    "water": "水电",
    "door": "门窗",
    "public": "公共设施"
  },
  "urgency": {
    "urgent": {
      "name": "紧急",
      "limit_hours": 4
    }
  },
  "service_phone": "027-8888 6666",
  "agreement_version": 1
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 内容照 `backend/app/rules/` 下的常量返回，和后台用的 `/api/meta` 同源。

### `POST /api/resident/phone-code`

请求：

```json
{
  "phone": "13800005678"
}
```

成功 `200`：

```json
{
  "cooldown_seconds": 60,
  "expires_in_seconds": 300
}
```

失败时的请求：

```json
{
  "phone": "1380000"
}
```

失败 `400 invalid_argument`：

```json
{
  "code": "invalid_argument",
  "message": "手机号要填 11 位、1 开头的数字",
  "detail": "手机号要填 11 位、1 开头的数字"
}
```

- 验证码用途是「居民绑定房屋」（`docs/rules/phone_code.md`）。60 秒内重发返回 `429 too_many_requests`「验证码已经发过了，N 秒后可以重新获取」；这个手机号最近 1 小时核对没通过满 5 次，也返回 429（`docs/rules/resident.md`）。
- 开发环境（`DEV_MODE=1`）返回 `dev_code` 而不发验证码短信。正式环境使用已报备的 `RESIDENT_CODE_SMS_TEMPLATE`，未配置时返回 `503 unavailable`，发送失败时返回 `502 upstream_error`。

### `GET /api/resident/houses/options`

请求：

```json
{
  "building_id": 3,
  "unit": "2"
}
```

成功 `200`：

```json
{
  "level": "room",
  "options": [
    {
      "id": 101,
      "name": "0502"
    },
    {
      "id": 102,
      "name": "0602"
    }
  ],
  "property_phone": "027-8866 1234"
}
```

失败时的请求：

```json
{
  "building_id": 99999999
}
```

失败 `404 not_found`：

```json
{
  "code": "not_found",
  "message": "没有这个楼栋",
  "detail": "没有这个楼栋"
}
```

- 请求是查询参数：不带参数给楼栋（`level` 是 `building`，`id` 是楼栋编号）；带 `building_id` 给单元（`unit`，`id` 是单元号，字符串）；再带 `unit` 给房号（`room`，`id` 是房屋编号，绑定时填它）。按数字大小排，只给房号、不给住户。
- `property_phone` 是物业电话，绑定对不上时页面上给居民拨。不用登录。

### `POST /api/resident/bind`

请求：

```json
{
  "name": "王建国",
  "phone": "13800005678",
  "code": "482913",
  "house_id": 101
}
```

成功 `200`：

```json
{
  "token": "eyJhbGciOi...",
  "expires_at": "2026-12-20T09:30:00+08:00",
  "resident": {
    "id": 900001,
    "name": "王建国",
    "phone": "138****5678",
    "relation": "业主",
    "house": {
      "id": 101,
      "building": "3栋",
      "unit": "2",
      "room": "0502",
      "address": "3栋2单元0502"
    },
    "bound": true
  }
}
```

失败时的请求：

```json
{
  "name": "王建国",
  "phone": "13800005678",
  "code": "482913",
  "house_id": 101
}
```

失败 `400 invalid_argument`：

```json
{
  "code": "invalid_argument",
  "message": "验证码已失效，请重新获取",
  "detail": "验证码已失效，请重新获取"
}
```

- 姓名 + 手机号 + 房屋和台账里同一条记录对上才成功，身份取台账（`docs/rules/resident.md`）；返回的令牌当前房屋就是这套。
- 对不上返回 `409 conflict`「姓名、手机号和房号与物业登记的对不上，请核对一下（还能再试 4 次）；没登记过的请联系物业：027-8866 1234」，验证码不作废，改了再提交就行；最近 1 小时满 5 次返回 `429 too_many_requests`。验证码不对返回 400「验证码不对，还能再试 N 次」，输错 5 次作废。
- 已绑定的居民再添一套房：带着居民令牌，不填 `phone`、`code`，用已绑定的手机号核对；令牌无效返回 401。

### `POST /api/resident/uploads`

请求：

```json
{
  "service": "tickets",
  "filename": "IMG_0012.jpg",
  "content_type": "image/jpeg",
  "size": 2483120
}
```

成功 `200`：

```json
{
  "file_id": 5521,
  "upload": {
    "url": "https://storage.example/hys-tickets",
    "fields": {
      "Content-Type": "image/jpeg",
      "key": "2026/11/20/3f9c0d2a8b7e4c1d9a6f5e4d3c2b1a09.jpg",
      "policy": "...",
      "x-amz-signature": "..."
    }
  },
  "max_size": 10485760,
  "expires_in": 600
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 和后台的 `/api/storage/uploads` 同一套两步（D-100，`docs/storage.md`），只是用居民令牌、上传人记成居民（D-129）。
- `service` 现在只有 `tickets`（报修、对话发图）；相册、社区等服务用自己的上传接口。没有的用途 `400 invalid_argument`。
- 类型不对 `415 unsupported_type`（「只能上传JPEG 图片、PNG 图片、WebP 图片」），超过 10 MB `413 too_large`（「文件不能超过 10 MB」），规则见 `docs/rules/tickets.md`「报修照片」。
- 浏览器把 `upload.fields` 原样放进表单、最后放文件，POST 到 `upload.url`；表单 `expires_in` 秒内有效。存储按日期分目录、随机文件名，不用居民的原文件名。

### `POST /api/resident/uploads/{file_id}/complete`

成功 `200`：

```json
{
  "id": 5521,
  "thumb": "https://storage.example/hys-tickets/2026/11/20/7a1e….webp?X-Amz-Expires=1800&...",
  "url": "https://storage.example/hys-tickets/2026/11/20/c42b….webp?X-Amz-Expires=1800&...",
  "width": 3024,
  "height": 4032,
  "expires_in": 1800
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 中台读存储里的文件核对大小、按文件头认真实类型，不符就从存储删掉，返回 `415 unsupported_type`；转正后压成长边 1600 的大图（`url`）和长边 540 的缩略图（`thumb`），都是 WebP。原图留着不外发，`width`、`height` 是原图摆正后的宽高。
- 别人的 `file_id` 和不存在一样返回 `404 not_found`；同一个 `file_id` 重复确认返回同一张。
- 链接 30 分钟后失效，不要存；报修（`POST /api/resident/tickets`、管家的 `create_ticket`）只收 `id`。用来报修以后，能看这张工单的人（物业后台工单详情）拿到新的链接。

### `POST /api/resident/chat`

请求：

```json
{
  "conversation_id": null,
  "text": "厨房水槽下面漏水",
  "photo_ids": [
    5521
  ]
}
```

成功 `200`：见「对话的流式事件」。

失败 `503 unavailable`：

```json
{
  "code": "unavailable",
  "message": "管家暂时不能用，请稍后再试；急事请拨物业电话",
  "detail": "管家暂时不能用，请稍后再试；急事请拨物业电话"
}
```

- 成功时 `Content-Type: text/event-stream`，事件见下面「对话的流式事件」。

### `GET /api/resident/chat/messages`

请求：

```json
{
  "conversation_id": 31,
  "before": 880
}
```

成功 `200`：

```json
{
  "conversation_id": 31,
  "items": [
    {
      "id": 879,
      "role": "ai",
      "type": "text",
      "text": "收到，漏水的位置在水槽下面对吗？",
      "created_at": "2026-11-20T09:30:00+08:00"
    }
  ],
  "next": null
}
```

失败 `404 not_found`：

```json
{
  "code": "not_found",
  "message": "没有这个会话",
  "detail": "没有这个会话"
}
```

- 请求是查询参数；`next` 是下一页的 `before`，没有更多是 null。

### `GET /api/resident/tickets/meta`

成功 `200`：

```json
{
  "address": "3 栋 2 单元 0502",
  "categories": [
    "水电",
    "管道漏水",
    "门窗门锁",
    "电梯",
    "燃气",
    "公共设施",
    "其他"
  ],
  "urgencies": {
    "normal": "一般",
    "urgent": "紧急",
    "critical": "特急"
  },
  "default_urgency": "urgent",
  "max_photos": 6
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 房屋取当前居民会话绑定的房屋，分类、紧急程度和照片上限由服务端下发。

### `POST /api/resident/tickets`

请求：

```json
{
  "category": "管道漏水",
  "urgency": "urgent",
  "title": "厨房水槽漏水",
  "description": "厨房水槽下面漏水",
  "photo_ids": [
    5521
  ],
  "idempotency_key": "f1c2-…"
}
```

成功 `201`：

```json
{
  "no": "BX20261120001",
  "title": "厨房水槽下面漏水",
  "category": "管道漏水",
  "urgency": "urgent",
  "urgency_name": "紧急",
  "status": "pending",
  "status_name": "待派单",
  "worker": "",
  "due_at": "2026-11-20T13:30:00+08:00",
  "overdue": false,
  "finished_at": null,
  "created_at": "2026-11-20T11:30:00+08:00",
  "address": "3 栋 2 单元 0502",
  "description": "厨房水槽下面漏水",
  "events": [
    {
      "at": "2026-11-20T11:30:00+08:00",
      "actor": "报修居民",
      "action": "建单",
      "note": "紧急 · 管道漏水",
      "photos": []
    }
  ]
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 分类、紧急程度及照片上限由 `GET /api/resident/tickets/meta` 返回。报修房屋由会话中的当前绑定取得。
- 同一居民在当前房屋用相同的 `idempotency_key` 重试会返回同一张工单。

### `GET /api/resident/tickets`

请求：

```json
{
  "group": "done",
  "page": 1,
  "size": 10
}
```

成功 `200`：

```json
{
  "items": [
    {
      "no": "BX20261120001",
      "title": "厨房水槽下面漏水",
      "category": "管道漏水",
      "urgency": "urgent",
      "urgency_name": "紧急",
      "status": "done",
      "status_name": "已完成",
      "worker": "李师傅",
      "due_at": "2026-11-20T13:30:00+08:00",
      "overdue": false,
      "created_at": "2026-11-20T09:30:00+08:00",
      "finished_at": "2026-11-20T11:30:00+08:00"
    }
  ],
  "total": 12
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 请求是查询参数；`group` 取 `open`（进行中，不分页）或 `done`（已结束）。

### `GET /api/resident/tickets/{no}`

成功 `200`：

```json
{
  "no": "BX20261120001",
  "title": "厨房水槽下面漏水",
  "category": "管道漏水",
  "urgency": "urgent",
  "urgency_name": "紧急",
  "status": "assigned",
  "status_name": "已派单",
  "worker": "李师傅",
  "due_at": "2026-11-20T13:30:00+08:00",
  "overdue": false,
  "finished_at": null,
  "created_at": "2026-11-20T09:30:00+08:00",
  "address": "3 栋 2 单元 0502",
  "description": "厨房水槽下面漏水",
  "events": [
    {
      "at": "2026-11-20T09:30:00+08:00",
      "actor": "物业主管",
      "action": "派单",
      "note": "派给李师傅",
      "photos": []
    }
  ]
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 跨房屋或同房不同住户组的工单均返回 404。照片链接随对应处理记录返回。

### `POST /api/resident/tickets/{no}/urge`

请求：

```json
{}
```

成功 `200`：

```json
{
  "urged_at": "2026-11-20T09:30:00+08:00",
  "next_at": "2026-11-20T10:30:00+08:00"
}
```

失败 `429 too_many_requests`：

```json
{
  "code": "too_many_requests",
  "message": "刚催过了，1 小时后可以再催",
  "detail": "刚催过了，1 小时后可以再催"
}
```

### `POST /api/resident/tickets/{no}/cancel`

请求：

```json
{
  "reason": "自己修好了"
}
```

成功 `200`：

```json
{
  "no": "BX20261120001",
  "title": "厨房水槽下面漏水",
  "category": "water",
  "category_name": "水电",
  "urgency": "urgent",
  "urgency_name": "紧急",
  "status": "closed",
  "status_name": "已关闭",
  "worker": "李师傅",
  "due_at": "2026-11-20T13:30:00+08:00",
  "overdue": false,
  "rated": false,
  "created_at": "2026-11-20T09:30:00+08:00"
}
```

失败 `400 invalid_argument`：

```json
{
  "code": "invalid_argument",
  "message": "师傅已经到场了，取消请联系物业",
  "detail": "师傅已经到场了，取消请联系物业"
}
```

- 编号待 B 在计划表里补。

### `POST /api/resident/tickets/{no}/accept`

请求：

```json
{
  "ok": false,
  "note": "还在滴水"
}
```

成功 `200`：

```json
{
  "no": "BX20261120001",
  "title": "厨房水槽下面漏水",
  "category": "water",
  "category_name": "水电",
  "urgency": "urgent",
  "urgency_name": "紧急",
  "status": "processing",
  "status_name": "处理中",
  "worker": "李师傅",
  "due_at": "2026-11-20T13:30:00+08:00",
  "overdue": false,
  "rated": false,
  "created_at": "2026-11-20T09:30:00+08:00"
}
```

失败 `409 conflict`：

```json
{
  "code": "conflict",
  "message": "这张工单已经验收过了",
  "detail": "这张工单已经验收过了"
}
```

- 编号待 B 在计划表里补。72 小时没验收的自动完成（B5-03）。

### `POST /api/resident/tickets/{no}/rating`

请求：

```json
{
  "stars": 5,
  "tags": [
    "上门准时",
    "修得好"
  ],
  "comment": "李师傅很耐心"
}
```

成功 `201`：

```json
{
  "no": "BX20261120001",
  "stars": 5,
  "tags": [
    "上门准时",
    "修得好"
  ],
  "comment": "李师傅很耐心",
  "created_at": "2026-11-20T09:30:00+08:00"
}
```

失败 `409 conflict`：

```json
{
  "code": "conflict",
  "message": "这张工单已经评价过了",
  "detail": "这张工单已经评价过了"
}
```

### `GET /api/resident/notices`

请求：

```json
{
  "before": null
}
```

成功 `200`：

```json
{
  "items": [
    {
      "id": 12,
      "title": "11 月 25 日停水通知",
      "published_at": "2026-11-20T08:00:00+08:00",
      "excerpt": "因管道检修，3 栋、4 栋 11 月 25 日 9:00–15:00 停水。",
      "pinned": true
    }
  ],
  "next": null
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

### `GET /api/resident/notices/{id}`

成功 `200`：

```json
{
  "id": 12,
  "title": "11 月 25 日停水通知",
  "published_at": "2026-11-20T08:00:00+08:00",
  "excerpt": "因管道检修，3 栋、4 栋 11 月 25 日 9:00–15:00 停水。",
  "pinned": true,
  "body": "<p>因管道检修……</p>"
}
```

失败 `404 not_found`：

```json
{
  "code": "not_found",
  "message": "这条通知已经撤下了",
  "detail": "这条通知已经撤下了"
}
```

### `GET /api/resident/activities`

成功 `200`：

```json
{
  "items": [
    {
      "id": 7,
      "title": "重阳节社区包饺子",
      "starts_at": "2026-11-28T14:00:00+08:00",
      "ends_at": "2026-11-28T16:30:00+08:00",
      "place": "社区活动中心一楼",
      "capacity": 30,
      "signed": 21,
      "left": 9,
      "status": "open",
      "status_name": "报名中",
      "mine": false
    }
  ]
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

### `GET /api/resident/activities/{id}`

成功 `200`：

```json
{
  "id": 7,
  "title": "重阳节社区包饺子",
  "starts_at": "2026-11-28T14:00:00+08:00",
  "ends_at": "2026-11-28T16:30:00+08:00",
  "place": "社区活动中心一楼",
  "capacity": 30,
  "signed": 21,
  "left": 9,
  "status": "open",
  "status_name": "报名中",
  "mine": false,
  "for_whom": "全体居民",
  "body": "<p>一起包饺子……</p>"
}
```

失败 `404 not_found`：

```json
{
  "code": "not_found",
  "message": "没有这个活动",
  "detail": "没有这个活动"
}
```

### `POST /api/resident/activities/{id}/signup`

请求：

```json
{}
```

成功 `200`：

```json
{
  "id": 7,
  "title": "重阳节社区包饺子",
  "starts_at": "2026-11-28T14:00:00+08:00",
  "ends_at": "2026-11-28T16:30:00+08:00",
  "place": "社区活动中心一楼",
  "capacity": 30,
  "signed": 22,
  "left": 8,
  "status": "open",
  "status_name": "报名中",
  "mine": true
}
```

失败 `409 conflict`：

```json
{
  "code": "conflict",
  "message": "名额满了，下次早点来",
  "detail": "名额满了，下次早点来"
}
```

### `DELETE /api/resident/activities/{id}/signup`

成功 `200`：

```json
{
  "id": 7,
  "title": "重阳节社区包饺子",
  "starts_at": "2026-11-28T14:00:00+08:00",
  "ends_at": "2026-11-28T16:30:00+08:00",
  "place": "社区活动中心一楼",
  "capacity": 30,
  "signed": 21,
  "left": 9,
  "status": "open",
  "status_name": "报名中",
  "mine": false
}
```

失败 `409 conflict`：

```json
{
  "code": "conflict",
  "message": "活动已经开始了，不能取消",
  "detail": "活动已经开始了，不能取消"
}
```

### `GET /api/notify/inbox`

请求：

```json
{
  "before": null
}
```

成功 `200`：

```json
{
  "items": [
    {
      "id": 3301,
      "biz": "health",
      "title": "刘敏医生回复了您",
      "body": "……",
      "link": "/s/health/records",
      "created_at": "2026-11-20T09:30:00+08:00",
      "read": false
    }
  ],
  "unread": 3
}
```

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 按 id 倒序每页 30 条，`before` 传上一页最后一条的 id。

### `POST /api/notify/inbox/{message_id}/read`

成功 `204`：没有正文。

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```

- 标别人的消息不报错、也不生效。

### `POST /api/notify/inbox/read-all`

成功 `204`：没有正文。

失败 `401 unauthorized`：

```json
{
  "code": "unauthorized",
  "message": "登录已失效，请重新打开",
  "detail": "登录已失效，请重新打开"
}
```
