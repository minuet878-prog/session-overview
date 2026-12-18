// 分欄規則：只看資料，不讀檔、不跑指令。
import type { Mark, Marks, Merges, SessionRecord } from '../types'

export type Column = 'waiting' | 'unmerged' | 'marked' | 'talked' | 'done'

export const COLUMNS: readonly { id: Column; name: string }[] = [
  { id: 'waiting', name: '等你回覆' },
  { id: 'unmerged', name: '還沒合併' },
  { id: 'marked', name: '我標記的' },
  { id: 'talked', name: '話講完了' },
  { id: 'done', name: '已完成' },
]

export type Card = {
  record: SessionRecord
  column: Column
  unmerged: readonly string[]
  /** 摘要裡有「尚未、待」這類字。 */
  isMaybeUnfinished: boolean
  /** 也符合、但沒放在那一欄的狀態。 */
  also: readonly Column[]
  mark?: Mark
}

export type Project = { path: string; name: string; open: number }

export type Board = {
  cards: readonly Card[]
  projects: readonly Project[]
  waiting: number
  open: number
}

const UNFINISHED = /未|待|還沒|还没|await|pending|not yet|todo/i

export const isMaybeUnfinished = (r: SessionRecord): boolean =>
  r.summary !== undefined && UNFINISHED.test(`${r.summary.detail} ${r.summary.action ?? ''}`)

/** 「做完了」只管到按下那時：之後有新的一輪就不算。 */
export const isDoneHeld = (r: SessionRecord, mark: Mark | undefined): boolean =>
  mark?.kind === 'done' && r.lastActivityAt <= mark.at

export function place(r: SessionRecord, unmerged: readonly string[], mark: Mark | undefined): Card {
  const isMarked = mark?.kind === 'open' || r.isPinned
  const fits: Column[] = []
  if (r.isWaiting) fits.push('waiting')
  if (unmerged.length > 0) fits.push('unmerged')
  if (isMarked) fits.push('marked')
  // 還沒合併和使用者標的「還沒完」、釘選，都比「做完了」優先：拿不準就算沒完
  const isDone = isDoneHeld(r, mark) && unmerged.length === 0 && !isMarked
  const column: Column = isDone ? 'done' : (fits[0] ?? 'talked')
  return {
    record: r,
    column,
    unmerged,
    isMaybeUnfinished: isMaybeUnfinished(r),
    also: fits.filter(c => c !== column),
    ...(mark === undefined ? {} : { mark }),
  }
}

const byRecent = (a: Card, b: Card): number => b.record.lastActivityAt - a.record.lastActivityAt

/** isFallback：讀不到 app 檔案、只有官方清單時，「做完了」不算數，全部先算還沒完。 */
export function buildBoard(records: readonly SessionRecord[], merges: Merges, marks: Marks, isFallback = false): Board {
  const cards = records.map(r => {
    const mark = marks[r.id]
    return place(r, merges.bySession[r.id] ?? [], isFallback && mark?.kind === 'done' ? undefined : mark)
  })
  // 「話講完了」裡可能沒做完的排前面；其他欄只依時間
  const rank = (c: Card): number => (c.column === 'talked' && c.isMaybeUnfinished ? 0 : 1)
  const sorted = [...cards].sort((a, b) => rank(a) - rank(b) || byRecent(a, b))
  const projects = new Map<string, Project>()
  for (const c of sorted) {
    const key = c.record.projectPath
    const p = projects.get(key) ?? { path: key, name: c.record.project, open: 0 }
    projects.set(key, { ...p, open: p.open + (c.column === 'done' ? 0 : 1) })
  }
  return {
    cards: sorted,
    projects: [...projects.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)),
    waiting: sorted.filter(c => c.column === 'waiting').length,
    open: sorted.filter(c => c.column !== 'done').length,
  }
}

export function ago(ms: number, now: number): string {
  if (ms <= 0) return ''
  const min = Math.floor((now - ms) / 60_000)
  if (min < 1) return '剛剛'
  if (min < 60) return `${min} 分鐘前`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours} 小時前`
  return `${Math.floor(hours / 24)} 天前`
}
