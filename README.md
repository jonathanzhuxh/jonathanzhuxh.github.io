# jonathanzhuxh.github.io

个人主页与私人领域入口（GitHub Pages）。

## 结构

- `/`：公开主页与简历。
- `/private/`：私人领域入口，分为三行：**Profile**、**Personal Facility**（Newspaper、Career Studio）、**Private Project**（Private History、Project EPS）。
- `/private/login/`、`/private/recovery/`：密码与 Passkey（WebAuthn PRF）登录及档案恢复。
- `/private/settings/`：独立 Profile 页面，用于修改密码、管理通行密钥、导出 `vault.json` 与生成各应用公钥配置。

## 安全与加密模型

- **统一会话**：登录解密 `private/vault.json` 得到 32 字节主密钥，经 IndexedDB 不可导出密钥包裹后存于 `sessionStorage`（8 小时有效）。
- **公钥信封加密（`private/envelope.js`）**：所有私人应用共用同一套格式。发布端（`backup_obsidian` 的 GitHub Actions 或本机任务）只持有 RSA 公钥，无法解密；私钥由 Vault 派生密钥（HKDF）加密保存，任意设备登录后即可本地解密。
