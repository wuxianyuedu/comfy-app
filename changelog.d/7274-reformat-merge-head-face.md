## Fixed

- `syntheticMergeRange` 现在按 `HEAD === CNB_COMMIT` 识别 PR 头检出，不再被「源分支 tip 自身是 merge commit」的父数误判成合成预览而记成没判（导致重档静态判据 CI 红）。
