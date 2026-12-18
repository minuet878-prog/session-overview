/** app 寫好的一句狀態，只反映最後一輪。 */
export type Summary = { category: string; detail: string; action?: string }

export type Pr = { number: number; branch: string; state: string }

/** 一個沒封存的 session，整理成看板要的樣子。 */
export type SessionRecord = {
  id: string
  title: string
  project: string
  projectPath: string
  worktree?: string
  lastActivityAt: number
  isWorking: boolean
  isStale: boolean
  isWaiting: boolean
  isPinned: boolean
  summary?: Summary
  branches: readonly string[]
  prs: readonly Pr[]
}

export type Snapshot = { records: readonly SessionRecord[]; readError?: string; at: number }

/** 依專案資料夾記：每個 session 還沒合併的分支、沒人認領的分支、查不到的原因。 */
export type Merges = {
  at: number
  bySession: Readonly<Record<string, readonly string[]>>
  unclaimed: Readonly<Record<string, readonly string[]>>
  errors: Readonly<Record<string, string>>
}

export type Mark = { kind: 'done' | 'open'; at: number }
export type Marks = Readonly<Record<string, Mark>>

export type View = { project: string; column: string }

/** 封存走到哪一步。 */
export type ArchiveStep =
  | { step: 'confirm' }
  | { step: 'checking' }
  | { step: 'archiving' }
  | { step: 'risk'; changed: readonly string[]; ignored: readonly string[] }
  | { step: 'blocked'; reason: string }
  | { step: 'failed'; reason: string }

/** 展開的回覆：最後一則訊息、打到一半的字、複製的結果。 */
export type Reply = {
  isLoading: boolean
  last?: string
  error?: string
  draft: string
  note?: 'copied' | 'copyFailed'
}

export type Hit = { id: string; title: string; project: string; isArchived: boolean; snippet: string }

export type Search = { query: string; isLoading: boolean; hits: readonly Hit[]; error?: string }

/** 按下後的短暫效果：按鈕變綠、卡片變淡、到新欄後亮綠框。 */
export type Fx = { ok?: { key: string; label: string }; fade?: 1 | 2; arrive?: true }

/** 看板裡的提示，空字串就是沒有。 */
export type Notice = { text: string; at: number }

/** 數字方塊的四個數字。 */
export type Counts = { waiting: number; open: number; unmerged: number; doneToday: number }

/** 昨天（最近一個比今天早的日子）最後記下的數字。 */
export type History = { yesterday?: Counts }

declare module 'claude-code' {
  interface PluginState {
    'session-overview': {
      snapshot: Shaped<Snapshot>
      merges: Shaped<Merges>
      marks: Shaped<Marks>
      view: View
      archiving: Shaped<Readonly<Record<string, ArchiveStep>>>
      replying: Shaped<Readonly<Record<string, Reply>>>
      search: Shaped<Search>
      fx: Shaped<Readonly<Record<string, Fx>>>
      notice: Shaped<Notice>
      history: Shaped<History>
    }
  }
}
