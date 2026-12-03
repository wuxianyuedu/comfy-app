## Fixed

- **项目环境体检改用 `pnpm doctor:env`**（ISSUE #5899）。pnpm 12.4.1 的裸 `pnpm doctor` 会执行包管理器内建的安装环境诊断，同名 `package.json` 脚本不会运行；此前 README、指南和下一步提示却把它当作项目十项体检入口。
- 保留 `doctor` 脚本供 `pnpm run doctor` 显式调用，新增 `doctor:env` 指向同一个 `scripts/doctor/doctor.mjs`；三态判定、退码、`--fix` 边界均未改变。文档、PowerShell 提示与跨平台动作表统一改用不受内建命令影响的入口，并由真实 pnpm 子进程回归钉住。
