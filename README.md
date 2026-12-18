<div align="center">

# Session 總覽（session-overview）

**在 Claude Desktop 裡用看板看出：哪些 Claude Code session 還沒做完**

等你回覆 · 還沒合併 · 我標記的 · 話講完了 · 已完成

[![License: MIT](https://img.shields.io/badge/license-MIT-0F6E56.svg)](LICENSE)
[![Claude Code mod](https://img.shields.io/badge/Claude%20Code-mod-2563EB.svg)](#安裝)
[![product-loop](https://img.shields.io/badge/made%20with-product--loop-7F77DD.svg)](https://github.com/minuet878-prog/product-loop-skills)

**繁體中文** · [English](README.en.md)

</div>

為了控制 context 常常開新 session，結果開到上百個，app 標「completed」的也不一定真的做完。這個 mod 把沒封存的 session 排成看板，只有你親自按過「做完了」才算完成，拿不準的一律先算還沒完。

## 功能

- **輸入框上方**一直顯示「N 件等你回覆，共 M 件還沒完」，按「看板」或輸入 `/sessions` 打開。
- **五欄看板**：等你回覆、還沒合併、我標記的、話講完了、已完成。摘要寫著「尚未、待…」的排前面並標出。
- **左側專案選單**與 4 個數字方塊（等你回覆、還沒完、還沒合併、今天做完），第二天起顯示「比昨天」。
- **卡片動作**：打開、做完了、還沒完、拿掉標記、封存、回覆。
- **封存前檢查**：有 worktree 時先列出還沒 commit 的修改和封存後會消失的檔案，再按一次確定。
- **搜尋舊對話**（含已封存），只在你按 Enter 時查。
- **回覆**：顯示最後一則訊息，打好後複製並打開那個 session，由你自己貼上送出。
- **三種寬度**自動重排；按下的按鈕變綠打勾，換欄時卡片變淡再亮綠框，看板裡跳提示。

## 安裝

需要 Claude Desktop（看板開在 app 裡）。分支是否合併用 `git` 和 `gh` 查，沒裝 `gh` 時會標明原因。

```bash
claude plugin install session-overview --marketplace minuet878-prog/session-overview
```

或在 Claude Code 對話中輸入：

```bash
/plugin install session-overview --marketplace minuet878-prog/session-overview
```

## 怎麼做出來的

這個 mod 走完 [product-loop-skills](https://github.com/minuet878-prog/product-loop-skills) 的流程：

1. `find-ideas` 找到痛點，`shape-idea` 把點子變成可做的範圍：[docs/shape-idea.md](docs/shape-idea.md)
2. 先做 8 分鐘的小實驗，確認面板能開啟、封存、搜尋 session：[docs/experiment.md](docs/experiment.md)
3. grill 逐題決定：[docs/decisions.md](docs/decisions.md)，用詞在 [GLOSSARY.md](GLOSSARY.md)
4. 寫成規格再分三段實作：[docs/spec.md](docs/spec.md)
5. 外觀用 [ui-feel-skills](https://github.com/minuet878-prog/ui-feel-skills) 從參考截圖挑風格。

## 限制

- 摘要讀自 Claude Desktop 的內部檔案，不是公開格式；app 更新後讀不到時，看板會寫明，並改用 app 的 session 清單、全部先算還沒完。
- 摘要只反映最後一輪；工作中的 session 會標「摘要是上一輪的」。
- 看板固定淺色，不跟著 app 的深淺色切換。

## 授權與隱私

- 授權：[MIT](LICENSE)
- 隱私權說明：[PRIVACY.md](PRIVACY.md)
