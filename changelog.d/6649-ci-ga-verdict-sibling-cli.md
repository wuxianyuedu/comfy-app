## Added

- **GA 判决族：三个兄弟 CLI 的进程入口判据**（ISSUE #6649）。这一批先在 `tests/**` 的
  「0 引用」清单上用覆盖率把**真空白**与**只是没被直接点名**分开（`readOption` / `sendCallback` /
  `readRunShas` / `readCallbackSnList` / `writeTitle` / `pipelineIdOf` 经 `main()` 带着跑，有命中），
  再补真空白里能靠判据解决的那一条：`ci-ga-verdict-judge.mjs` / `-placeholder.mjs` / `-title.mjs`
  三份的 `main()` 与尾部 `invokedDirectly` 守卫**一次都没被执行过** —— 它们自己的用例都在调内层函数，
  谁也没经过「被平台起起来」这一形，而那一层正是「退码怎么写回去」的唯一现场。
  `tests/ci-ga-verdict-cli-contract.test.ts` 扩 6 条：judge 同源绿 ⇒ 0 / 同源红 ⇒ 1 / env 全空 ⇒ 2
  （只折 env、零网络）；placeholder 前提全缺 ⇒ 2 且三条原因逐条念、`--dry-run` ⇒ **0**
  （占位腿不发请求就算跑完 —— 与回读格那档相反，这一对差异必须钉住）；title 不在 actions runner 上
  ⇒ 2、零请求。同批把 `SCOPED_ENV` 扩到 `GA_*` / `CNB_COMMIT` / `GITHUB_EVENT_PATH`：平台会注入
  `GA_VERDICT`，不清空则 judge 那几条会被宿主环境判成绿。
