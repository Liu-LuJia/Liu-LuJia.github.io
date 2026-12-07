# V2.2 作者编辑器部署与验收

现有 OAuth App 继续校验作者身份。新建的 GitHub App 只负责读取文章和写入仓库。Pages 部署博客和可下载的 Worker，Cloudflare 运行编辑器、私有 API 及 D1。

## 1. 在 GitHub 安装发布应用

1. 登录 Liu-LuJia，打开 GitHub 头像 → Settings → Developer settings → GitHub Apps → New GitHub App。选择一个未使用的名字，Homepage URL 填 `https://liu-lujia.github.io/`。
2. 关闭 Webhook 的 Active。用户授权回调、设备流程与用户授权请求均可留空或关闭。安装范围选 **Only on this account**。
3. Repository permissions 中 **Contents → Read and write**。保留自动附带的 Metadata 只读权限，其他权限选 No access。无需 Actions、Workflows 或 Administration 权限。
4. 创建后在 General 记录 **App ID**。在 Private keys 选择 **Generate a private key**，将下载的 PEM 保存在本机受保护位置。编辑器支持 GitHub 原始 PEM 及 PKCS#8 格式。
5. 在 **Install App → Install → Only select repositories** 中仅选择 `Liu-LuJia/Liu-LuJia.github.io`。安装后进入个人 Settings → Applications → Installed GitHub Apps → Configure。地址末尾 `/settings/installations/数字` 的数字是 **Installation ID**。
6. 保留仓库现有 Pages 的 **GitHub Actions** 部署来源。若 main 的规则禁止应用直接写入，发布会失败且草稿保留。核对规则后由仓库所有者决定是否允许此 App 写入 main。

## 2. 升级现有 Cloudflare Production

1. 记下 **Workers & Pages → blog-api → Deployments** 里当前成功运行的 V2.1 版本，以备回滚。
2. 进入 **D1 SQL database → blog-auth-v21 → Console**，执行下面的建表语句一次。原有 OAuth 与会话表继续使用。

```sql
CREATE TABLE IF NOT EXISTS article_draft (
  owner INTEGER NOT NULL, slug TEXT NOT NULL, data TEXT NOT NULL,
  revision INTEGER NOT NULL, modified INTEGER NOT NULL, base_sha TEXT,
  busy_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,slug)
);
```

3. 确认 blog-api 的 Production 仍将该数据库绑定为 `AUTH_DB`。在 **Settings → Variables and Secrets** 增加下表三项。原有四项 OAuth 配置沿用现值。

| 变量 | 类型 | 填写内容 |
| --- | --- | --- |
| GH_APP_ID | Text | GitHub App 的数字 App ID |
| GH_INSTALLATION_ID | Text | 该仓库安装记录的数字 ID |
| GH_PRIVATE_KEY | Secret | 完整 PEM 文本，包含 BEGIN、END 和实际换行 |

4. 下载 [完整 Worker 模块](https://liu-lujia.github.io/downloads/blog-worker.mjs)。也可在仓库用 Node 24 执行 `npm ci`、`npm run build:worker`，使用 `public/downloads/blog-worker.mjs`。这个文件已包含 Worker、编辑器、预览器与样式，可直接用于 Cloudflare 的 **Edit code**。用完整内容替换现有入口，点击 **Deploy** 并确认生产版本。源码 `worker/index.mjs` 依赖其他模块，控制台部署请使用打包产物。
5. 继续使用既有的安全日志配置。应用错误日志仅含随机诊断编号、固定原因与状态。Cloudflare 自身的 invocation logs、traces 与 Logpush 仍应避免采集 OAuth 回调查询串、Cookie、Authorization 和请求正文。私钥只需输入 Cloudflare Secret。

## 3. 登录与验收

1. 在无痕窗口打开首页和文章，管理入口应隐藏。直接访问 Worker 的 `/v2/editor/drafts` 应返回 401。
2. 从 [作者登录页](https://liu-lujia.github.io/admin/) 用现有账号登录。首页会出现“文章管理”，文章页会出现“编辑文章”。点击入口后在 Worker 顶层页面操作；登录 Cookie 以第一方方式发送。
3. 打开“新建文章”，按需修改自动生成的文章路径。路径在首次保存后固定，支持英文小写字母、数字和连字符。填写标题、日期、分类、摘要及标签。在正文试写公式、围栏代码与图片。图片工具插入 Markdown 图片地址，可使用 HTTPS 或博客已有的 `/images/…`。外部图片预览会请求图片主机。
4. 稍停后显示“草稿已保存 · 私有”。返回列表，再次打开草稿核对内容。手机可点“编辑 / 预览”；宽屏可同时查看两栏。预览使用原生 MathML 显示公式，发布页面沿用现有的 KaTeX 和双色代码高亮。
5. 用准备公开的文章测试发布。先取消确认，核对仓库没有新提交；再次点击并确认发布。到 [Actions](https://github.com/Liu-LuJia/Liu-LuJia.github.io/actions) 查看此次提交的部署结果。成功后从博客打开文章，检查正文、归档和标签。删除已发布文章也会创建 main 提交并触发部署。丢弃私有草稿只会删除 D1 中对应版本。
6. 两个窗口打开同一份草稿。先在一个窗口保存，再在另一个窗口修改，应提示版本冲突。若直接在 GitHub 更新了文件，旧草稿发布也会提示冲突。保留当前文本，复制需要的修改，再从最新版本重做合并。退出后编辑 API 应返回 401。

## 权限边界与恢复

管理页的「页面」区域可编辑公开关于页和首页欢迎栏，两者分别对应固定文件 `src/site-content/about.md`、`src/site-content/welcome.md`。两处均支持私有草稿、发布确认和版本检查。顶栏可切换深浅色，管理页会记住本浏览器的选择。

用「仓库文章」标题栏右侧的加号新建文章。列表显示标题、文章日期及字数，字数按 Markdown 正文中的 Unicode 文字和数字统计。点击草稿行末的图标可发布或删除私有草稿。从仓库文章行删除已发布文章时，已有的私有草稿会保留。

- 发布服务每次核验 V2.1 的作者会话。写请求另外要求 Worker 精确 Origin、JSON 和会话绑定的 CSRF 请求头。安装令牌在服务端按需要签发，仅申请该仓库的 Contents 权限。
- 所有文章写入都限定在 `main:src/content/blog/<slug>.md`。本版管理这个目录顶层的标准路径文章，草稿属性及正文序列化后、最终 Markdown 文件分别限 1.9 MB（UTF-8 字节）。发布保留已有文章的扩展 frontmatter 字段。未发布内容留在 D1，自动保存不触发 GitHub 提交。
- 草稿按版本条件写入，发布期间有短时写锁，GitHub 更新和删除携带原始 blob SHA。GitHub 写入失败保留草稿。Actions 在提交后异步运行，若构建失败，到 Actions 查看失败步骤，修订后重新提交。
- 若需回滚，进入 Cloudflare Deployments 并选择先前 V2.1 版本。保留 D1 表可在重新启用 V2.2 后继续读取草稿。需要停用仓库写权限时，可在 GitHub 暂停 App 安装。
- 本地执行 `npm run verify`。桌面和触控视口回归执行 `npm run test:editor-browser`，可用 `CHROME_PATH` 指向 Chromium 或 Edge。GitHub Actions 还会在 Linux workerd 上测试 D1、OAuth、编辑页和并发草稿保存。

[GitHub App 安装令牌与权限](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) · [GitHub Contents API](https://docs.github.com/en/rest/repos/contents) · [Cloudflare Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
## 首页右栏的格子

在「文章管理 → 页面 → 编辑首页欢迎栏」中，点正文工具栏的「＋ 新增格子」，替换已选中的标题，再填写正文。再次点击可继续往下添加。点「预览」查看分隔线，确认后点「发布」。也可以在两段内容之间空一行，单独写一行 `---`，再空一行开始下一格。格子的上下顺序与正文一致。
