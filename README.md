# Lujia 的个人博客 · V2.2

Astro 静态博客，部署到 <https://liu-lujia.github.io>。

## 已实现

灰色浅色/深色主题与紧凑布局。首页默认按时间倒序，支持图标切换正序/倒序并记住选择；归档按时间倒序显示；归档提供「全部 / 各分类」单行横向滚动筛选栏，不另占一行显示分类标题。标签页按英文/拼音首字母分组，显示文章数及 A–Z 索引。顶栏固定且紧凑，搜索框在图标旁横向展开，结果显示在当前页内容区，可按 Esc 或收起按钮返回原位置。文章页隐藏全站导航，以细线框分隔信息、正文和目录，提供返回箭头。另有 Markdown、中文全文搜索、文章目录、代码高亮和复制、KaTeX 公式、RSS、站点地图、404 和基础 SEO。示例文章已明确标记。

## 本地开发

### 安装到桌面

在手机或电脑上打开博客首页。iPhone 使用 Safari 分享菜单的「添加到主屏幕」，Android 和桌面 Chrome、Edge 使用浏览器菜单的安装选项。安装后的名称为 Lujia。手机首页先显示欢迎栏，再显示文章列表。

博客和编辑器需要联网。Service Worker 只为博客同源导航和搜索索引请求最新内容，不写入 Cache Storage。GitHub 授权和 Cloudflare 作者管理沿用原有顶层跳转，浏览器可在这些外部域名上显示地址信息。

### 运行项目

需要 Node.js 24 和 npm。

```sh
npm ci
npm run dev
npm run verify
npm run preview
```

`verify` 运行类型检查、生产构建、搜索测试、生成页面链接检查，以及使用临时文章验证草稿/未来文章不泄漏、公式与双色代码高亮正常。测试完成后自动清理临时文章并重新生成可部署产物。

## 发布文章

1. 复制 `docs/post-template.md` 到 `src/content/blog/英文短名称.md`。
2. 修改 `title`、`description`、`date`、`category` 和 `tags`，正文从 `##` 开始。
3. 完成后将 `draft` 改为 `false`。首页默认按日期倒序，可切换正序，`featured` 为保留字段，不改变顺序。
4. 提交到 `main`。Actions 验证通过后自动发布。

图片放在 `public/images/`，正文使用 `![说明](/images/文件名.png)`。公式使用 `$...$` 或 `$$...$$`，代码围栏后填写语言名。

草稿和未来日期文章不会出现在公开输出、搜索、RSS 或标签中，但**公开仓库中的源文件依然公开**。不要保存秘密或私人草稿。未来日期不会自动触发构建，到期后需重新运行工作流。

`src/config.ts` 修改博客名称和简介，`src/pages/about.astro` 修改关于页，`src/styles/global.css` 调整样式。分类和标签根据文章自动生成，旧 `/categories/` 链接会转到归档。

## GitHub Pages

仓库 Settings → Pages → Build and deployment → Source 选择 **GitHub Actions**。首次切换后，在 Actions 中运行 `Build and deploy Astro blog`。仓库为用户主页仓库，因此没有额外的 `base` 路径。

工作流 `.github/workflows/deploy.yml` 在 PR 上只构建和测试，在 `main` 推送及手动运行时部署。无需个人访问令牌；使用 GitHub 自动提供的最小权限工作流令牌。

## 作者登录

`/admin/` 是隐藏的作者登录页。已登录作者可在线管理文章，在 D1 保存私有草稿，再通过 GitHub App 确认发布。配置、部署、验收及回滚步骤见 [V2.2 作者编辑器部署说明](docs/editor-v22.md)。

## 官方参考

- [Astro GitHub Pages 部署](https://docs.astro.build/en/guides/deploy/github/)
- [Astro 内容集合](https://docs.astro.build/en/guides/content-collections/)
