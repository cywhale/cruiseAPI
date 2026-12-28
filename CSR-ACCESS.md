# CSR 存取與維護指引

## 讀取

GET 不需要 Token。保留人名、整船查詢、JSON 與 CSV，不強制分頁或限制回傳筆數。公開資料仍可被下載，請勿把查詢驗證當作保密措施。船位 API 維持原行為。

- `/cruise/csrqry?ship=NOR1` 可查整船。`/cruise/csrqry/NOR1/T057` 可查單一航次。
- `/cruise/csrqry?ship=OR1,OR2,OR3,NOR1,NOR2,NOR3&crid=*&leader=*&user=*&plan=*&start=2024-01-01&end=2024-12-31&append=&format=csv&tz=8` 保留原有時間邊界和輸出時區。
- 至少提供一項有效篩選。只有星號、輸出選項或 append 不算篩選。清單查詢的 `ship`、`crid`、`leader`、`user`、`plan` 空字串視為未提供，也允許 `append=`。只有 `ship=` 或沒有有效條件仍回 400。未知、重複、格式錯誤或其他空值參數回 400。日期使用 YYYY-MM-DD 或 ISO 日期時間，建議明示 UTC。時間區間比較 StartDate，含兩端。
- 查詢值最多 512 字元，多選最多 32 項，每項最多 3 個星號。船名和航次支援英數、底線、點與連字號。user 和 item 同時提供時兩者都須符合。MongoDB 查詢逾 15 秒會失敗，不會悄悄截短。
- CORS 預設允許 api.odb、cruise.oc、service.oc 和 odbview.oc 的 NTU HTTPS 網站。可用 `CSR_CORS_ORIGINS` 提供逗號分隔的完整來源覆蓋預設。IP 和轉送標頭不授予權限。

## 管理者核發與撤銷

在專案根目錄以服務帳號執行。確認 config 目錄僅服務帳號可寫。請用完整指令 `pnpm run csr-token`，避免誤用 npm 的 token 管理功能。

```sh
pnpm run csr-token issue --user editor-a --scope patch
pnpm run csr-token issue --user editor-b --scope patch,delete --ttl 2h
pnpm run csr-token issue --user uploader-a --scope upload,overwrite --ttl 180d
pnpm run csr-token list
pnpm run csr-token revoke TOKEN_ID
pnpm run csr-token revoke --user editor-a
```

核發時只顯示一次完整 Bearer 字串，請私下交給指定同事。每人與每個程式各用一份。預設台灣時間次日 00:00 失效。含編輯或刪除權限時，指定期限也不能延長至隔天。只有上傳類權限可延長至 180 天。期限單位為 m、h、d。遺失或離職時立即撤銷，換機時重新核發。每次請求重新讀取，無須重啟。

雜湊紀錄在 `config/access-tokens.json`，權限 600。缺少、損壞或權限過寬時拒絕寫入。若管理指令因 .lock 檔失敗，先確認無其他核發或撤銷程序，再由管理者處理殘留鎖。不要把憑證放進網址、版本庫、共用批次檔或截圖。

## Windows 上傳

把 windows 目錄的兩個檔案放在同一個資料夾。在 Windows PowerShell 中進入該資料夾，以實際上傳的 Windows 帳號執行一次設定，依提示貼入憑證。使用 Windows 本機加密儲存，換使用者或電腦須重新設定。

```powershell
.\csr-upload.ps1 -Setup
.\csr-upload.cmd "C:\CSR\report.xml"
.\csr-upload.cmd "C:\CSR\report.xml" overwrite
.\csr-upload.ps1 -Forget
```

最後一行只在移除本機憑證時使用，伺服器撤銷仍需管理者操作。工具使用 HTTPS 直連正式站，勿用測試資料呼叫。請依單位政策核准腳本執行。

原 curl 仍可用。以下為 Bash 範例，輸入完整 Bearer 字串，請勿開啟 shell tracing 或 curl 詳細日誌。

```bash
read -rs -p 'Authorization: ' CSR_AUTH
printf 'Authorization: %s\n' "$CSR_AUTH" | curl --fail-with-body -H @- \
  -F 'data=@report.xml' -F 'mode=stop' https://api.odb.ntu.edu.tw/cruise/data/upload
unset CSR_AUTH
```

## Swagger 和寫入規格

在 Swagger UI 點 Authorize，貼入 csr_ 開頭的 Token 即可。若貼入完整字串，介面會自動整理重複的 Bearer 和空格。直接使用 curl 或其他程式時，仍須傳送標準的 Authorization 標頭，格式為 Bearer 加一個空格及 Token。操作完成請登出，勿轉貼自動產生的 curl。重新整理後需再次輸入。401 代表憑證缺少、失效或無法驗證，403 代表權限不足或功能停用。

| 操作 | 權限和限制 |
|---|---|
| POST /data/upload | multipart 檔案欄位 data。stop 須 upload，覆蓋另須 overwrite，追加另須 append。XML 或 JSON 最多 20 MB。 |
| PATCH /csrqry/:ship/:id | patch。JSON 只接受 field 和 value。例 `{"field":"CruiseBasicData.CruiseID","value":"TEST002"}`。欄位選項見 Swagger，數值用 JSON number，陣列須整組提交。禁止更改船名及系統欄位。 |
| DELETE /csrqry/:ship/:id | delete。成功 204，找不到回 404。改號撞號、單筆更新或刪除遇到重複紀錄回 409。 |
| DELETE /csrqry/start/:start 或 /updated/:start | 預設停用。需管理者啟用 CSR_BULK_DELETE_ENABLED=true 及 bulk-delete 權限。須單船 ship 和 end，最多 50 筆。第一次只預覽，60 秒內以相同 Token 和條件重送，將 confirmation 放在 X-CSR-Confirm 標頭。僅最新一次預覽有效。 |

寫入佇列限單一 API 程序。不要同時執行多個寫入實例或由其他程式直接異動 CSR。多筆資料先驗證再依序寫入，資料庫故障時可能已部分完成，請先核對再重試，尤其是 append。不要對已有重複文件的航次使用 overwrite。

## v0.4.1 的 HTTP 與 TLS 切換

對外網址維持 `https://api.odb.ntu.edu.tw/cruise/`。nginx 終止 TLS，透過 HTTP/1.1 連到同台的 `127.0.0.1:3010`。Fastify 不讀取 PEM，憑證續期只需在 nginx 處理。保留 `trustProxy: false`、來源標頭、IP 限制與 20 MB 上傳限制。禁止將 3010 對外開放。

本機 Swagger 使用 `http://127.0.0.1:3310/cruise/`（`PORT=3310 pnpm start`）。Swagger 依文件所在網址決定協定和主機。遠端測試請使用 SSH 通道或 HTTPS。更換 PORT 仍會使用現有資料庫及 Token，請勿在正式設定下另開寫入程序。

在 Linux 安裝 nginx、OpenSSL、patch 和 mongod 後，於隔離工作樹執行 `pnpm test`、`pnpm build`、`pnpm test:proxy`。最後一項會啟動臨時 MongoDB 與 nginx，依序測試原始碼和編譯版，模擬 MSSQL 未啟動。它使用假航次及獨立 Token，不載入正式設定。

### 首次切換與回復

1. 完成下節的備份及核准。備份 `/etc/nginx/conf2.d/routes.conf`，保留舊 PEM 供回復。從新版工作樹執行 `patch --dry-run --forward --fuzz=0 /etc/nginx/conf2.d/routes.conf < deploy/cruise-http.patch`。確認 `proxy_pass https://cruise;` 只出現一次且位於 `location /cruise`。補丁僅將其改成 `proxy_pass http://cruise;`，保留 URI 與原有標頭。
2. 安排短暫維護時段，暫停寫入並等現有請求完成。由管理者執行 `sudo patch --forward --fuzz=0 /etc/nginx/conf2.d/routes.conf < deploy/cruise-http.patch`，再執行 `sudo nginx -t`。失敗時還原設定並停止切換。
3. 更新正式程式，執行 `pm2 restart csrqry`，確認 `curl -fsS http://127.0.0.1:3010/cruise/json -o /dev/null` 成功，立即執行 `sudo systemctl reload nginx`。兩端協定不同的短暫期間可能回 502。核對外部 HTTPS、Swagger、CSR、CSV、船位及日誌後再恢復流量。
4. 若切換失敗，維持暫停寫入，還原原本的 nginx 路由、舊版程式與可用 PEM，驗證 `sudo nginx -t`，重啟 csrqry 並重新載入 nginx，確認 HTTPS 服務恢復。此切換無資料庫遷移，不需回復資料庫。

## 部署與還原

1. 先通知 Windows 上傳人員、Swagger 編輯者、兩個轉送網站、整船匯入、Python 及 QC 使用者。確認公開代理不會代加寫入憑證，請管理者確認 nginx 保留 Authorization 並不記錄敏感內容。
2. 備份現行版本含未提交修改、設定與 CSR，驗證能在隔離環境還原。測試環境使用獨立資料庫與假船假航次。執行 `pnpm test`、`pnpm build`，分別測試原始碼及編譯版。以測試站驗證 Windows 和 Swagger 真實操作。
3. 先核發必要憑證。確認仍為單一程序、批次刪除關閉、日誌目錄可寫、使用最小權限資料庫帳號。取得核准後執行 `pm2 restart csrqry`，核對 PM2 狀態、合法 GET 和 CSV、既有前端查詢。勿對正式資料執行測試寫入。
4. `logs/audit/csr-audit-YYYY-MM-DD.jsonl` 依 UTC 分檔，於寫入事件時清理超過 180 天的稽核檔。記錄操作者代號、目標與結果。請求與稽核日誌均保留連線對端 `peer`、格式有效的 `xRealIp` 和不可信的 `xForwardedForUntrusted`（移除控制字元，最多 512 字元）。兩個標頭僅供調查，不能作為授權依據。觀察 401、403、409、500、查詢耗時及稽核失敗。調查中須另行保全證據，禁止清除 PM2 日誌。
5. 若需回復，先由管理者封鎖寫入，再還原部署前程式快照，保留已輪替的資料庫密碼、Token 與日誌。經核准重啟並驗證唯讀服務。舊程式缺乏寫入授權，不能直接恢復對外寫入。資料還原另行審核。
