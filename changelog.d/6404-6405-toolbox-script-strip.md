## Fixed

- **工具台页面用例的 script 剥离改用 DOM（#6404 / #6405）**：`tests/toolbox-page.test.ts` 原先用 `replaceAll(/<script[\s\S]*?<\/script>/gu, "")` 剔除 body 里的脚本，CodeQL 报 `js/bad-tag-filter`（漏大小写混写）与 `js/incomplete-multi-character-sanitization`（嵌套输入单趟替换可残留）。改为按大小写不敏感的 `<body>` 边界取正文，放进 inert `<template>` 解析后按 DOM 节点删 `script` / `link`；新增用例覆盖 `<SCRIPT>` 与嵌套输入。CodeQL 下一次分析应不再命中。
