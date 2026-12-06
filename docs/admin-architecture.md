# V2.1 作者登录与权限管理

博客入口为 https://liu-lujia.github.io/admin/ 。GitHub Pages 托管界面，blog-api Worker 负责 GitHub OAuth、身份验证和管理权限，D1 保存短期授权流程与会话。Worker 为独立服务，Pages 工作流仅发布博客。

## 在现有 Cloudflare Worker 上启用

1. 在 Cloudflare 控制台打开现有的 **blog-api**，记下当前部署版本，方便回滚。确认操作的是生产环境。
2. 进入 **Storage & databases → D1 SQL database**，创建数据库，例如 `blog-auth-v21`。打开该库的 Console，依次执行 [worker/schema.sql](../worker/schema.sql) 的全部 SQL。再次执行也是安全的。确认存在 `oauth_attempt`、`author_session` 两张表。
3. 回到 **Workers & Pages → blog-api → Bindings → Add binding → D1 database**。变量名填 **AUTH_DB**，选择上一步的数据库，保存。
4. 在 **Settings → Variables and Secrets** 核对原有生产环境配置。保留已有值，`GITHUB_CLIENT_SECRET` 类型必须为 **Secret**，`GITHUB_CLIENT_ID` 使用该 OAuth App 的 ID，`GITHUB_OWNER` 为 `Liu-LuJia`，`BLOG_URL` 为 `https://liu-lujia.github.io`。四个变量加 D1 绑定即可，无需新增签名密钥或 GitHub 个人令牌。
5. 在 GitHub 的 OAuth App 设置中确认回调地址完整匹配 `https://blog-api.liulujia.workers.dev/auth/callback`。若之前为同一应用授予过仓库权限，可先在 GitHub Settings → Applications → Authorized OAuth Apps 中撤销旧授权，再登录。新版只接受 `read:user`。
6. Worker 的 **Edit code** 中，将入口模块整体替换为 [worker/index.mjs](../worker/index.mjs) 的完整内容，保留 ES module 的 `export default`，点击 **Deploy**。这会移除旧演示路由。保持 workers.dev 生产地址启用。避免配置记录 Cookie、Authorization、回调查询串或上游响应正文的自定义日志。
7. 用未登录窗口直接访问 Worker 的 `/v2/session`，预期为 HTTP 401 和 `unauthorized`。404 表示仍是旧路由，503 和 `configuration` 表示需要检查绑定及环境变量。若使用 Cloudflare Access 或重定向规则，确保它们允许博客访问 `/v2/display` 以及浏览器顶层访问登录、回调和管理路径。
8. 在桌面和手机浏览器分别打开博客 `/admin/`，用作者账号登录。授权后应自动回到博客作者页，点击“进入作者管理”。返回公开列表应能看到作者管理入口。退出时在 Worker 管理页点“退出登录”，应回到博客，直接打开 Worker 管理页也应要求登录。用普通账号授权应得到 403；启用阻止第三方 Cookie 后重复作者流程。

## 会话和跨域行为

- 全程使用当前标签页的顶层导航。Worker 使用 Secure、HttpOnly、SameSite=Lax、Path=/ 的 `__Host-` Cookie，没有 Domain 属性。10 分钟 OAuth 流程同时校验 state、发起浏览器的随机 Cookie 和 PKCE S256。回调通过一条 D1 DELETE … RETURNING 原子消费，仅允许一次。
- GitHub code 仅在标准 OAuth 回调中短暂出现。Worker 用 POST 正文交换 GitHub Token，在服务端内存中调用 GitHub /user，并校验固定账号 ID **191879330** 与登录名。Token 不返回给浏览器，也不写入数据库。GitHub 的 client secret 由 Cloudflare Secret 保管。
- 作者会话为随机 256 位标识，D1 仅存其哈希和到期时间。绝对有效期一小时，每次访问管理页、会话 API 和编辑能力 API 均查库校验。退出需要同源 POST 并即时删除记录。到期立即失效，过期记录在后续登录时清理。
- Pages 本地仅保存一个随机的**显示编号**。唯一允许博客跨域读取的接口用该编号返回菜单是否可见及到期时间。该编号不是会话凭据，复制它最多能显示一个菜单，不能获取身份详情、进入管理页、退出或写文章。页面恢复前台时会更新菜单，持续打开的页面也会复查。被禁用的站点存储会影响显示编号和自动返回体验。
- Worker 私有 API 不开放跨域读取。Pages 发起状态查询时使用 `credentials: omit`；真正的管理页面位于 Worker，浏览器在顶层发送第一方 Cookie。错误响应不含 Token 或上游错误详情。

## 接口与后续编辑器

| 方法 | Worker 路径 | 用途 |
| --- | --- | --- |
| POST | /v2/login | 仅允许博客 Origin 提交表单，发起授权 |
| GET | /auth/callback | 校验授权并返回固定博客地址 |
| POST | /v2/display | 仅博客 Origin，显示状态，不能用于权限判断 |
| GET | /v2/author | 受保护的管理页，提供退出按钮 |
| GET | /v2/session | 同源作者会话和到期时间 |
| GET | /v2/editor/capabilities | 受保护，编辑和发布均为 false |
| POST | /v2/logout | 同源校验、撤销会话、清除 Cookie、返回博客 |

本版没有文章写入路由、仓库授权或发布令牌。后续编辑器需使用服务端作者校验、Origin/CSRF 保护、限定文件路径和基于 blob SHA 的并发控制。`src/admin/contracts.ts` 中的写入类型只是后续设计。

本地运行 `npm run verify`。其中 `tests/auth.test.mjs` 使用内存 SQLite 执行正式 schema 与查询，模拟 GitHub 换码与身份响应。生产绑定、真实 OAuth 授权和手机浏览器 Cookie 行为仍需按上述步骤验收。
