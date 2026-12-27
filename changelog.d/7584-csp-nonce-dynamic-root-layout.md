## Fixed

- 根布局显式 `await connection()` 强制动态渲染：`#7454` 的逐请求 nonce + `strict-dynamic` 之前只发在响应头，静态预渲染页的 script 标签没有 nonce，被浏览器全部拦截，桌面安装包主窗口停在「工作区加载中」骨架且设置/更新入口无法使用。根布局切到动态渲染后 Next 会把 proxy 的 nonce 写进框架与页面脚本标签，生产包恢复水合；根布局同时声明 `instant = false`，满足 Cache Components 对逐请求阻塞路由的要求，避免 `/_not-found` 预渲染中断构建；`tests/app-metadata-and-csp-shape.test.ts` 锁住该形状（#7584）。
