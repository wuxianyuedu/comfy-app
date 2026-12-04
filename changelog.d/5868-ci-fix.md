## Fixed

- **PR #5868 的 CI 剩下的两档红**（其余同类问题也已随 #5996 一并收掉，这里只留本支独有那两条）：
  - 依赖审计：`dompurify` 3.4.17 → 3.5.1（advisory #1251537，`<3.5.0` 受影响）。直接依赖，
    按 `patched_versions` 取最小可达修复版，不走 overrides。
  - tRPC 挂载面「每条 procedure 都要有执行者」红在 `llm.workshopAdaptersPreview` /
    `llm.workshopAdaptersTest` 两条新口上：补 `llm.test.ts` 用例，覆盖预览的图/视频分道、
    解析失败折成 `ok:false`、真实测试的读数回传与失败归类（鉴权 / 端点 / 请求体 / 产物提取 /
    响应结构），以及两个口的入参闸。

判据一条没放宽；其余红经 `base-check` 复算为 origin/master 基线自带（gpg 签名环境、
docs 候选卫生等），不在本支修。
