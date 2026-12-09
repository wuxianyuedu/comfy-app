## Fixed

- `GA 回调结论回读` 的 `answerLine()` 在「认不出归属」那一档造出 `no-unnecessary-template-expression` 回潮（#6436 现场）：
  `scripts/ci/ci-ga-verdict-readout.mjs` 把三元的字面量包进 `${…}` 再拼一个空串字面量，
  同时命中两条已清零规则 —— `typescript/no-unnecessary-template-expression`（`${expr}` 只包一个表达式）
  与 `eslint/prefer-template`（字面量 + 表达式拼接）。GA `heavy-gates` 的
  「已清零 oxlint 规则集」两格为此判红（`red 2 / 75`），PR #6436 因此被拦。
- 修法与 #2893 那条边界同源：**两段的写法各归各的形态** —— 三元结果先落成局部常量
  （`othersText`），整句回到**单模板字面量**，既不出现「只包一个表达式」的 `${}`，
  也不出现 `+` 拼接。输出字符串逐字等价，无行为变化。
- 判据：两条已清零规则的全仓复算（41 条 0 命中 / 3762 份文件）与
  `tests/ci-ga-verdict-readout.test.ts`（74 条）同批跑过。
