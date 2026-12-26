# PureRead HK

介面採用「先閱讀、按需要開啟工具」的分層設計：文章頁首只保留「手動清理」、「完成文章」及「更多工具」入口；加入圖片、儲存、分享等操作會在完成文章工具列內顯示，清理級別、精準保留、簡轉繁及翻譯等功能則收納在更多工具內，讓首次使用者可以先專注閱讀內容。

用 GitHub Pages 發佈後，請用 Android Chrome 開啟網站，再選擇「加入主畫面／安裝應用程式」。安裝完成後，從 Android 分享 HTML、HTM、Markdown 或純文字檔案時，可以選擇 PureRead HK。

近期修正及驗證結果請參閱 [變更紀錄](./變更紀錄.md)。

## 本機檔案匯入

首頁保留單一「貼上文字」按鈕；展開工作頁後可貼入文字、一次加入多張圖片，最下方另有「選擇文檔」按鈕，亦支援直接把文檔拖到該區。選檔後會即時顯示檔名、大小同解析狀態。支援 `.html`、`.htm`、`.md`、`.markdown`、`.txt`、`.pdf`、`.doc`、`.docx`、`.docm`、`.rtf`、`.odt`、`.epub`、PowerPoint、Excel 同 `.csv`。網址文章同樣會自動移除桌面版固定寬度、浮動欄位及多欄版面，重排成手機直向單欄；圖片、影片會縮至容器內，表格會保留並可左右滑動。PDF 會逐頁抽取文字，並自動偵測橫向頁、多欄版面同頁眉頁腳，重排成手機直向單欄文章；細字上標參考編號會另行顯示為 `〔2〕`、`〔3〕` 等細小標記，朗讀時會完全略過，唔會當成正文數量。DOCX 會轉換標題、段落、列表同基本格式；舊式 DOC 及其他辦公格式會按需要載入 WebAssembly 解析器再轉成 Markdown。所有解析都喺瀏覽器本機完成，檔案唔會上傳到伺服器。

「貼上文字」及文章完成後的「追加圖片」都支援一次多選或分批連續加入多張圖片。產生文章之前可在預覽內用 **↑ 前移／↓ 後移** 排序；每張圖片會壓縮並內嵌到文章。無論圖片來自上傳、Markdown、Word、HTML 或網址，其文章內 **↑／↓** 控制都可把圖片越過標題、段落及其他圖片，移到文章內任意位置。

## GitHub Pages

1. 將呢個資料夾入面嘅檔案上載到 repository 根目錄。
2. 到 GitHub repository 的 **Settings → Pages**。
3. Source 選擇 **Deploy from a branch**，再選擇包含呢啲檔案嘅 branch 及 `/ (root)`。
4. 等 GitHub Pages 發佈後，用 HTTPS 網址開啟 `index.html`。

`manifest.json`、`sw.js` 同 `assets/icon.jpeg` 必須按原本資料夾結構放置，否則 Android 分享功能唔會註冊。

## 外站圖片內嵌

GoTrip 圖片由 `cloudflare/pure-reader-image-proxy.mjs` 協助下載，因為圖片來源不允許瀏覽器直接跨站讀取。代理只接受 `https://imgs.gotrip.hk/wp-content/uploads/` 下的 JPEG、PNG、WebP 或 GIF，每張最多 5 MB，並只允許本網站來源呼叫。部署此 Worker 時，在 `cloudflare/` 目錄執行 `wrangler deploy`；若改用另一個 Cloudflare 帳戶，亦須更新 `index.html` 內的 `IMAGE_PROXY_BASE_URL`。
