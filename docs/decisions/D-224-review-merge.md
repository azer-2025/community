# D-224 店铺评价合并：入驻门店到店买单的评价商户也能看、能回，两个店铺页同一个分数、互相能跳

- 日期：2026-11-12
- 决定：
  - Issue #174 第 3.1、3.2 条，A 回复「全部同意」。规则 `docs/rules/shop.md`「评价」（新增「评价来源」表）、`docs/rules/nearby.md`「评价」。
  - **两处来的评价**：周边好店线上下单的 `shop_review`（D-217），和「社区 → 附近」店铺页到店买单的 `nearby_review`（D-118，入驻门店 `nearby_shop.store_id` 指向 `merchant_store`）。每条带来源 `source`：`shop` 线上下单 / `nearby` 到店买单（`rules/shop.py` `REVIEW_SOURCES`）。两处的编号各自从 1 起，回复、拟回复都要带来源。
  - **(a) 商户端「社区 → 点评」两处一起看**：按时间混排，每条标来源；到店买单的显示买单金额和配图。平均分、差评数、没回复的差评数两处合起来。两处都能回复（`POST /api/merchant/shop/reviews/{source}/{id}/reply`，原来的 `/reviews/{id}/reply` 去掉了，只有商户端自己在用），记操作日志「回复评价」（D-221）。
  - **AI 店长**：`list_reviews` 两处一起返回，每条有 `source`；`draft_review_reply` 加参数 `source?`（默认 `shop`）；到店买单的草稿 `kind` 是 `nearby_review_reply`，和线上下单的 `review_reply` 分开，确认卡片不会认错。内部接口 `/api/internal/shop/reviews/{source}/{id}/draft`。`docs/mcp-tools/shop.md` 和提示词跟着改。
  - **(b) `nearby_review` 加 `reply`、`reply_at`、`reply_by`、`draft`、`draft_at`**（和 `shop_review` 一样），迁移 0044。附近店铺页的评价下面显示「商家回复」。
  - **(c) 评分合起来算**：入驻门店的 `nearby_shop.rating_sum`、`review_count` 把 `shop_review` 也算进去（`nearby.recount`，居民线上评一单时也重算）；周边好店店铺页的评分用同样两处合起来的数。两个店铺页显示同一个分数、同样的条数。
  - **评价列表**：周边好店店铺页列两处的评价（标来源，到店买单的带配图）；附近店铺页还是只列到店买单的（「全部」后面的数是到店买单的条数），下面一行「评分还算上了 N 条在周边好店线上下单的评价，去看看」。
  - **3.2 互相跳**：周边好店店铺页多一行「看大家说 · 到店买单」去附近的店铺页（店铺页返回 `nearby_shop_id`）；附近店铺页底栏多一个「在线下单」去周边好店的店铺页（店铺返回 `store_id`）。
  - 演示数据：入驻门店（老街坊早餐铺、小林理发）到店买单的评价，差评一多半、好评三成店长回复过，最近 2 天的差评留着没回；评分连线上下单的一起重算。服务器补灌 `python -m app.seed.shop`。
- 理由：同一家店居民在两个地方评，商户只看得到一半、两个页面分数对不上。表各留各的（两种评价的资格、期限、字段不一样），只在读的时候合起来，改动最小。
- 没选：把两张表合成一张（两边的评价资格和字段不同，A 的附近商圈已有一套写评价、带图、「大家说」，合表要大改）；「大家说」把线上下单的评价也拿去总结（线上的多半只有星没有字，先不动 A 的总结）。
- 改到 A 的代码：`models/nearby.py`（加字段、`NearbyShop.store` 关系）、`services/nearby.py`（`recount` 算上线上下单的、`online_review_count`）、`serial/nearby.py`（`store_id`、`online_reviews`、评价的 `reply`）、居民端 `community/pages/Shop.tsx`、`community/api.ts`、`community.css`、`docs/rules/nearby.md`。(b) 在 #174 里说好由 B 改、A 审；3.2 附近这一侧原本说好 A 改，和 (b) 是同一个页面，就一起改了，请 A 审时看一下。
- 谁同意：A（Issue #174，2026-11-12「全部同意」）、B
- 关联：D-118、D-217、D-221；`backend/app/services/shop_review.py`、`backend/tests/test_shop_review_merge.py`、`web/merchant/src/shell/Community.tsx`、`web/resident/src/services/shops/pages/Store.tsx`、`web/resident/src/services/community/pages/Shop.tsx`
