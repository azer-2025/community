# D-222 预约排号：门店开排号、开预约，居民在周边好店店铺页取号、约时段

- 日期：2026-11-12
- 决定：
  - 商户端路线图 P3 ⑭「预约排号」。规则 `docs/rules/shop.md`「预约排号」「排号状态」「排号操作」「预约状态」「预约操作」。
  - **设置**（店长，「经营 → 接单 → 预约排号」最下面）：每家门店分别开排号、开预约；预约一格 15、30 或 60 分钟，一格最多约 1～10 位。没设过的门店都是关的，居民看不到。表 `shop_booking_setting`（一家门店一行）。
  - **排号**：门店开了排号、正在营业，居民在店铺页「取号」，号码每家门店每天从 1 起；看得到自己的号、前面还有几位，可以「不排了」；同一家门店同时只能排一个号。商户「叫下一位」按号码顺序叫「等叫号」的，对还在排的号点「到店了」「过号」。表 `shop_queue`。
  - **预约**：门店开了预约，居民在店铺页选今天起 7 天里的一天、一个时段（按营业时间分格，过了的、约满的约不了），可以写备注；同一家门店同一天只约一个时段。商户选一天看谁约了几点，点「到店了」「没来」「取消」（取消要写原因，居民看得到）；居民也能取消还没到的。表 `shop_booking`。
  - 商户看到的居民和接单一样，只有楼栋和手机尾号。店员只管本门店，改不了设置。改设置、取消预约记操作日志（D-221）。
  - 没来、过号只记录，不扣分、不限制下次。
  - 演示数据：小林理发开了排号和预约（每格 30 分钟、2 位），今天有一串号，今天起 4 天有预约；老街坊早餐铺只开了排号。
  - 接口：商户端 `GET /api/merchant/shop/booking`、`PUT /booking/{store_id}/setting`、`POST /booking/{store_id}/call`、`POST /queue/{id}/{serve|skip}`、`POST /bookings/{id}/{arrive|no_show|cancel}`；居民端 `POST /api/resident/shops/{store_id}/queue`、`POST /queue/{id}/cancel`、`GET /{store_id}/slots?day=`、`POST /{store_id}/bookings`、`POST /bookings/{id}/cancel`，店铺页多了 `booking`。
- 理由：理发、早餐这类店高峰要排队，居民在家取号、看前面几位就不用干等；理发按时段约最常见。时段从门店营业时间算，商户不用另排一张表。
- 没选：叫号时给居民发短信、推送（要 A 的消息通知接居民端，一期先在店铺页看）；预约付定金（等 A 的支付）；按服务项目、按师傅约（一期只按门店）。
- 谁同意：用户（2026-11-12，「之后做 P3 ⑭ 预约排号、海报、操作日志」）、B；`shop` 是 B 的域
- 关联：D-215、D-218、D-221；`backend/app/services/shop_booking.py`、`backend/tests/test_shop_booking.py`、`web/merchant/src/shell/Booking.tsx`、`web/resident/src/services/shops/pages/BookingCard.tsx`
