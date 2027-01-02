# 02. 账号与访问（FR-AU）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.2 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-AU-01 邮箱注册 / 登录

- 状态：已退役（登录页与邮箱注册 / 登录流程已按裁决移除，应用无需登录即可使用）
- 需求：登录页与邮箱注册 / 登录流程已删除，应用无需登录即可使用。
- 行为与验收：不存在 `/login` 路由与登录表单；访问应用直接进入工作区，
  不要求账号登录。
- 落点：`src/app/workspace/page.tsx`、`src/lib/auth-server.ts`

#### FR-AU-02 GitHub OAuth（桌包内不可用）

- 状态：已退役（无登录页与登录流程，GitHub OAuth 登录入口已按裁决移除）
- 需求：无登录页与登录流程，不再提供 GitHub OAuth 登录入口。
- 行为与验收：应用内无 OAuth 登录入口；无需第三方登录即可使用。
- 落点：`src/server/better-auth/config.ts`（历史配置保留，界面入口已移除）

#### FR-AU-03 本机单用户（无需登录）

- 状态：已上线（ISSUE #3827 调整）
- 需求：应用无需登录即可使用；无会话时统一回落演示用户。
- 行为与验收：`src/lib/auth-server.ts` 为唯一判决点；无会话请求不返回 401，
  tRPC / REST 按演示用户或已有会话用户处理。
- 落点：`src/lib/auth-server.ts`、`src/server/api/trpc.ts`

#### FR-AU-04 会话与端点限流

- 状态：已上线
- 需求：会话落 `session` 表；鉴权端点限流（auth 端点 10s/100 次、
  邮箱登录 10s/5 次、忘记密码 60s/3 次）。
- 行为与验收：超限返回可感知的错误而非无限等待；会话解析在 tRPC 上下文
  统一完成。
- 落点：`src/server/better-auth/config.ts`（rateLimit）、
  `src/server/api/trpc.ts`
