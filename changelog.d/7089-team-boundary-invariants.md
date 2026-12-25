## Changed

- **FR-TM-01 团队形态边界表与阶段出口判据（#7089）**：
  - `docs/product/team-architecture-roadmap.md` 新增 §2.1 逐项边界表：三条本机不变量（本机 SQLite 表结构、`src/lib/media/output-paths.ts` 产物目录布局、项目 / 镜头数据模型）与团队必须改项（身份入口、存储位置、队列归属、审批 / 审计、分享权限、本机先行能力），逐项标注阶段、对应 FR-TM 与前置；后续 FR-TM-02 ~ 07 均可在表内取到阶段与前置。
  - 新增 §2.2 身份入口现态：当前无登录页 / 登录开关、无会话回落演示用户（FR-AU-03）；身份入口作为阶段 ② 第一项，不是回滚移除登录流程的裁决。
  - 新增 §3.1 三阶段出口判据：阶段 ③（共享存储与 Render Farm）要求真实多机环境读数与 host 档（FR-QE-02）前置；`docs/product/feature-specs.md` 的 FR-TM-01 与 `feature-catalog.md` 同步登记。
  - 新增 `tests/fr-tm-01-boundary-table.test.ts`：核对边界表的不变量 / 必须改项、FR-TM-02 ~ 07 的阶段与前置映射、身份入口声明、三阶段出口判据及 FR-TM-01 规格同步。
