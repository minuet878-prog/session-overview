# session-overview

[繁體中文](README.md) · **English**

A Claude Code mod that opens a kanban board inside Claude Desktop showing which sessions are not finished yet. The interface text is in Traditional Chinese.

- A row above the prompt always shows how many sessions are waiting for you and how many are unfinished.
- Five columns: waiting for you, unmerged, marked by you, conversation ended, done. Only sessions you mark done count as done.
- Project sidebar, four stat tiles with day-over-day change, and three layouts by window width.
- Open, mark, archive (with a check for uncommitted and ignored files first), search past conversations, and draft a reply that is copied for you to paste and send yourself.

```bash
claude plugin install session-overview --marketplace minuet878-prog/session-overview
```

Built with the [product-loop-skills](https://github.com/minuet878-prog/product-loop-skills) flow; see `docs/`. Reads Claude Desktop's internal session files read-only; see [PRIVACY.md](PRIVACY.md). License: [MIT](LICENSE).
