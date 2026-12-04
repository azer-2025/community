# D-249 社区三模块（闲置出租 / 社区活动 / 邻居达人）一期范围

- 日期：2026-12-04
- 决定：一期只做「真跑通、不碰钱」的三块：活动报名（占名额、候补、核销）、闲置物品短借（申请-同意-归还）、邻居达人（档期锁、预约、完成评价）。房屋车位、押金、资金托管、信用分免押、公众号通知全部推后。
- 理由：
  - 现有代码已有求助单状态机（`CommunityHelpOffer` + `HELP_FLOW`）和站内信，活动/借还/预约都能长在这套上，不需要新造轮子。
  - 押金与托管要牌照、对账、退款、纠纷处理，而支付目前是 mock；一旦上线收钱，出问题就是资金事故。
  - 芝麻分/微信支付分免押需要第三方合作协议与资质审核，短期拿不到。
  - 微信模板消息依赖公众号授权（A3-03，未做），一期用站内信，进 App 看红点，够用。
  - 报名/接单/预约的并发问题靠数据库原子更新（`where joined < capacity` / `where status='open'` / `where state='free'`）解决，不引入新中间件。
- 谁同意：B 提出并实施；A 待评审（改动只涉及居民端社区域，不影响商户端与网关）

## 影响面

- 新增表：`community_event`、`community_event_signup`、`community_item`、`community_rent_order`、`community_talent`、`community_talent_slot`、`community_talent_order`
- 新增规则：`EVENT_STATUS`、`ITEM_STATUS`、`TALENT_SLOT_STATE`（与 `docs/rules/community.md` 双写）
- 新增接口：`/api/community/events*`、`/api/community/items*`、`/api/community/talents*`
- 复用：`CommunityHelpOffer`（适老求借）、`CommunityMessage`、`notify.send`、`jobs.every`

## 不做什么

- 不收押金、不做资金托管、不接信用分
- 不做房屋/车位直租（涉合同与产权核验）
- 不做实时推送（用 10 秒轮询）
- 不做微信模板消息（等 A3-03）

## 验收

见 `docs/design/community-v5-contract.md` 第六节，8 条 e2e 用例全部写成测试并跑通。
