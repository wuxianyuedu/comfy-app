## Fixed

- GA 每日档「API 文档生成与自检」转红：typedoc 收尾 0 errors / 2 warnings，而这一格的政策是「注释质量的红不许静默放行」，有 warning 即红。两条各自定性：① `executor-finalize-failure.ts` 的模块头把主件那份注释整块搬了过来，里头留着 `{@link complete}` —— 本文件并不 import `complete`，链接在作用域内解不到（规范里「跨模块看不见，是拆文件带过去的」那一类），改成无链接表述并注明为什么不给链接；② `workshop-run-status-tool.ts` 的 `WorkshopOrchestrator` 是工具注册函数的窄结构契约，调用方不按名引用它，刻意不收进公开文档面，用 typedoc 自己的 `intentionallyNotExported` 口径收口（与该清单里既有的四份内部结构类型同档）。本地重跑该格：4807 份产物 / 721 个模块页，通过。
