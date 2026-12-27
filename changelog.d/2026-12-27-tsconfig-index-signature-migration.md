## Changed

- tsconfig 严格开关迁移：按 TypeScript 诊断位置用语法树将索引签名点访问改为方括号访问（本批清掉不触发热点门禁的存量文件），并按诊断驱动把 exactOptionalPropertyTypes 存量由 1094 条清到 359 条（本仓可选声明显式补 `| undefined`、调用点省略或条件展开 undefined）；两枚开关待余下热点文件按规范拆分后统一打开。
