## Fixed

- **统一出网 `safeFetch` 跨源重定向不再转发凭据与请求体**：此前每一跳都用原始 `requestInit`
  重新 `fetch`，只在 301/302/303 删了 `content-length` / `content-type` —— 一次跨源重定向就能把
  `Authorization: Bearer <API Key>` 原样送给重定向目标主机，307/308 还会把 POST 方法与请求体一起带过去。
  现在把重定向策略收成纯函数 `applyRedirectPolicy`（`src/lib/network/redirect-credential-policy.ts`）：
  跨源（scheme / host / port 任一不同）一律摘掉凭据头（`Authorization` / `Proxy-Authorization` /
  `Cookie` 一族与 `x-api-key` 这类命名族，非凭据头保留）；跨源时 `https → http` 降级、以及带请求体的
  方法（307/308 转发 POST）直接拒绝；同源跳转的方法、请求体与请求头原样保留。用例
  `src/lib/network/safe-fetch-redirect-credentials.test.ts` 用本地双服务模拟 302 / 303 / 307 / 308
  跨源跳转，并覆盖同源跳转、两跳不复活与降级拒绝。
