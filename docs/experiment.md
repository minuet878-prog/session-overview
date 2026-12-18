# 實驗結論（2026-12-17）

用一個用完就丟的 mod 面板實測，上限 30 分鐘，實際約 8 分鐘。測試面板已刪除，只留這份結論。
封存只對新建的「測試用，可刪 A」做過，送訊息只對「測試用，可刪 B」做過。

| 能不能 | 結果 | 依據 |
| --- | --- | --- |
| 讀到每個 session 的標題與摘要 | 可以 | 150 個檔案 268 毫秒讀完，0 個壞檔；46 個未封存全列出，5 個沒摘要的有標示 |
| 從面板點開指定的 session | 可以 | 使用者確認開到正確的 session |
| 搜尋對話（含已封存） | 可以 | `$.mcp.call('ccd_session_mgmt','search_session_transcripts')` 找到已封存的 session |
| 封存 | 可以，**不會跳確認卡** | 測試 A 的 `isArchived` 變成 true；使用者確認沒有任何提示 |
| 送出回覆 | 送得到，**但不算使用者本人說的** | 見下方 |
| 全視窗面板、按鈕、輸入框 | 可以 | 上面各項都是在面板裡按出來的 |

## 點開的三種做法

- `open 'claude://claude.ai/epitaxy/<sessionId>'`：未封存和已封存的都開得對。**採用這個。**
- `open 'claude://code/continue?session=<sessionId>'`：未封存的可以；已封存的會跑到新 session 頁。
- `ccd_window.open_session_in`（focus）：可以，但使用者游標在文字框時會被擋。
- `Link` 元件：沒有測。

## 回覆的限制

`send_message` 送出的訊息，app 會標成「Another Claude session sent a message」，並要求對方不可把它當成使用者的核准。
這是 app 刻意的保護，不繞過。所以用它回答「要合併嗎？」這類問題，對方可能不照做。
`claude://code/continue?session=…&q=…` 也不能把文字預填到既有 session 的輸入框。

## 對規格的影響

- 封存的確認步驟要由面板自己做，app 不會擋。
- 「直接回覆」要重新決定做法。

## 未測

- 封存釘選中、正在工作、或正顯示在畫面上的 session（工具說明寫會被拒絕）。
- 有 worktree 的 session 封存後的清理。
- 窄視窗的樣子。
