## Added

- **第三方许可证合规进了每日档**：GA `daily.yml` 新增「第三方许可证合规（license:check）」step（`pnpm license:check`，预算 5m），此前只有按需档、没有定时执行者 —— 新增依赖带进禁入许可（AGPL / GPL / SSPL / BSL / 商业限制 / 专有）时没有任何机器路径当场知道。门格总账 daily 段与 `DAILY_GATE_EXECUTORS` 同批登记。
- **桌包随包附第三方许可证声明**：`scripts/build/third-party-notices.mjs` 从已装 npm 生产依赖的许可证正文与 `Cargo.lock` 的 registry 包渲染 `THIRD-PARTY-NOTICES.txt`，`build-desktop.mjs` 的 §第三方声明 写进 `src-tauri/static`；产物层 `REQUIRED_PAYLOAD_FILES` 核它在位，两层顶层白名单同批放行（两侧逐字同源由 `tests/dist-artifact-hygiene.test.ts` 钉住）。渲染确定（同一份输入两次逐字相同），同一段正文只印一次、版权行逐字保留。
