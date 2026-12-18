# 隱私權說明

session-overview 只在你的電腦上執行，不收集、不上傳任何資料到作者或第三方。

- **讀取（只讀不寫）**：Claude Desktop 存在 `~/Library/Application Support/Claude/claude-code-sessions/` 的 session 檔，只取標題、專案、狀態、app 已寫好的摘要和分支紀錄。不讀對話內容。
- **呼叫 app 的工具**：搜尋（只在你按 Enter 時）、封存（只在你按「確定封存」時）、讀最後一則訊息（只在你按「回覆」時，只顯示給你看，不交給 AI）。
- **執行指令**：用 `git` 查分支是否合併、封存前列出會消失的檔案；用 `gh` 查 PR 狀態，這會用你自己的 GitHub 登入連到 GitHub。
- **存在本機**：你的「做完了／還沒完」標記和每天的件數，存在 Claude Code 給這個 mod 的本機儲存區，只留最近 14 天的件數。
- **回覆不代送**：回覆只會複製到剪貼簿並打開那個 session，由你自己貼上送出。
