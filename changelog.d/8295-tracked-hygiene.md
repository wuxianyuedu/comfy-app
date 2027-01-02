## Changed

- **移除被跟踪的 4 个 `%SystemDrive%` Windows 缓存数据库**：从 git 索引删除并补齐 `.gitignore`
  （`%SystemDrive%/`、`docs/api/`、`*.db` / `*.sqlite` / `*.ldb` 等）。
- **新增提交物卫生硬闸 `check-tracked-hygiene`**：禁止被跟踪路径含未展开变量（`%VAR%` /
  `${...}` / `$NAME`）、非资产目录数据库二进制、非资产路径超过 5MB 的二进制；资产目录（public /
  docs / fixtures / blender assets / icons）不判。接入 pre-commit D0 与门禁文档，补正反样本用例。
