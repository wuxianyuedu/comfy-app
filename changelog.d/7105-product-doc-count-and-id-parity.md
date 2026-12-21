## Changed

- **产品文档的「计数 / 编号」类漂移一次性收口，承重的数字挂上确定性对账**（产品文档
  `feature-catalog.md` / `feature-specs.md` / `overview.md` + `docs/workshop-mcp.md` /
  `docs/guide-console.md` / `README.md` / `AGENTS.md`）。

  **计数**：工坊 MCP 工具数统一到 24（`server.registerTool(` 实际注册数 —— 原来文档里
  23 / 17 / 20 三种写法并存，工具表还漏了 4 个工具）；工作区视图数统一到 28
  （`WorkspaceView` 联合类型 = `NAV_ITEMS` 27 + `PROJECTS_ENTRY` 1；overview §4.1
  的全局项 21 / 侧栏列 19 / 配置面 20 三联数字同源，全局项表补上漏掉的 `codefilm`）；
  资产分类数统一到 8（`ASSET_CATEGORIES`，feature-catalog 的两处「七分类」改八并补列
  「特效」）；`docs/guide-console.md` 的「七组三十多条」改成「七组四十多条」
  （`CONSOLE_PRESETS` 实测 7 组 42 条）；lint 规则数：README 的「384 条」过时、AGENTS 的「819 条」是对的
  （按判决配置去重后「至少有一处非 off」的规则名数，与 oxlint 自报的 `with 819 rules` 同口径），
  README 改成 819。

  **编号与结构**：`feature-specs.md` 补回被 `#2622` 那次改动吞掉的 `#### FR-QA-02
  角色一致性口径` 标题、删掉行尾粘着的一段残句；目录的 FR-AL 编号与规格统一（子目录
  树形管理 = FR-AL-05，新增 FR-AL-04 按参数一键重生成与资产手工上传一条，FR-AL-06
  的目录行从 §2.23 装饰库的表格里移回 §2.18 资产库）；补齐 5 条只有目录没规格的
  （FR-WP-09 / 10 / 11、FR-AG-06、FR-EF-04）与 9 条只有规格没目录的
  （FR-WS-13 / WF-16 / WF-25 / WF-26 / CS-05 / LM-10 / ST-07 / ST-08 / AL-07）——
  两侧编号集合现在相等（184 = 184），索引文档的「175 条」随之改 184。

- **新增 `tests/product-doc-number-parity.test.ts`**：承重数字与编号的确定性对账（不写死
  任何数字，全部从现场推导）—— 工具数 == `registerTool` 注册数且工具表逐行列全；视图数
  == 导航注册表（含 overview §4.1 的三联数字与全局项表）；分类数 == `ASSET_CATEGORIES`；
  目录编号集合 == 规格标题编号集合；lint 规则数 == 判决配置现场数（按 oxlint 的规范化别名
  折叠后 819）。

## Fixed

- **`docs/workshop-mcp.md` 的工具表自称「逐条列全」却漏了 4 个工具**：补上
  `workshop_preview_script_impact` / `workshop_apply_script_impact` /
  `workshop_estimate_run` / `workshop_get_run_status` —— 这张表现在与
  `registerTool` 的注册集合逐字相等（由新用例守着）。
- **`docs/product/feature-specs.md` 缺 `#### FR-QA-02` 标题**（角色一致性的正文直接
  接在 FR-QA-01 后面，按号去查会查空）：标题补回，行尾那句残句删掉。
