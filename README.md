# Gallery

Annouimo 陈列室的独立业务后端。公开展示与私人管理前端归 [website](https://github.com/annouimo-web/website)，业务数据由 Cloudflare D1 保存，长期备份归 [gallery-storage](https://github.com/annouimo-web/gallery-storage)。

## 当前主线

陈列室已于 2026-12-09 正式上线，转入日常使用与按需维护。公开目录位于 [主站](https://www.annouimo.com/gallery/)，私人管理位于 [管理端](https://admin.annouimo.com/gallery/)。`annouimo-gallery` 通过分离的 Service Bindings 提供公开读取与私人管理；`gallery-db` 是唯一权威数据源，私有 `gallery-storage` 保存完整业务快照。历史迁移、正式 JSON 修改方案及真实 GitHub 备份均已验收。

- [陈列室维护约定](docs/maintenance.md)（AI 集中维护入口）
- [正式上线与维护交接](docs/agents/production-handoff.md)

- [历史迁移程序与隔离验收](docs/agents/historical-migration-delivery.md)
- [核心业务模型](src/domain/model.ts) · [数据库结构](migrations/0001_initial.sql) · [高层存储操作](src/storage/index.ts) · [公开范围](src/domain/public.ts) · [业务设计](docs/design.md)
- [备份契约](src/backup/model.ts) · [修改方案契约](src/maintenance/model.ts) · [后端实现阶段交接](docs/agents/backend-handoff.md)
- [历史后端交付记录](docs/agents/backend-delivery.md) · [Worker 入口](src/worker.ts)
- 本地使用 Node.js 24，执行 `npm ci`、`npm run check` 和 `npm test`。测试包含 Wrangler dry-run 构建、隔离 Miniflare D1、Service Binding RPC 和模拟 GitHub。
- [组织级架构](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md) · [协作约定](https://github.com/annouimo-web/.github/blob/main/docs/collaboration.md)
- [GitHub 写入性能实验（历史探索）](docs/agents/github-storage-benchmark/README.md)：验证直接写入的可行性，后续选型已改为 D1 权威存储，复用直接写入能力进行 GitHub 备份。
- [旧实现归档](https://github.com/annouimo-web/gallery/tree/eb2d8862c0d339a9902c7cb9c734740305ec756c)：仅用于按需查阅；旧 Worker 已退役，旧 D1 `media-tracker-db` 暂留，不参与正式业务。

`dev` 为长期开发分支；重要阶段经人工明确批准后才合入 `main`。正式 Worker 名称以 `wrangler.jsonc` 为准。
