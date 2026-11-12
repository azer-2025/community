# D-126 居民端接口约定：核心接口放 /api/resident/，出错统一返回 code + 中文 message

- 日期：2026-11-12
- 决定：
  - **接口清单与示例**（A3-07、A3-08）：写在 `docs/resident-api.md`。登录、绑定、上传、对话、工单、评价、通知活动这些居民端核心接口统一放在 `/api/resident/` 下（和 B1-08～B1-10 原型里写的 `/api/resident/me`、`/api/resident/notices`、`/api/resident/tickets/{no}/rating` 一致）；已经做好的各服务接口留在 `/api/<服务>/`，不搬。每个接口写清负责人、计划编号、状态（已有 / 待做），一个成功、一个失败示例。
    做接口时字段以文档为准：可以加字段，改名、删字段先改文档、两人同意。`tests/test_resident_api_doc.py` 拦「标了已有但没有」「已经做了还标待做」、缺示例、示例错误码和状态码对不上。
  - **错误码**（A3-09）：所有端的接口出错都返回 `{"code", "message", "detail"}`。`code` 按 HTTP 状态码定（`app/errors.py` 的 `CODES`，13 个），要单独区分的业务错误用 `errors.Fail` 另给（现在只有 `not_bound`）；`message` 就是接口里 `HTTPException` 写的中文提示，字段校验没过（422）的由中台翻成中文；`detail` 保持原样，老代码照旧能读。
  - 居民端 `api/client.ts` 的 `ApiError` 加 `code`，提示改读 `message`；断网、超时的 `code` 是 `network`。
- 理由：原型阶段 A、B 各自写的接口地址散在原型的数据表里，先定一份清单和示例，后面分头做的时候不用再对；错误码按状态码定、提示仍由各接口自己写，不用改现有几百处 `HTTPException`，又让前端能按 `code` 区分要跳登录、跳绑定还是只提示。
  没选：每个接口自定一套数字错误码（要维护对照表，前端还得翻译）；把 `detail` 换成新格式（后台、商户端、运营端读的是 `detail`，一次全改风险大）；把已有服务的接口搬到 `/api/resident/` 下（只改地址没有好处，还要两边一起改）。
- 谁同意：用户（2026-11-12，要求做 A3-07～A3-09）、A；待 B 确认（A3-09 的完成标准是 B 评审通过）
- 关联：计划表 A3-07～A3-09；B1-08～B1-10 原型；D-100、D-102、D-207；`docs/resident-api.md`、`backend/app/errors.py`
