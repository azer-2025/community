# D-004 「今天」和按天统计一律按北京时间

- 日期：2026-11-02
- 决定：库里存 UTC；凡是「今天」、按天切分的统计（报平安、看板、调用量、导出）都用 `timeutil.cn_today()` / `cn_date()` / `cn_day_start()`，不用 `date.today()` / `datetime.now()`。
- 理由：服务器是 UTC，北京时间 0–8 点会被算成前一天；ruff 的 DTZ 规则会拦住直接取本地时间的写法。
- 谁同意：A、B（2026-11-03 启动会确认）
- 关联：PR #4、`backend/app/timeutil.py`、`CLAUDE.md` 第 5 节
