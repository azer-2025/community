# 物业管理后台（web/admin）

React + TypeScript + Vite。本地运行、构建见仓库根目录 `README.md`；代码规范见 `CLAUDE.md` 第 6 节。

## 目录

按功能分目录（B1-27～B1-30），两人加各自的页面时不用改同一个文件。

| 位置 | 内容 | 维护人 |
|---|---|---|
| `src/pages/<功能>/` | 一个页面一个目录：`index.ts`（页面登记）、`<功能>.tsx`（页面）、`<功能>.css`（本页样式） | 页面负责人 |
| `src/api/client.ts` | 请求方法 `api()`、`download()`、`saveFile()`，登录令牌，401 处理 | B |
| `src/api/<功能>.ts` | 该功能接口返回的数据类型，如 `api/tickets.ts` 的 `Ticket` | 功能负责人 |
| `src/components/` | 公共组件：`PageHead`、`Card`、`Stat`、`Badge`、`Segmented`、`Pager`、`Modal`、`Presence`、`Field`（`required` 必填星号、`error` 红字提示）、`Empty`、`Loading`、`ToastHost` / `useToast`、`useLoad`、`useValidation`（表单校验，见下）、`useImportFlow` / `ImportSteps` / `FileDrop` / `ImportDone`（「上传 → 预览 → 结果」三步导入）、`ActionBar`（贴底操作条）；页面从 `components/index.ts` 导入 | B |
| `src/styles/base.css` | 基础样式：颜色变量、布局、卡片、按钮、表单、表格、弹窗、轻提示 | B |
| `src/shell/` | 登录页、登录后的外壳（左侧菜单、页面路由、新告警弹窗与轮询） | B |
| `src/nav.ts` | 收集全部页面登记，生成路由和菜单；菜单分组 `GROUPS` | B |
| `src/App.tsx`、`main.tsx`、`session.tsx` | 登录状态、字典（`/api/meta`）、入口 | B |
| `src/format.ts`、`beep.ts` | 时间格式化、告警提示音 | B |

现有页面：

| 目录 | 页面 | 负责 |
|---|---|---|
| `pages/Dashboard/` | 概览 | B |
| `pages/Tickets/` | 工单看板 | B |
| `pages/Workers/` | 师傅与排班 | B |
| `pages/Alerts/` | 值班告警 | B |
| `pages/Elders/` | 老人与家属 | B |
| `pages/Handoffs/` | 人工坐席 | B |
| `pages/Notices/` | 通知与活动 | B |
| `pages/Houses/` | 房屋与居民；导入物业表（`HouseImport.tsx`，地址 `/houses?import=1`：上传 → 预览 → 结果） | B |
| `pages/Export/` | 数据导出 | B |
| `pages/Platform/` | 审计与计量 | A |
| `pages/Staff/` | 账号管理（新建、编辑、重置密码） | B |
| `pages/OpLogs/` | 操作日志 | B |
| `pages/Grid/` | 网格走访（网格员登录后的首页） | B |
| `pages/Policy/` | 政策库：列表、录入与上下架（`?id=`、`?new=1`）、Excel 导入（`?import=1`）、写入知识库 | B |
| `pages/Merchants/` | 商户审核：入驻资料、营业执照、门店与店员；通过、驳回、停用、恢复 | B |

## 新增一个页面

只加一个目录，不改 `App.tsx`、`nav.ts`：

```
src/pages/Patrol/
  index.ts      页面登记
  Patrol.tsx    页面组件（默认导出）
  patrol.css    本页样式（没有就不建）
```

`index.ts` 导出 `page`，格式见 `src/nav.ts` 的 `PageDef`：

```ts
import { Cctv } from 'lucide-react';
import type { PageDef } from '../../nav';
import Patrol from './Patrol';

export const page: PageDef = {
  path: '/patrol',
  label: '视频巡检',
  icon: Cctv,
  color: '#34c759',          // 菜单图标底色
  roles: ['manager'],         // 能看到的角色；[] 表示只有平台管理员；admin 能看到全部
  group: '报修',              // 菜单分组，必须是 nav.ts 里 GROUPS 的一个
  order: 30,                  // 组内排序，小的在前；现有页面用 10、20、30…，插在中间用 15、25
  component: Patrol,
};
```

可选字段：`badge`（菜单上的数字角标，现在只有 `alerts`、`handoffs`）、`home`（这些角色登录后默认进入本页）。

- 页面组件里 `import './patrol.css';` 引入本页样式。样式只写本页用到的类名，类名带本页前缀（如 `.patrol-*`），不改 `styles/base.css` 里已有的样式。
- 接口返回的类型写在 `src/api/<功能>.ts`，请求用 `api/client.ts` 的 `api()`。
- 公共组件不够用时提 Issue 给 B，不在页面里复制一份改。
- 要新的菜单分组，提 Issue 给 B 加进 `GROUPS`。

`index.ts` 没导出 `page`、分组不在 `GROUPS` 里、两个页面路径相同时，后台打开即报错（控制台能看到是哪个文件），不会悄悄漏掉菜单。

## 表单校验

表单页统一这样做（B2-02）：必填项 `Field` 加 `required`；每一项的错误算好交给 `useValidation`，点「保存」时先 `check()`，有错就在对应输入框下显示红字、不提交。第一次点保存之前不显示错误。

```tsx
const v = useValidation({
  name: needText(f.name, '姓名'),
  phone: f.phone && !isMobile(f.phone) && '手机号要 11 位，1 开头',
});
const submit = async () => {
  if (!v.check()) return;
  // 调接口……
};
<Field label="姓名" required error={v.err('name')}>…</Field>
```

后端的字段校验（422）是英文，`api/client.ts` 会换成中文提示兜底，但页面应先自己拦下。

平板（宽 768～1100）上表格比卡片宽时，卡片里可以左右滑动看全（`styles/base.css`），列多的表不用另做窄屏布局。

## 样式的先后

`main.tsx` 第一行引入 `styles/base.css`，各页面的样式随页面引入，排在基础样式之后，所以页面样式可以覆盖基础样式。拆分前后每个页面的计算样式逐元素比对过，完全一致（B1-29）。
