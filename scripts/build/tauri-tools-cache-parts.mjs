/**
 * 那一份被钉住的东西的形状（`NSIS_PLAN` 的类型名，注入面与生产常量同源）。
 *
 * @typedef {typeof NSIS_PLAN} NsisPlan
 */

/**
 * 外部命令那一次调用的形状（`curl` / `tar`；测试注入假件的注入点）。
 *
 * @typedef {(cmd: string, args: string[]) => {status: number | null, stdout?: string, stderr?: string}} RunCmd
 */

/**
 * 被钉住的那一份 NSIS 工具。
 *
 * 必需件清单不是凑数：bundler 判定「这份缓存完整吗」用的就是这一族路径，缺任何一件它会
 * **先把整个目录删掉再重下**（本机实测读到过那句 `NSIS directory is missing some files.
 * Recreating it.`）—— 所以「补齐」必须按它的清单补，少补一件等于白补。
 */
export const NSIS_PLAN = {
  name: "nsis",
  version: "3.13",
  /** tauri 自己的落点（相对 `%LOCALAPPDATA%\tauri`）。 */
  cacheRel: "NSIS",
  /**
   * 两件公开资产的 URL + 哈希（直连 GitHub 取到的原物，2026-10-27 本机实测；
   * URL 与 tauri bundler dev 分支源码里钉的逐字一致）。
   */
  assets: {
    zip: {
      sha256: "ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8",
      bytes: 2_363_925,
      url: "https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip",
    },
    dll: {
      sha256: "5ba143b5db4a87d32d6e7802e033330aae56cbceabe0d1e3ba41948385ad4709",
      bytes: 34_304,
      url: "https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v0.5.3/nsis_tauri_utils.dll",
    },
  },
  /** dll 在缓存树里的落点（正斜杠写，比较时统一分隔符）。 */
  dllRel: "Plugins/x86-unicode/additional/nsis_tauri_utils.dll",
  required: [
    "NSIS.exe",
    "makensis.exe",
    "Include/MUI2.nsh",
    "Include/FileFunc.nsh",
    "Stubs/lzma_solid-x86-unicode",
    "Plugins/x86-unicode/additional/nsis_tauri_utils.dll",
  ],
};
