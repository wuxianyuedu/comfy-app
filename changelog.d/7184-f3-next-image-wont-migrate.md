## Changed

台账 F3 按评审结论改写并勾销：不迁 `next/image`（生产代码 `<img>` 只在 `media-thumbnail.tsx` 唯一出口，图片 src 为本机产物 / blob / 本地文件，不经 `/_next/image` 优化器；原评估单 6253 已关）；`nextjs/no-img-element` 在 TS/TSX 判决面是刻意关闭的（仅对 `*.config.*` 与 `scripts/**/*.js` 开），视图层裸写 `<img>` 由 `check-ui-primitives` 的 P18 硬闸守住；6 处 `<img` = 出口 1 处 + 5 个测试夹具。旧证据 `eslint.config.js:185-192` 已删，改为指向 `oxlint.parity.config.mjs` 与 P18。
