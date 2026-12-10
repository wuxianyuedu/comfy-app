## Fixed

- `pnpm dev:log` 补上参数契约：`--help` 打印用法、不认识的参数点名拒绝（退 2），两者都不再静默拉起整套 dev server + db-sync；零参默认行为不变（#6377）。
