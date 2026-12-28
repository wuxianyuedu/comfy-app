## Fixed

- 根布局显式 `await connection()` 强制动态渲染，并关闭 `cacheComponents` / PPR：`#7454` 的逐请求 nonce + `strict-dynamic` 只发在响应头，而 PPR 静态壳在构建期生成、页面脚本标签拿不到请求 nonce，被浏览器全部拦截，桌面安装包主窗口停在「工作区加载中」骨架且设置/更新入口无法使用。Next 官方明确 PPR 与 nonce CSP 互斥，因此恢复逐请求动态渲染后 proxy 的 nonce 才能写进框架与页面脚本标签，生产包恢复水合；`tests/next-cache-components.test.ts` 与 `tests/app-metadata-and-csp-shape.test.ts` 锁住该形状（#7584）。
