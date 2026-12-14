## Fixed

- **覆盖率门槛（§18.6 的按目录 / 按文件棘轮）补上执行者**（ISSUE #5444）。
  此前这批评据只剩按需的 `pnpm check:all` 会算 —— 而按需档不是出勤，
  于是「新增子域不设门槛」「门槛被写低」都只能等人某天跑一次才会响。现在拆成两条腿：
  - **判达没达到**（要覆盖率数据）：GA 每日档的 `单元测试` 与 `oneshot-unit.yml`
    的全量单测都显式带 `--enforce-coverage`（两处跨档同形、逐字相同）。这一档的红
    **次日**可见，当日由 GA 的失败立案变成 CNB 单 —— 暴露窗口写进了 §11.7 与 §18.6。
  - **判有没有登记**（零数据依赖）：新增 `scripts/gates/check-coverage-subdomain-thresholds.cjs`，
    挂在 `.githooks/pre-commit` 的 D0。它判 `src/lib` 的每个子域目录都被至少一个门槛桶
    命中、且整目录在 `coverage.include` 的收集面里（只登记桶不进收集面 = 门槛在报告里
    没有对象，`ui/file-picker.tsx` 的前车之鉴）。
    第一次跑就扫出两处真实缺口并按实测值补齐：`src/lib/app-settings/**` 整个子域一个桶
    都没有（实测 61.9 / 54.55 / 61.54 / 41.67 → 登记 60/50/60/40）、
    `src/lib/comfyui/**` 只有 7 条逐文件桶而 150 多份文件在面上无门槛
    （实测 67.85 / 72.38 / 67.85 / 54.78 → 目录级兜底 65/70/65/50）。
    口径不变：ISSUE #2669 否掉的是「整体百分比卡合并」，不是按子域登记的棘轮；
    登记处一条数字没动，`coverage.thresholds.autoUpdate` 仍然禁用。

- **`tests/coverage-readout.test.ts` 不再写死登记处的条数**（同一张单）。
  本条补的两条 glob 桶把登记处从 153 抬到 155，而那两个用例各自抄了一份 `153`
  ⇒ PR 档「受影响用例」在 `tests/coverage-readout.test.ts` 上当场红（实测）。
  用例现在只判「读得通、条目形态完整」，个数取自登记处本身；
  条数该不该变另有执行者（D0 的 `check-coverage-subdomain-thresholds.cjs`）。
  `docs/standards/11-测试与可观测性.md` §11.7 里那句「现在 config 有 153 条门槛」
  同源，一并改成不抄数字。
