## Fixed

- **three VRM 预览忽略 `COMFYAPP_BLENDER_ENGINE` 且缺件报 500**：`code-film.ts::readVrmCharacter` 改走 `resolveBlenderEngineDir()`（与 Blender 主链同一载荷目录解析）拼 `<engineDir>/assets/vrm/<modelRef>.vrm`；读取失败转成可读 `TRPCError(PRECONDITION_FAILED)`（带 modelRef 与期望路径）。补 `code-film-router.test.ts` 用例：自定义引擎目录读取成功、缺文件返回 `PRECONDITION_FAILED`。
