## Fixed

- `src/lib/core/config.ts` 的过期注释校正（ISSUE #5387）：删掉「当前唯一生产消费方是 `t._config.isDev`」
  这一已不存在的指向，改为当前事实——`config` 单例仅由类型契约自检与同域单测消费，业务代码按需直读
  `process.env` 或用 `CONFIG_ENV_DEFAULTS`；模块头部的「前端设置页与后端都从这里取」也改为
  「新增两侧共用的默认值时才从这里取」。`tests/core-spine-single-source.test.ts` 补断言防止具体消费方
  的过期陈述回流。生产代码零改动，死导出判据口径（同域单测算消费方）未变。\n\n
