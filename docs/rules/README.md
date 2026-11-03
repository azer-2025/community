# 业务规则

一个功能域一个文件，与代码 `backend/app/rules/<域>.py` 一一对应（文件名相同）。改规则时文档和代码在同一个 PR 里一起改，`backend/tests/test_rules_<域>.py` 会比对两边，不一致 CI 失败；`test_rules_pairing.py` 检查两边文件一一对应。

规则需物业确认，找物业确认由 B 负责。新增功能域的规则：加 `docs/rules/<域>.md`、`backend/app/rules/<域>.py`、`backend/tests/test_rules_<域>.py` 三个文件，不改其他域的文件。
