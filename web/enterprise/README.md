# 企业端（web/enterprise）

写字楼入驻企业用的电脑端（D-106）：企业知识库、办公助手、政策申报。地址 `/e/`，手机号 + 验证码登录（A2-39，验证码见 D-114）。

React + TypeScript + Vite，照管理后台 `web/admin` 复制（和商户端同样做法，D-201），依赖版本、`biome.json`、脚本和后台一致。代码规范见 `CLAUDE.md` 第 6 节。

```bash
npm ci --prefix web/enterprise
npm run dev --prefix web/enterprise     # http://127.0.0.1:5177/e/ ，/api 转发到 127.0.0.1:8100
```

开发模式下获取验证码不发短信，页面上直接显示验证码。联调企业和成员见 `backend/app/fixtures/data.toml`（`python -m app.fixtures` 重置）：钱联调 19900090041 在两家企业里（登录后选企业），是「联调科技有限公司」的管理员；孙联调 19900090042 是成员。

## 目录

| 位置 | 内容 | 维护人 |
|---|---|---|
| `src/services/<目录名>/` | 一个服务一个目录：`manifest.ts`（菜单登记）、`routes.tsx`（页面，默认导出）、其余文件自定 | 服务负责人 |
| `src/services.ts` | 收集全部 `manifest.ts`，生成左侧菜单和路由；菜单分组 `GROUPS` | A |
| `src/shell/` | 登录页、外壳（左侧企业名与菜单、当前成员）、`ServiceHost`（按需加载服务、没权限回首页） | A |
| `src/api/client.ts`、`src/api/enterprise.ts` | 请求方法 `api()`、企业端令牌（`hys-enterprise-token`）、401 回登录页；登录与成员的类型 | A |
| `src/components/`、`src/styles/base.css` | 公共组件和基础样式，从后台复制一份 | A |

现有服务：

| 目录 | 菜单 | 谁能看 | 负责 |
|---|---|---|---|
| `services/kb/` | 企业知识库（文档上传、可见范围、解析，A2-42～A2-44） | 全部（成员只看到对自己可见的文档；上传、改范围、删除只给管理员） | A |
| `services/office/` | 办公助手（会议录音转写，A2-60、A2-61） | 全部 | A |
| `services/members/` | 成员与部门（A2-40） | 管理员 | A |

## 新加一个服务

只加一个目录，不改 `services.ts`、`App.tsx` 和 `shell/`（A2-41）：

```ts
// src/services/policy-apply/manifest.ts
import { Landmark } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '政策申报',
  icon: Landmark,
  color: '#a2653a',
  group: 'work',          // services.ts 里 GROUPS 的 key：work 企业服务、manage 管理
  order: 30,              // 组内排序，小的在前
  roles: ['admin'],       // 能看的角色；不写 = 管理员和成员都能看
  children: [             // 子菜单，地址 /e/s/policy-apply/<path>；不写就没有子菜单
    { path: 'profile', name: '企业画像' },
    { path: 'match', name: '匹配结果' },
    { path: 'materials', name: '申报材料' },
  ],
  owner: 'B',
  load: () => import('./routes'),
};
```

- 服务地址是 `/e/s/<目录名>/`。`routes.tsx` 默认导出一个组件，子路由自己用 react-router 的 `<Routes>` 处理（相对路径，如 `<Route path="profile" …>`）。
- 有子菜单的服务：打开服务地址会进第一个能看的子页面；子菜单可以单独写 `roles`。
- 没权限的角色菜单里看不到，直接打开地址也会回首页。接口那边照样要按令牌判断角色（`deps.require_enterprise`），前端藏菜单不算权限。
- 当前成员和企业：`useSession().me`（`member`、`enterprise`），和 `GET /api/enterprise/me` 一样。
- `manifest.ts` 写错（没导出 `service`、分组不对、名字超过 8 个字、`roles` 写了别的角色、子菜单路径重复）时，企业端打开即报错，控制台能看到是哪个文件。
