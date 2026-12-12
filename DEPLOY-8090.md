# 8090 手动部署

## 当前状态

已检查线上 8090：旧主页返回 200；站点配置的容器路径为 `/usr/share/nginx/html/homepage`，Compose 把宿主 `root` 挂载为 `/usr/share/nginx/html`，并挂载 `conf/http.d`。配置路径及响应头与实际访问相符。

当前用户不能访问 Docker，且 sudo 需要终端密码，所以尚未替换线上文件。用户选择在自己的终端手动执行。

## 执行

```bash
sudo bash /home/cy2409/workspace/homepage/GlassHome/deploy-8090.sh
```

请在本机终端输入 sudo 密码，不要把密码发送到聊天中。

脚本会：

1. 通过精确的 root 和配置目录挂载寻找唯一的运行中 OpenResty 容器。
2. 确认 8090 和站点路径未变化，运行 `openresty -t`，用 `openresty -T` 确认配置包含目标文件。
3. 在 OpenResty 应用目录的 `glasshome-backups/时间戳-PID` 中保留配置、Docker 元数据、检查输出和完整旧站点。备份位于 Web 根目录之外，仅 root 可读。
4. 暂存并替换以下五个运行文件：
   - `index.html`
   - `styles.css`
   - `app.js`
   - `assets/avatar.jpg`
   - `assets/background.jpg`
5. 用 755 目录、644 文件权限发布；不发布测试、截图、压缩包、备份或说明文档。
6. 再次检查配置语法、Docker 挂载可读性，并通过 localhost 和本机局域网地址逐一比对五个资源的 HTTP SHA256、MIME、nosniff 和 no-cache 响应头。
7. 如果替换后的验证失败，自动恢复旧站点目录，并保留失败现场。

不修改 OpenResty 配置、8090 端口、Compose、其他站点或 Docker 权限；不重启容器、不 reload。这里是静态内容更换，原 root 不变，所以读取新文件不需要 reload。目录切换由两次 rename 完成，中间存在很短的 404 窗口，不是严格的零停机原子切换。

## 验收

成功后打开 `http://192.168.4.52:8090/`，若浏览器仍显示旧内容，用 Ctrl+F5 强制刷新。

将脚本打印的备份路径及 PASS 输出发回聊天，再核验线上布局、五种材质和音乐窗口。当前仅完成脚本语法检查、内嵌 Python 编译检查、非 root 安全拒绝测试；未以 root 实际运行，不能视为部署成功。

## 回滚

验证阶段脚本失败会自动恢复。部署成功后若希望回滚，请提供当次备份路径；应先确认该路径中的 `site` 是旧版、当前线上目录是本次新版，再将当前目录移到该备份中的新名称并恢复 `site`。不要使用未经核对的计算路径或删除命令。配置未修改，因此文件回滚同样无需 reload。
