## Fixed

- 严格 nonce CSP 下，`next-themes` 的主题 class 初始化内联脚本此前没有 nonce，被浏览器 `script-src-elem` 拦截，首帧主题只能等水合后才生效。
- 根布局从 `proxy.ts` 注入的请求头读取 `x-nonce`，传给 `ThemeProvider` 的 `nonce` prop；主题内联脚本与其余框架脚本使用同一请求 nonce。
- 补充 CSP 形态契约测试，锁住请求头读取与 `ThemeProvider nonce` 传参。
