# Branch Chat

[简体中文](./README.md) | [English](./README.en.md)

面向深度探索的云端 AI 对话画布。用户可以从任意已完成节点继续分叉，在需要时把多条探索路径显式合并，并为每个节点自由选择模型。

## 项目状态

- 产品需求：已完成，当前版本为 [PRD v0.6.0](./PRD.md)
- 发布版本：[v0.2.0](./CHANGELOG.md)（多根节点画布、大纲折叠、矢量导出与品牌图标）
- 工程实现：核心功能、自动化测试、生产构建和云端单节点部署基线已落地
- 架构决策：[ADR-0001](./docs/adr/0001-architecture.md)
- 架构说明：[docs/architecture.md](./docs/architecture.md)
- 工程规范：[AGENTS.md](./AGENTS.md)

## 技术栈

- pnpm workspace + TypeScript 5.9
- Web：React 19、Vite 8、React Router 6、TanStack Query 5、React Flow 13、React Markdown、Lucide
- Server：Node.js 22、Express 5、SQLite（better-sqlite3）、Zod、Nodemailer
- 测试：Vitest、Testing Library、Supertest

## 本地开发

### 环境要求

- Node.js 22 或更高版本
- pnpm 11.25（可通过 `corepack enable` 启用）
- 安装 `better-sqlite3` 所需的本地编译工具链（没有预编译二进制时）

### 启动

```bash
pnpm install
cp .env.example apps/server/.env
openssl rand -base64 32
```

将生成的随机值填入 `apps/server/.env` 的 `APP_ENCRYPTION_KEY`，并设置强密码的 `ADMIN_EMAIL` 与 `ADMIN_PASSWORD`。开发环境默认使用 `EMAIL_DELIVERY_MODE=console` 和 `ALLOW_DEV_EMAIL_PREVIEW=true`，注册或重置密码页面会直接展示开发验证链接。

```bash
pnpm dev
```

- Web：<http://localhost:5173>
- API：<http://localhost:3001>
- 健康检查：<http://localhost:3001/api/health>
- 默认 SQLite 文件：`apps/server/data/branch-chat.sqlite`（由 `DATABASE_PATH` 控制）

## 验证命令

```bash
pnpm validate
```

`pnpm validate` 会依次运行 TypeScript 类型检查、ESLint、提交信息校验脚本测试、服务端测试、Web 测试和生产构建。也可以单独运行：

```bash
pnpm typecheck
pnpm lint
pnpm test:server
pnpm test:web
pnpm test:scripts
pnpm build
```

## 云端部署

当前版本采用单 Node 进程部署：生产模式下 Express 同时提供 `/api/*` 和构建后的 Web 静态资源，SQLite 数据文件放在持久化卷上。当前版本不支持多实例水平扩展；多实例需要后续的 PostgreSQL 适配器和共享任务协调机制。

### Docker Compose 部署（可选）

仓库提供多阶段生产镜像和 Compose 配置，适合在已安装 Docker 的单机环境中部署。镜像以非 root 的 `node` 用户运行，将 SQLite 数据持久化到 `/data`，并通过 `/api/health` 做健康检查。

```bash
cp .env.docker.example .env
openssl rand -base64 32
```

将生成的随机值填入 `.env` 的 `APP_ENCRYPTION_KEY`，替换 `ADMIN_EMAIL`、`ADMIN_PASSWORD`、`APP_ORIGIN`、`EMAIL_FROM` 和 `SMTP_*` 等占位配置。`.env` 已被 Git 忽略，请勿提交真实密钥。生产环境应保持 `SESSION_COOKIE_SECURE=true`，并在应用前使用反向代理终止 TLS、转发 `X-Forwarded-*` 请求头。

```bash
docker compose up -d --build
docker compose ps
curl http://localhost:3001/api/health
docker compose logs -f branch-chat
```

停止并移除容器（保留数据卷）：

```bash
docker compose down
```

`branch-chat-data` 命名卷保存 `/data/branch-chat.sqlite`。除非确认不再需要数据，不要执行 `docker compose down -v`。升级镜像时重新执行 `docker compose up -d --build`；单节点 SQLite 约束不变，不要为同一个数据卷启动多个应用实例。

### 直接 Node 部署

```bash
pnpm install --frozen-lockfile
pnpm build
NODE_ENV=production pnpm start
```

生产环境至少需要配置以下变量，具体模板见 [.env.example](./.env.example)：

| 变量 | 生产要求 |
|---|---|
| `NODE_ENV` | 必须为 `production` |
| `PORT` | 服务监听端口，默认 `3001` |
| `DATABASE_PATH` | 指向持久化卷，例如 `/data/branch-chat.sqlite` |
| `APP_ORIGIN` | 对外 HTTPS 源站，例如 `https://chat.example.com` |
| `SESSION_COOKIE_SECURE` | `true` |
| `SESSION_TTL_DAYS` | 登录会话有效期，默认 `30` |
| `APP_ENCRYPTION_KEY` | 32 字节 base64 或 64 位十六进制密钥，必须稳定保存 |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | 部署初始化管理员账号和强密码，放入密钥管理服务 |
| `EMAIL_DELIVERY_MODE` | `smtp` |
| `SMTP_HOST` 等 | 可用的 SMTP 投递配置与 `EMAIL_FROM` |

部署注意事项：

- 使用反向代理终止 TLS，并将 `X-Forwarded-*` 头转发给应用；生产模式已开启 `trust proxy`。
- `APP_ENCRYPTION_KEY` 变化会导致已保存的模型密钥无法解密，轮换前需要重新录入相关模型密钥。
- `ALLOW_DEV_EMAIL_PREVIEW` 和 `ALLOW_PRIVATE_MODEL_URLS` 在生产环境会被强制关闭。
- 通过 `/api/health` 做存活检查，并定期备份持久化卷。
- 进程重启时，尚未完成的生成任务会标记为“已中断”，已生成的部分内容会保留，用户可在原节点重试。

## 产品定位

Branch Chat 是可云端部署的多账号 Web 应用。每个账号拥有独立的个人工作区，数据保存在云端并跨设备同步。

核心模型是一张有向无环的对话图，而不是线性聊天记录：

- 一个画布可以有一个或多个根节点，每个根节点由用户提问直接创建。
- 任意已完成节点都可以继续提问并产生新的分支。
- 已完成节点的原始问题和回答不可修改，只允许修改展示标题。
- 多条已完成分支可以显式合并到一个新节点；合并保留共同上下文、各来源分支、来源顺序和嵌套合并结构。
- 只有已完成节点可以作为父节点、合并来源或导出目标。

## 核心能力

| 领域 | 能力 |
|---|---|
| 账号与工作区 | 邮箱注册、验证、登录、退出、找回密码、账号删除、数据导出、账号隔离、云端同步 |
| 节点与生成 | 创建多个根节点、从已完成节点分叉、服务端生成、停止、失败保留、原地重试 |
| 画布与导航 | 自动布局、新节点就近母节点或来源节点定位、节点拖动与尺寸调整、连线连接点跨边拖动调整、按可用空间自适应内容并渲染 Markdown 回答、节点右键菜单、祖先链高亮、多选、框选、大纲视图、大纲节点展开与收起、节点定位 |
| 显式合并 | 至少 2 个来源、来源数量不设上限、来源排序、共同上下文预览、嵌套合并 |
| 上下文与预算 | 发送前预览、兄弟分支排除、token 预算、70% 和 90% 提醒、超预算阻止 |
| 模型选择 | 系统模型、管理员按用户授权模型、用户自有模型；每个节点独立选择模型并记录实际模型 |
| 管理员后台 | 模型配置、系统模型设置、按用户授权、启停模型、撤销授权、密钥替换和操作审计 |
| 导出与备份 | 当前视野矢量 SVG 与 PDF、当前上下文 Markdown、子树 Markdown、模型总结、账号 JSON 备份与恢复 |
| 安全与隐私 | 账号数据隔离、管理员最小权限、模型密钥服务端加密、日志和导出脱敏 |

## 关键产品规则

- 节点如何分支、合并、排序和删除由用户决定；系统不设来源数量上限，不自动移除用户选中的节点。
- 一个画布可包含多个独立根节点，不同根节点之间没有连线且上下文互不继承。
- 删除非叶子节点时明确提示将一并删除的子树，由用户确认后执行。
- 模型切换只影响新节点，不重写已完成节点；节点保存实际使用的模型和来源。
- 管理员撤销模型授权或停用模型后，历史节点保持可读、可导出，新调用必须改选当前可用模型。
- 系统模型和管理员授权模型使用服务端管理的凭据；用户自有模型使用用户自己的密钥。
- 管理员后台不得展示用户会话正文或用户自有模型密钥。
- 上下文预算超过所选模型可用输入上限时阻止提交；其余节点管理选择不做额外产品限制。
- 节点位置、尺寸、连线连接边与连接点位置调整按会话保存在当前浏览器，不修改会话数据、导出或账号备份，也不跨设备同步。
- 当前视野矢量导出在浏览器本地按导出时的视口裁剪生成 SVG 或 PDF，不修改选择、节点布局或云端数据。
- 当前版本不支持离线编辑。网络不可用时阻止产生服务端写入，并保留当前页面草稿；页面重新聚焦、刷新或恢复连接后会读取服务端最新数据。

## 文档导航

- [PRD.md](./PRD.md)：产品目标、范围、交互、规则、边界和验收标准
- [AGENTS.md](./AGENTS.md)：工程协作、提交粒度、commit log、测试、安全和 Definition of Done
- [docs/architecture.md](./docs/architecture.md)：运行时拓扑、数据库、上下文模型、生成流程、安全边界和部署
- [docs/adr/0001-architecture.md](./docs/adr/0001-architecture.md)：云端多账号架构决策和模块目录映射
- [.env.example](./.env.example)：开发和生产环境变量示例

## 暂不包含

- 团队空间、多人实时协作、评论和共享只读链接
- 实时推送、离线编辑、OAuth/SSO、除模型配置与授权外的运营管理后台和详细审计日志
- Agent 自主执行、工具调用、联网搜索、知识库和 RAG
- 富文本编辑、移动端和平板专门适配
- 编辑已完成问答或原地重新生成已完成回答
- 跨会话引用、跨会话合并、自动分支推荐和双链对比
- 自动模型路由、模型额度与计费系统
- 第三方广告或产品行为分析
