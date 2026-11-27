---
name: map
description: 重建或檢查專案地圖 docs/PROJECT_MAP.md（檔案清單＋用途、後端 API、資料表、前端路由、環境變數）。用法：/map 重建並補齊缺描述；/map check 只檢查不寫檔。任務結束、新增／刪除／搬移檔案、改 API 或 schema 後要跑。
argument-hint: "[check]"
---

# 專案地圖維護

地圖檔：`docs/PROJECT_MAP.md`。結構由 `scripts/gen_map.py` 掃描產生，只有兩種東西是手寫的：
「## 檔案」表的「用途」欄，以及 `<!-- auto:begin -->`／`<!-- auto:end -->` 之外的段落（總覽、修改指南）。
腳本重建時會依路徑保留舊的用途欄，新檔案標「（待補）」。

## 若 $ARGUMENTS 是 `check`

只跑 `python scripts/gen_map.py --check`，把輸出照實回報（結構是否過期、哪些檔案缺描述），不改任何檔案。

## 否則（預設：重建）

1. 跑 `python scripts/gen_map.py`。
2. 若輸出列出缺描述的檔案：逐一讀檔（看模組 docstring、class／函式名、頂部註解即可），
   在 `docs/PROJECT_MAP.md` 的「## 檔案」表中把該列的「（待補）」改成一行繁體中文用途，40 字內，
   說「這個檔負責什麼」而不是重述檔名。列的格式必須維持 `| \`路徑\` | 行數 | 用途 |`，不要動路徑與行數欄。
3. 對照這次任務改了什麼，檢查 auto 區塊外的兩段是否仍正確：
   - 「總覽」：資料流（collector → PostgreSQL → server → web）、各部分跑在哪，有沒有新增的流程。
   - 「修改指南」：「要改 X 去哪裡」的對應有沒有過期或缺新功能的入口。
   有錯就改，沒錯不要為改而改。
4. 再跑一次 `python scripts/gen_map.py --check`，確認回報「結構為最新」且沒有缺描述。
5. 一兩句話回報：更新了哪些描述、手寫段落有沒有動。不要 commit。
