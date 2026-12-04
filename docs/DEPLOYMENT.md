# 公网部署说明

本项目是纯静态站点，可部署到 GitHub Pages、Cloudflare Pages 或任意 HTTPS 静态托管。

## 当前地址

- **GitHub Pages**：<https://pagehush.github.io/wordshore-zsb/>
- **GitHub 仓库**：<https://github.com/PageHush/wordshore-zsb>
- **备用固定地址**：<https://wordshore-zsb.deed.page/>
- 本地离线版：`D:\zsb`，双击 `启动词岸.cmd` 或打开 `index.html`

## GitHub Pages 要点

- 仓库根目录必须包含 `index.html`、`assets/`、`manifest.webmanifest`、`sw.js`。
- Page URL 通常为 `https://<用户名>.github.io/<仓库名>/`。
- 页面使用相对路径，因此部署在仓库子路径下也能正常加载。
- 建议在根目录保留空的 `.nojekyll` 文件，避免 Jekyll 处理。
- Service Worker 注册在站点子路径下，作用域为 `<仓库名>/`。
- 学习记录只写入浏览器的 `localStorage`，不会上传到 GitHub。
- 免费 GitHub Pages 需要公开仓库；请不要把本机令牌、备份文件或其他私密资料提交到仓库。

## 静态托管的安全边界

- GitHub Pages 负责 HTTPS、CDN 和网络层可用性。
- 页面自身使用严格 CSP；不主动加载第三方脚本、字体或统计代码。
- 静态托管方如果注入了自己的统计脚本，CSP 会阻断；安全中心会把“拦截的跨源资源”和“成功的跨源请求”分开显示。
- 这不是系统防火墙或杀毒软件，不能查杀病毒木马。
- 公开网址的所有访问者都能打开页面，但各自的学习进度独立保存在自己的浏览器中。

## 本地版

- `启动词岸.cmd` 启动只绑定 `127.0.0.1` 的本地服务器。
- 本地版可离线使用；公网版首次加载后也支持 PWA 缓存。
- 本地版与公网版是不同 origin，进度不会自动同步，需要导出/导入备份。
