# D-129 报修照片：居民直传、中台压缩、按人给临时链接，工单处理记录改引用照片表

- 日期：2026-11-12
- 决定：
  - **上传接口**（A3-20）：照 `docs/resident-api.md` 约定做 `POST /api/resident/uploads`、`POST /api/resident/uploads/{file_id}/complete`，和后台 `/api/storage/uploads` 同一套两步直传（D-100），用途 `service` 现在只有 `tickets`（报修、对话发图）。类型不对返回 `415 unsupported_type`、超大小返回 `413 too_large`：`services/storage.py` 原来这两种都回 400，按错误码表（D-126）改成 415 / 413，所有服务的上传一起改（文字提示不变）。确认时中台转正、压成长边 1600 的大图和长边 540 的缩略图（WebP，沿用 D-118 的 `services/photos.py`），原图留着不外发；手机上传前还会先缩到长边 2048。
  - **存储与谁能看**（A3-21）：存储按北京日期分目录、随机文件名（A1-49 已有），桶不公开。新表 `ticket_photo` 记原图、大图、缩略图和上传人（迁移 0041）；确认上传只给上传人本人临时链接，别人的 `file_id` 按不存在返回 404；报修只能用自己传的、还没用过的照片。挂到工单上以后由能看工单的接口给链接，链接 30 分钟失效（`rules/tickets.py` 的 `PHOTO_LINK_TTL`）。
  - **工单处理记录的照片改结构**：`ticket_event.photos` 原来是地址列表（B1-18），改成引用 `ticket_photo`（`TicketEvent.photos` 变成关系），工单详情输出每张 `{id, thumb, url, width, height}`。原来列里只有演示数据的三张示意图（`web/admin/public/demo/*.svg`），随列一起删掉，演示数据的完工记录不再带照片；师傅端完工拍照（B，W4）用同一张表。
  - **建单带照片**：内部接口 `POST /api/internal/tickets` 和工单 MCP `create_ticket` 的 `photos[]` 从地址改成 `file_id`，最多 6 张（`rules/tickets.py` 的 `REPAIR_PHOTOS_MAX`，原来代码里的技术上限 9 张去掉）。
  - **拍照组件**（A3-22）：居民端公共组件 `components/PhotoPicker.tsx`（`usePhotoPicker(max)` + `<PhotoPicker>`）：拍照 / 从相册选（底部弹出）、选完马上传、缩略图上显示进度、失败点一下重传、点开全屏看（左右滑）、删除、最多 6 张；上传走新的 `api/uploads.ts`。先接在 `/r/demo/` 对话的报修确认卡片上：对话里发的照片自动带进去，卡片上还能再拍、删。
  - **后台显示**（A3-23）：工单详情处理记录里显示缩略图，点开看大图，同一条记录的几张能左右切换（键盘左右键也行）。
  - 规则写进 `docs/rules/tickets.md`「报修照片」一节，`test_rules_tickets.py` 比对张数、大小、格式、两种长边、链接时长。
- 理由：照片拍的是居民家里，桶不公开、链接会过期，才能做到「别人拿不到」；只存地址的话，地址发出去就一直能看。工单里存照片表的引用，看的时候按人现签链接，师傅端、居民「我的工单」以后也照这个给。错误码按 D-126 的表走，前端才能按 `code` 区分「太大」「格式不对」。
  没选：把签好名的链接存进工单（过期就坏，泄露了一直能看）；原图直接给后台看（几 MB 一张，测试服务器出网只有 1 Mbps）；照片地址和照片表两种并存（演示示意图没有真实价值，留着要多一套判断）。
- 谁同意：用户（2026-11-12，要求做 A3-20～A3-23）、A；待 B 确认（改了 B 的 `ticket_event.photos`、后台工单详情、`test_ticket_batch.py`、工单演示数据）
- 关联：计划表 A3-20～A3-23、B1-18；D-100、D-118、D-126；`docs/resident-api.md`、`docs/rules/tickets.md`、`docs/mcp-tools/ticket.md`
