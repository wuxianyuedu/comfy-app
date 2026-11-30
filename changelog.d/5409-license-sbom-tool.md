## Added

- `pnpm sbom:generate`：从 pnpm 许可清单与 Cargo.lock 生成本地 CycloneDX SBOM，不引入新依赖、不联网（#5409）。
- `pnpm license:check`：许可证白名单 / 禁入判据，deny 退码 1、unknown 只记账（#5409）。
