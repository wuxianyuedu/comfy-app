## Fixed

- **代码成片 VRM `characters[].modelRef` 未按内置白名单校验**：`builtin-characters.ts` 收口 `VRM_MODEL_IDS`（`seed_san` / `vrm1_constraint_twist`）并以 `z.enum` 校验 `modelRef`，未知值 / `../` 越界路径在合同解析期带 `characters[i].modelRef` 路径拒绝；`code-film.ts::readVrmCharacter` 与 `vrm_character.py::_vrm_path` 再做一次白名单防御校验，避免路径拼接越出 `assets/vrm/`。补 `tests/codefilm-vrm-schema.test.ts` 未知值/越界值用例。
