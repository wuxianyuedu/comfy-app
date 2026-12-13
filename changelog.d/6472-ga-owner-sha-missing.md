## Fixed

- **「认出了归属、只是记录里没有 sha」不再被念成「来路不明」**（ISSUE #6472）：
  现场（PR #6466 · `cnb-9kj-1k9fvtout5` · `GA 回调结论回读`，`stage-0` exit 2）退 2 的
  读数是

  ```text
  [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）
  [ga-readout]   回调 build=cnb-esh-1k9fvtda4 · state=error · 绑 sha=(未标) · 本跑 sha=8b06d33f
  ```

  而同一笔在 `build get-build-logs --sn` 下是**一条带 `title` 的记录**（尾巴 `(#6466)`）
  —— 归属链已经把它认成本跑的（`belongsToOtherRun` 那一层），缺的只是记录里那个 `sha`
  字段（平台回的是 `null`）。上一版把「读不到 sha」整体当成「认不出是谁的」，于是
  「认得出」的现场被念成「来路不明」，一笔本跑终态回调既折不成红、话术还指错方向。

  三处同批（fail-closed 方向一个字没松：这一档仍退 `2`）：

  ① **判据分开**：`readCallbackStatus` 新增 `ownerShaMissing`（终态 + 归属链回了记录 +
     自报 PR 号就是本跑 + 没有 sha），并从 `unrecognizedTerminal` 里**排除**
     `ownerIdentified` —— 「认得出」与「缺一枚对号证据」是两件事。
  ② **话术走自己那一档**：新增 `ownerShaMissingLines()`，念「认得出是本跑的、记录里
     没有 sha 字段」，下一动作是让派发侧把预合并 sha 送进 `env`（`GA_CALLBACK_SHA`），
     **不是**补读权（记录读到了，缺的是记录里那个字段）。回读侧据此一眼收工，不再把
     70m 预算花在一个已经落定的读数上。
  ③ **别把那枚「问过没答」的读数扫掉**：归属链认出一条**没有 sha** 的记录时，
     `unanswered` 里那一项要留着 —— `ownerAsked` 靠它把「认得出」与「根本没记录」分开；
     扫掉就会退回「照旧入账」，同一笔会被折成红。

  回归见 `tests/ci-ga-verdict-readout.test.ts` 的 `ISSUE #6472` 那一组（正控：认得出缺
  sha ⇒ `2` 且念对成因；负控：表里没有这一笔 ⇒ 照旧「认不出」；未终态两档都不成立）。

## Changed

- 同批按 R5（`check-infra-file-size.cjs` 的 900 行硬闸，无基线可登记）把
  `scripts/ci/ci-ga-verdict-status.mjs` 那一刀拆开：取值与认号原语（`field` /
  `pipelineIdOf` / `snOfTargetUrl` / `STATUS_PREFIX`）搬进 `ci-ga-verdict-ids.mjs`，
  「这一笔是谁的」那几层判据（`ownerOf` / `prOfBuild` / `belongsToOtherRun` /
  `callbackStageId` / `identityOfCallbackLog` / `CALLBACK_STAGE_NAME`）搬进
  `ci-ga-verdict-owner.mjs`。两份都从原入口原样再导出，既有 import 逐字不变。

- 收工话术同批按 R5 再拆一件：`ci-ga-verdict-verdict.mjs`（`finishLine` / `finishHints`）
  接管「终局那一行 + 为什么收工那几段」，readout 只把已判完的几枚读数交过去 ——
  每多一种「认不认得出来」的形态就多一段散文，那一截不该继续挤在轮询文件里。
