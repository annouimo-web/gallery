# Gallery

Annouimo 陈列室的独立业务后端。公开展示与私人管理前端归 [website](https://github.com/annouimo-web/website)，业务数据由 Cloudflare D1 保存，长期备份归 [gallery-storage](https://github.com/annouimo-web/gallery-storage)。

## 当前主线

第一轮模拟前端已审核，当前集中建设 Gallery 后端。D1 为唯一权威数据源；GitHub 保存完整业务 JSON 快照。已落实六张业务表、独立完成事实（允许完成日期未知）、作品级计量及日常存储操作。使用原生 SQL 和 D1，无 ORM。备份及声明式修改方案设计已收敛，日常新增 ID 已统一。下一阶段由 Codex 集中实现分离的公开/私人 Worker 接口、备份恢复和人工审核维护机制；历史迁移先调研，后端验收后再接入 Website。尚未配置或部署新 Worker，也未迁移生产数据。

- [核心业务模型](src/domain/model.ts) · [数据库结构](migrations/0001_initial.sql) · [高层存储操作](src/storage/index.ts) · [公开范围](src/domain/public.ts) · [业务设计](docs/design.md)
- [备份契约](src/backup/model.ts) · [修改方案契约](src/maintenance/model.ts) · [本阶段实现交接](docs/agents/backend-handoff.md)
- 本地测试：Node.js 24，先执行 `npm install`，再执行 `npm test`（Miniflare 独立内存 D1，不使用生产凭证）。仅领域测试：`npm run test:domain`。
- [组织级架构](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md) · [协作约定](https://github.com/annouimo-web/.github/blob/main/docs/collaboration.md)
- [GitHub 写入性能实验（历史探索）](docs/agents/github-storage-benchmark/README.md)：验证直接写入的可行性，后续选型已改为 D1 权威存储，复用直接写入能力进行 GitHub 备份。
- [旧实现归档](https://github.com/annouimo-web/gallery/tree/eb2d8862c0d339a9902c7cb9c734740305ec756c)：仅用于按需查阅和迁移，旧 Worker 和 D1 在完成迁移前保留。

`dev` 为新后端的长期开发分支；重要阶段经人工明确批准后才合入 `main`。当前 main 为旧实现归档，不代表新后端已上线。
