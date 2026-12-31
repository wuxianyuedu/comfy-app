## Changed

- **壳时效判据与运行期更新检测从 `mtime + size` 换成内容指纹**（`shellStaleWarning` 与
  `/api/update-check` 两处）。

  两处原先只读时间戳与字节数、不看内容：`git checkout` 换回旧版本、`touch` 一个没改过的
  文件、同一秒内的等长改写，都会给出与事实相反的结论（漏报「壳旧了」或误报「源码更新了」）。
  现在判据只认**内容 sha256**：

  - 壳时效（`scripts/launcher-core/shell-inputs.mjs` 的 `shellInputsHash`，`preflight.mjs`
    的 `shellStaleWarning` 消费）：五类壳输入（`tauri.conf.json` / `build.rs` / `src/` /
    `splash-assets/` / `icons/`）逐文件 sha256 再组合，与「编出这只壳时的指纹」比。指纹戳记
    `.comfy-shell-inputs.json` 与 exe 同目录（`target/` 下不入库），由
    `scripts/build/shell-input-stamp.mjs` 在编壳成功后写入 —— `build-tauri-release.ps1` /
    `build-standalone.ps1` / `build-all.ps1` 三处收尾步各调一次。**没有戳记**（手动
    `cargo build`、从 nightly 取回的壳）或戳记描述的已不是这只 exe（exe 的 mtime/size
    对不上）时退回 mtime —— 降级而不是失效。
  - 运行期更新检测（`src/lib/shell/update-check-scan.server.ts` +
    `~/lib/shell/shell-inputs-hash.server` 的 `hashFileContent`）：每份文件的指纹就是其内容
    sha256；`/api/update-check` 路由瘦成基线定格 + 调判据。不用「mtime 相同就跳过重算」的
    加速键（那等于把结论又压回时间戳）：本机实测全量哈希 ≈8 ms（75 个文件 / 5.5 MB），
    30s 轮询无压力。

  ## 判据与反向复算
  - `tests/shell-stale-content-hash.test.ts`：有戳记时 touch 不报旧壳、等长改写 + mtime 钉回
    原值仍报旧壳、exe 被换过退回 mtime、无戳记照旧按 mtime；戳记读写四态。
  - `src/lib/shell/update-check-scan.server.test.ts`：touch 不算改过、等长改写 + 钉 mtime 仍
    算改过、换回旧内容不算改过、增删文件算改过、`target/` 等目录被跳过。
  - `src/lib/shell/shell-inputs-hash.server.test.ts`：内容哈希只认字节、读不到回 null。
  - `tests/shell-gate.test.ts` 的「判据集合与 `shellStaleWarning` 同源」改从
    `SHELL_INPUT_PATHS` 取（清单搬家到 `shell-inputs.mjs`）。
