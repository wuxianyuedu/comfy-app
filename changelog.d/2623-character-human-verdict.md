## Added

- 角色卡评审弹窗接入人工裁决：人通过即跳过该角色返工；否决时可选「重提取」或「定向改写」，并记录 rev 快照。
- 工坊编辑 / AI 润色角色卡时 `rev` 自增；旧人工裁决随 rev 变大自动失效。
- 规划器新增 `redo_character`：自动评审下把「人否决且快照新鲜」的角色纳入重做；引擎按 mode 走单角色重抽或定向改写，成功后 rev +1、旧定妆照按需清理。
- 新端点 `run.setHumanCharacterVerdict` 与客户端封装；角色卡裁决复用共享 `HumanVerdictRow`。
