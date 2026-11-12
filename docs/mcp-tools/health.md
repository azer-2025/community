# hys-health 健康导诊（W3，AI 问诊 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| list_depts | — | 卫生服务中心名称 `center`、本中心科室 `depts[]`（科室 `dept`、各科医生 `doctors[]`：`id`、姓名、职称、擅长、是不是家庭医生 `family`） | 读 |
| doctor_schedule | `dept?`、`doctor_id?`、`day?` | 能约几天 `book_days`、按天的排班 `days[]`（日期、星期、出诊的医生和半天 `halves[]`：`half` am / pm、名称、时间、还剩几个能约的号 `left`） | 读 |

给家庭管家和导诊用（D-102、D-125）：居民问「中心有什么科」「X 医生哪天上班」「这周还有没有号」时照它答，不编医生、不编时间。科室、出诊时段、能约几天以 `docs/rules/health.md` 为准，工具不另定。

**查的是本中心公开的出诊信息**，不带居民身份，也不读任何人的问诊记录；居民没登录也能查。

**doctor_schedule**：不填参数是今天起 `book_days` 天内全部医生的排班；`dept` 只看一个科（取 `list_depts` 里的科室，不是本中心的科室返回 `invalid_argument`），`doctor_id` 只看一位医生（取 `list_depts` 返回的 `doctors[].id`，没有这位医生返回 `not_found`），`day` 只看一天（`YYYY-MM-DD`，北京日期，不在能约的那几天里返回 `invalid_argument`）。不出诊的医生、没人出诊的日子不列。`left` 只数 2 小时以后、还没约满的号；是 0 就说「这个半天约满了」。

不提供预约工具：预约在居民端「AI 问诊 → 预约挂号」里由本人选时间提交（D-102）；智能体说「可以在预约挂号里约」，不说「已经帮您约好了」。
