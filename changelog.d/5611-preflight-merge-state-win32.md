## Fixed

- **`ship-preflight-merge-state` 在 Windows 上不再必红**（#5611）：`withTarStub()`
  写的是**无扩展名** `sh` shim，Windows 的 `spawnSync("tar")` 按 PATHEXT 解析不到它、
  落到系统 `tar.exe` 解出空树，导致三条依赖解包的接线用例必红。
  按同族 `ship-merge-state.test.ts` 的 POSIX-only 口径，给这三条加
  `it.skipIf(process.platform === "win32")` 并写明原因；其余四条接线用例在 Windows
  照跑，Linux/macOS 与 CI 仍覆盖全部七条。
