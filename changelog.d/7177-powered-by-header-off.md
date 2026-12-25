## Fixed

- `next.config.js` 显式 `poweredByHeader: false`：此前 Next 默认在每个响应里回 `X-Powered-By: Next.js`，本应用（本地桌面壳 + 自用 dev server）没有任何地方需要它，属白送的框架与版本指纹。同批新增 `tests/next-config-security-headers.test.ts` 钉住这一行，并钉住另一半取舍 —— `typescript.ignoreBuildErrors: true`（双 TS 别名所迫）开着时，键上方必须写着「类型正确性由独立 `tsc --noEmit` 门禁保证」，防止有人悄悄把类型检查整个关掉。安全台账 C7 随之从「未决缺口」改为「已取舍」并出表。`experimental.useTypeScriptCli: true` 这个钉死项未触碰。
