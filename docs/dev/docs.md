# 架設這份文件

文件在 repo 的 `docs/`，用 [VitePress](https://vitepress.dev) 建成純靜態網頁。

```bash
cd docs
npm ci
npm run dev       # 寫文件時：http://localhost:5173，存檔即更新
npm run build     # 產生 docs/.vitepress/dist/
npm run preview   # 在本機看建置結果
```

在 OJ 主機上建置時，和網站一樣以 `oj` 執行：`cd /opt/caat-oj/docs && sudo -u oj -H sh -c 'npm ci && DOCS_BASE=/docs/ npm run build'`。

## 放在哪裡

### GitHub Pages

`main` 的 `docs/` 有變動時，GitHub Actions（`.github/workflows/docs.yml`）會建置並發布到
<https://thisiselijah.github.io/caat-ojsys/>；也可以在 Actions 頁面手動執行 `docs`。Pull request 只建置、不發布。

這個網站**任何人都能開**（repo 是私人的也一樣），裡面包含部署方式與系統已知的弱點（例如[給學生使用前](/deploy/operations#給學生使用前)）。
頁面加了 `noindex`，請搜尋引擎不要收錄，但擋不住知道網址的人。要收回時，到 repo 的 Settings → Pages 取消發布。

### 放在 OJ 主機上

也可以放在 OJ 主機的 Nginx 後面，加上帳號密碼：

```nginx
# 放在 OJ 的 server { } 裡，網址為 https://oj.example.edu.tw/docs/
location = /docs { return 301 /docs/; }   # 少打斜線時，不要落到 OJ 的 404
location /docs/ {
  alias /opt/caat-oj/docs/.vitepress/dist/;
  auth_basic           "CAAT OJ docs";
  auth_basic_user_file /etc/nginx/caat-oj-docs.htpasswd;   # htpasswd -c 建立
  try_files $uri $uri.html $uri/ =404;
}
```

放在子路徑時，建置要指定路徑：`DOCS_BASE=/docs/ npm run build`。

## 改文件

- 每一頁就是一個 Markdown 檔，側邊欄在 `docs/.vitepress/config.mts`，新增頁面時要一起加。
- 頁內連結用相對路徑、不加 `.md`，例如 `[權限](./permissions)`；連到別區用 `/guide/exam` 這種寫法。
- 建置會檢查壞掉的連結，有的話會失敗。
