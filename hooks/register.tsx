import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, Timer } from 'claude-code'

import { COLUMNS, ago, buildBoard } from './board'
import type { Board, Card, Column } from './board'
import { checkMerges } from './merges'
import type { Run } from './merges'
import { changedFiles, few, fileLines, lastAssistant, parseHits } from './actions'
import { readSnapshot } from './source'
import type {
  ArchiveStep,
  Counts,
  Fx,
  History,
  Mark,
  Marks,
  Merges,
  Notice,
  Reply,
  Search,
  SessionRecord,
  Snapshot,
  View,
} from '../types'

type $ = EngineInterface

const PANE = 'session-overview'
const TITLE = 'Session 總覽'
const TICK_MS = 30_000
const MERGE_MS = 5 * 60_000
/** 看板寬度（字元欄數）：窄於 NARROW 一次一欄；窄於 WIDE 一排三欄。 */
const NARROW = 110
const WIDE = 150
const SIDE = 24
const ALL = '*'

const OK_MS = 900
const FADE_MS = 150
const ARRIVE_MS = 1000
const NOTICE_MS = 2500

const snapshot = atom({ plugin: 'session-overview', key: 'snapshot' } as const, { records: [], at: 0 } as Snapshot, {
  shape: 'snapshot-1',
})
const merges = atom(
  { plugin: 'session-overview', key: 'merges' } as const,
  { at: 0, bySession: {}, unclaimed: {}, errors: {} } as Merges,
  { shape: 'merges-1' },
)
const marks = atom({ plugin: 'session-overview', key: 'marks' } as const, {} as Marks, { shape: 'marks-1' })
const view = atom({ plugin: 'session-overview', key: 'view' } as const, { project: ALL, column: 'waiting' } as View)
const archiving = atom(
  { plugin: 'session-overview', key: 'archiving' } as const,
  {} as Readonly<Record<string, ArchiveStep>>,
  { shape: 'archiving-1' },
)
const replying = atom(
  { plugin: 'session-overview', key: 'replying' } as const,
  {} as Readonly<Record<string, Reply>>,
  { shape: 'replying-1' },
)
const NO_SEARCH: Search = { query: '', isLoading: false, hits: [] }
const search = atom({ plugin: 'session-overview', key: 'search' } as const, NO_SEARCH, { shape: 'search-1' })
const fx = atom({ plugin: 'session-overview', key: 'fx' } as const, {} as Readonly<Record<string, Fx>>, { shape: 'fx-1' })
const notice = atom({ plugin: 'session-overview', key: 'notice' } as const, { text: '', at: 0 } as Notice, {
  shape: 'notice-1',
})
const history = atom({ plugin: 'session-overview', key: 'history' } as const, {} as History, { shape: 'history-1' })

// 淺色後台風：淺灰底、白卡片、黑色主按鈕、藍色重點
const PAGE = '#f3f4f6'
const CARD = '#ffffff'
const LINE = '#e5e7eb'
const LINE_HOVER = '#9ca3af'
const INK = '#111827'
const DIM = '#6b7280'
const BLACK = '#1f2937'
const ACCENT = '#2563eb'
const ACCENT_BG = '#eff6ff'
const ACCENT_LINE = '#93c5fd'
const CHIP = '#f3f4f6'
const CHIP_INK = '#4b5563'
const OK = '#16a34a'
const OK_BG = '#f0fdf4'
const BAD = '#dc2626'
const WARN = '#b45309'
// 卡片變淡的兩段
const FADED = [
  { bg: CARD, line: LINE, ink: INK, dim: DIM, accent: ACCENT },
  { bg: '#f9fafb', line: '#eef0f3', ink: '#9ca3af', dim: '#b4bac4', accent: '#93a8d8' },
  { bg: '#fbfbfc', line: '#f3f4f6', ink: '#d1d5db', dim: '#dde0e5', accent: '#c7d2ea' },
] as const

// 轉圈圖示；系統設定減少動態時停住
const SPINNER = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><style>g{transform-origin:7px 7px;animation:s .8s linear infinite}@keyframes s{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){g{animation:none}}</style><g><circle cx="7" cy="7" r="5.5" fill="none" stroke="${LINE}" stroke-width="2"/><path d="M7 1.5a5.5 5.5 0 0 1 5.5 5.5" fill="none" stroke="${ACCENT}" stroke-width="2" stroke-linecap="round"/></g></svg>`

let ticker: Timer | undefined
let lastDrawn = 0
const SHOWN_MS = 2 * TICK_MS
let ticks = 0
let busy: Promise<void> = Promise.resolve()
let ghPath: string | undefined

const readMarks = async ($: $): Promise<Marks> => {
  const v: unknown = await $.store.get('marks')
  return typeof v === 'object' && v !== null ? (v as Marks) : {}
}

const runner = ($: $): Run => async (argv, cwd) => {
  let cmd = argv[0] === 'git' ? '/usr/bin/git' : (argv[0] ?? '')
  if (argv[0] === 'gh') {
    if (ghPath === undefined) {
      for (const p of ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh']) {
        if (await $.fs.exists(p).catch(() => false)) {
          ghPath = p
          break
        }
      }
    }
    cmd = ghPath ?? 'gh'
  }
  return $.process.run([cmd, ...argv.slice(1)], { cwd, timeoutMs: 20_000 })
}

// ── 數字方塊：每天記一次，跟昨天比 ──

const dayKey = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const startOfDay = (ms: number): number => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

const countsOf = (cards: readonly Card[], now: number): Counts => {
  const today = startOfDay(now)
  return {
    waiting: cards.filter(c => c.column === 'waiting').length,
    open: cards.filter(c => c.column !== 'done').length,
    unmerged: cards.filter(c => c.column === 'unmerged').length,
    doneToday: cards.filter(c => c.column === 'done' && c.mark !== undefined && c.mark.at >= today).length,
  }
}

type Daily = Readonly<Record<string, Counts>>

/** 記下今天的數字（只留最近 14 天），並找出昨天的。 */
const recordDay = async ($: $, counts: Counts, now: number): Promise<History> => {
  const raw: unknown = await $.store.get('daily')
  const daily: Daily = typeof raw === 'object' && raw !== null ? (raw as Daily) : {}
  const today = dayKey(now)
  const earlier = Object.keys(daily)
    .filter(k => k < today)
    .sort()
  const last = earlier[earlier.length - 1]
  const prev = daily[today]
  if (
    prev === undefined ||
    prev.waiting !== counts.waiting ||
    prev.open !== counts.open ||
    prev.unmerged !== counts.unmerged ||
    prev.doneToday !== counts.doneToday
  ) {
    const kept: Record<string, Counts> = {}
    for (const k of [...earlier.slice(-13), today]) kept[k] = k === today ? counts : daily[k]!
    await $.store.set('daily', kept)
  }
  return last === undefined ? {} : { yesterday: daily[last]! }
}

/** 重讀 session 檔和標記；合併檢查最多 5 分鐘一次，force 時立刻查。 */
const refresh = ($: $, force = false): Promise<void> => {
  busy = busy
    .then(async () => {
      const snap = await readSnapshot($)
      await update($, snapshot, () => snap)
      const held = await readMarks($)
      await update($, marks, () => held)
      let m = await read($, merges)
      if (force || snap.at - m.at >= MERGE_MS) {
        m = await checkMerges(runner($), snap.records, snap.at)
        await update($, merges, () => m)
      }
      if (snap.readError === undefined) {
        const board = buildBoard(snap.records, m, held)
        const past = await recordDay($, countsOf(board.cards, snap.at), snap.at)
        await update($, history, () => past)
      }
    })
    .catch(error => $.ui.log(`session-overview：${String(error)}`))
  return busy
}

// 按 Esc 只是離開全視窗，看板還開著；所以每次按都重新要求，讓 app 再放回全視窗。
const openBoard = async ($: $): Promise<void> => {
  void refresh($, true)
  const placed = await $.ui.open({ id: PANE, title: TITLE, placement: 'full', closeOnEscape: true, focus: true })
  if (!placed.isPlaced) $.ui.log(`session-overview：看板沒有打開（${placed.reason ?? ''}）`)
}

const setMark = async ($: $, id: string, kind: Mark['kind'] | undefined): Promise<void> => {
  const now = await $.clock.now()
  const held = { ...(await readMarks($)) }
  if (kind === undefined) delete held[id]
  else held[id] = { kind, at: now }
  await $.store.set('marks', held)
  await update($, marks, () => held)
}

const openSession = async ($: $, id: string): Promise<void> => {
  const r = await $.process.run(['/usr/bin/open', `claude://claude.ai/epitaxy/${id}`], { timeoutMs: 5000 })
  if (r.exitCode !== 0) $.ui.log(`session-overview：打不開 ${id}：${r.stderr}`)
}

// ── 互動回饋 ──

/** 動畫在背景跑；看板關掉或重新載入時中斷的等待不算錯。 */
const later = (work: unknown): void => {
  if (work instanceof Promise) work.catch(() => undefined)
}

const setFx = ($: $, id: string, value: Fx | undefined) =>
  update($, fx, cur => {
    const next = { ...cur }
    if (value === undefined) delete next[id]
    else next[id] = value
    return next
  })

/** 看板裡的提示，2.5 秒後自己消失（期間又有新提示就交給新的）。 */
const say = async ($: $, text: string): Promise<void> => {
  const at = await $.clock.now()
  await update($, notice, () => ({ text, at }))
  await $.clock.sleep(NOTICE_MS)
  await update($, notice, cur => (cur.at === at ? { text: '', at: 0 } : cur))
}

/** 按鈕變綠打勾一下。 */
const pressed = async ($: $, id: string, key: string, label: string): Promise<void> => {
  await setFx($, id, { ok: { key, label } })
  await $.clock.sleep(OK_MS)
}

/** 卡片分兩段變淡。 */
const fadeOut = async ($: $, id: string): Promise<void> => {
  await setFx($, id, { fade: 1 })
  await $.clock.sleep(FADE_MS)
  await setFx($, id, { fade: 2 })
  await $.clock.sleep(FADE_MS)
}

const MOVED: Record<string, string> = {
  done: '已移到「已完成」',
  open: '已移到「我標記的」',
  clear: '已拿掉標記',
}

/** 按「做完了／還沒完／拿掉標記」：變綠 → 變淡 → 換欄 → 綠框和提示。 */
const markWithFeedback = async ($: $, id: string, kind: Mark['kind'] | undefined, key: string, label: string) => {
  await pressed($, id, key, label)
  await fadeOut($, id)
  await setMark($, id, kind)
  await setFx($, id, { arrive: true })
  later(say($, MOVED[kind ?? 'clear']!))
  await $.clock.sleep(ARRIVE_MS)
  await update($, fx, cur => {
    if (cur[id]?.arrive !== true) return cur
    const next = { ...cur }
    delete next[id]
    return next
  })
}

const openWithFeedback = async ($: $, id: string): Promise<void> => {
  later(openSession($, id))
  await pressed($, id, 'open', '已打開')
  await setFx($, id, undefined)
}

// ── 第二段：封存、搜尋、回覆 ──

type ToolResult = { content?: readonly unknown[]; isError?: boolean }
const textOf = (r: ToolResult): string =>
  (r.content ?? [])
    .map(c => (typeof c === 'object' && c !== null && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : ''))
    .join('')
const reasonOf = (error: unknown): string => String(error).replace(/^Error: /, '')

const setArchive = ($: $, id: string, step: ArchiveStep | undefined) =>
  update($, archiving, cur => {
    const next = { ...cur }
    if (step === undefined) delete next[id]
    else next[id] = step
    return next
  })

const git = async ($: $, args: readonly string[], cwd: string): Promise<string> => {
  const r = await $.process.run(['/usr/bin/git', ...args], { cwd, timeoutMs: 20_000 })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `git 結束碼 ${r.exitCode}`)
  return r.stdout
}

/** 封存前：沒有 worktree 就直接問確定；有的話先列出會消失的東西。 */
const startArchive = async ($: $, r: SessionRecord): Promise<void> => {
  if (r.worktree === undefined) {
    await setArchive($, r.id, { step: 'confirm' })
    return
  }
  const cwd = r.worktree
  await setArchive($, r.id, { step: 'checking' })
  try {
    const changed = changedFiles(await git($, ['status', '--porcelain'], cwd))
    const ignored = fileLines(await git($, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'], cwd))
    await setArchive($, r.id, { step: 'risk', changed, ignored })
  } catch (error) {
    await setArchive($, r.id, { step: 'blocked', reason: reasonOf(error) })
  }
}

const confirmArchive = async ($: $, id: string, title: string): Promise<void> => {
  await setArchive($, id, { step: 'archiving' })
  try {
    const res = (await $.mcp.call('ccd_session_mgmt', 'archive_session', {
      session_id: id,
      reason: '從 Session 總覽封存',
    })) as ToolResult
    if (res.isError === true) {
      await setArchive($, id, { step: 'failed', reason: textOf(res) })
      return
    }
  } catch (error) {
    await setArchive($, id, { step: 'failed', reason: reasonOf(error) })
    return
  }
  await fadeOut($, id)
  await refresh($)
  await setArchive($, id, undefined)
  await setFx($, id, undefined)
  later(say($, `已封存「${title}」`))
}

/** 只在使用者按 Enter 時查對話，含已封存的。 */
const runSearch = async ($: $, text: string): Promise<void> => {
  const query = text.trim()
  if (query.length < 2) return
  await update($, search, () => ({ query, isLoading: true, hits: [] }))
  let result: Search
  try {
    const res = (await $.mcp.call('ccd_session_mgmt', 'search_session_transcripts', {
      query,
      include_archived: true,
      limit: 20,
    })) as ToolResult
    const hits = res.isError === true ? undefined : parseHits(textOf(res))
    result =
      hits === undefined
        ? { query, isLoading: false, hits: [], error: textOf(res) || '看不懂搜尋結果' }
        : { query, isLoading: false, hits }
  } catch (error) {
    result = { query, isLoading: false, hits: [], error: reasonOf(error) }
  }
  // 結果回來前使用者可能已經換了關鍵字
  await update($, search, cur => (cur.query === query ? result : cur))
}

const setReply = ($: $, id: string, fn: (cur: Reply | undefined) => Reply | undefined) =>
  update($, replying, cur => {
    const next = { ...cur }
    const value = fn(cur[id])
    if (value === undefined) delete next[id]
    else next[id] = value
    return next
  })

/** 按「回覆」：只在這時讀最後一則訊息，只給使用者看。 */
const startReply = async ($: $, id: string): Promise<void> => {
  await setReply($, id, () => ({ isLoading: true, draft: '' }))
  let found: { last?: string; error?: string }
  try {
    const res = (await $.mcp.call('ccd_session_mgmt', 'list_events', { session_id: id, limit: 30 })) as ToolResult
    const last = res.isError === true ? undefined : lastAssistant(textOf(res))
    found = last === undefined ? { error: res.isError === true ? textOf(res) : '找不到 Claude 的回覆' } : { last }
  } catch (error) {
    found = { error: reasonOf(error) }
  }
  await setReply($, id, cur => (cur === undefined ? undefined : { ...cur, isLoading: false, ...found }))
}

/** 不替使用者送出：複製文字並打開 session，由使用者自己貼上送出，才算本人的回覆。 */
const sendReply = async ($: $, id: string, text: string, surface: Parameters<$['ui']['copy']>[0]['surface']) => {
  if (text.trim() === '') return
  const copied = await $.ui.copy({ text, ...(surface === undefined ? {} : { surface }) }).catch(() => ({ isCopied: false }))
  if (!copied.isCopied) {
    await setReply($, id, cur => (cur === undefined ? undefined : { ...cur, draft: text, note: 'copyFailed' }))
    return
  }
  await setReply($, id, cur => (cur === undefined ? undefined : { ...cur, draft: text, note: 'copied' }))
  await openSession($, id)
}

// ── 數字方塊的「比昨天」 ──

type Stat = { id: keyof Counts; label: string; icon: string; isMoreBetter: boolean }
const STATS: readonly Stat[] = [
  { id: 'waiting', label: '等你回覆', icon: '💬', isMoreBetter: false },
  { id: 'open', label: '還沒完', icon: '☰', isMoreBetter: false },
  { id: 'unmerged', label: '還沒合併', icon: '⑂', isMoreBetter: false },
  { id: 'doneToday', label: '今天做完', icon: '✓', isMoreBetter: true },
]

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'sessions', description: '打開 Session 總覽看板' })
    ticker?.cancel()
    ticks = 0
    ticker = $.clock.every(TICK_MS, () => {
      ticks += 1
      // 看板開著 30 秒更新一次，關著 60 秒
      void $.clock.now().then(now => {
        if (now - lastDrawn < SHOWN_MS || ticks % 2 === 0) void refresh($)
      })
    })
    void refresh($)
    return next(e)
  })

  on('command.run', { command: 'sessions' }, async $ => {
    void openBoard($)
    return {}
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const snap = await read($, snapshot)
    if (snap.at === 0) return next(e)
    const board = buildBoard(snap.records, await read($, merges), await read($, marks), snap.readError !== undefined)
    if (board.open === 0) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box key="session-overview" flexDirection="row" gap={1} alignItems="center">
        <Text>
          <Text color={board.waiting > 0 ? ACCENT : undefined} bold={board.waiting > 0}>
            {`${board.waiting} 件等你回覆`}
          </Text>
          {`，共 ${board.open} 件還沒完`}
        </Text>
        <Button key="board" label="看板" variant="primary" onPress={() => void openBoard($)} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Button, Input, Text } = els
    // 終端機沒有 Svg，改用文字
    const Svg = 'Svg' in els ? els.Svg : undefined
    const snap = await read($, snapshot)
    const m = await read($, merges)
    const arch = await read($, archiving)
    const replies = await read($, replying)
    const found = await read($, search)
    const effects = await read($, fx)
    const shownNotice = await read($, notice)
    const past = await read($, history)
    const v = await read($, view)
    const board: Board = buildBoard(snap.records, m, await read($, marks), snap.readError !== undefined)
    const now = await $.clock.now()
    lastDrawn = now
    const cols = e.props.bodyColumns
    const layout = cols < NARROW ? 'narrow' : cols < WIDE ? 'mid' : 'wide'
    const hasSide = layout !== 'narrow'

    const shown = board.cards.filter(c => v.project === ALL || c.record.projectPath === v.project)
    const projects = v.project === ALL ? board.projects : board.projects.filter(p => p.path === v.project)
    const pick = (patch: Partial<View>) => update($, view, cur => ({ ...cur, ...patch }))

    const spinner = (text: string) => (
      <Box flexDirection="row" gap={1} alignItems="center">
        {Svg !== undefined ? <Svg source={SPINNER} alt="" width={14} height={14} /> : <Text color={DIM}>…</Text>}
        <Text color={DIM}>{text}</Text>
      </Box>
    )
    // 黑色實心主按鈕
    const solid = (key: string, label: string, onPress: () => unknown) => (
      <Button key={key} label={label} plain onPress={() => later(onPress())}>
        <Box paddingX={2} backgroundColor={BLACK}>
          <Text color="#ffffff" weight="semibold">
            {label}
          </Text>
        </Box>
      </Button>
    )
    // 按下後變綠打勾
    const done = (key: string, label: string) => (
      <Box key={key} paddingX={1} backgroundColor={OK}>
        <Text color="#ffffff" weight="semibold">{`✓ ${label}`}</Text>
      </Box>
    )
    const tab = (key: string, label: string, isOn: boolean, onPress: () => unknown, onColor = BLACK) => (
      <Button key={key} label={label} plain onPress={() => later(onPress())}>
        <Box paddingX={1} backgroundColor={isOn ? onColor : CARD}>
          <Text color={isOn ? '#ffffff' : INK} weight={isOn ? 'semibold' : 'regular'}>
            {label}
          </Text>
        </Box>
      </Button>
    )
    const line = (text: string, color = INK) => (
      <Text color={color} maxLines={6}>
        {text}
      </Text>
    )

    const card = (c: Card) => {
      const r = c.record
      const id = r.id
      const step = arch[id]
      const reply = replies[id]
      const effect = effects[id]
      const tone = FADED[effect?.fade ?? 0]
      // 一排只有一顆黑色實心按鈕，其他是藍色純文字；按下的那顆暫時變綠
      const act = (key: string, label: string, onPress: () => unknown) =>
        effect?.ok?.key === key ? (
          done(`ok-${id}`, effect.ok.label)
        ) : (
          <Button key={`${key}-${id}`} label={label} plain onPress={() => later(onPress())}>
            <Text color={tone.accent}>{label}</Text>
          </Button>
        )
      const main =
        effect?.ok?.key === 'open' ? done(`ok-${id}`, effect.ok.label) : solid(`open-${id}`, '打開', () => openWithFeedback($, id))
      const extra: RenderChildren[] = []
      let buttons: RenderChildren[] = [main]
      if (step !== undefined) {
        // 封存：確認全由看板負責，app 不會再問
        const cancel = act('cancel', '取消', () => setArchive($, id, undefined))
        const sure = solid(`confirm-${id}`, '確定封存', () => confirmArchive($, id, r.title))
        if (step.step === 'checking') {
          extra.push(spinner('正在檢查 worktree'))
          buttons = [cancel]
        } else if (step.step === 'archiving') {
          extra.push(spinner('正在封存'))
          buttons = []
        } else if (step.step === 'blocked') {
          extra.push(line(`查不到 worktree 的狀態，請到 app 裡封存：${step.reason}`, WARN))
          buttons.push(cancel)
        } else if (step.step === 'failed') {
          extra.push(line(`封存失敗：${step.reason}`, WARN))
          buttons.push(cancel)
        } else {
          if (step.step === 'risk' && step.changed.length > 0) {
            extra.push(line(`還沒 commit 的修改：${step.changed.length} 個檔案：${few(step.changed)}`, WARN))
          }
          if (step.step === 'risk' && step.ignored.length > 0) {
            extra.push(line(`封存後會消失的檔案：${few(step.ignored)}`, WARN))
          }
          buttons = [sure, cancel]
        }
      } else if (reply !== undefined) {
        extra.push(
          <Text size="footnote" color={DIM}>
            最後一則訊息
          </Text>,
        )
        if (reply.isLoading) extra.push(spinner(''))
        else if (reply.error !== undefined) extra.push(line(`讀不到最後一則訊息：${reply.error}`, WARN))
        else if (reply.last !== undefined) {
          extra.push(
            <Box paddingX={1} backgroundColor={PAGE} overflowY="scroll" height={12}>
              <Text color={INK}>{reply.last}</Text>
            </Box>,
          )
        }
        extra.push(
          <Input
            key={`reply-${id}`}
            rows={3}
            placeholder="打好回覆，按 Enter"
            submitLabel="複製並打開"
            value={reply.draft}
            onInput={text => void setReply($, id, cur => (cur === undefined ? undefined : { ...cur, draft: text, note: undefined }))}
            onSubmit={(text, ev) => void sendReply($, id, text, ev.surface)}
          />,
        )
        if (reply.note === 'copied') extra.push(line('已複製並打開，貼上後按送出', ACCENT))
        if (reply.note === 'copyFailed') extra.push(line('複製失敗，文字還留在框裡', WARN))
        buttons.push(act('cancel', '取消', () => setReply($, id, () => undefined)))
      } else if (c.column === 'waiting' || c.column === 'talked') {
        if (c.column === 'waiting') buttons.push(act('reply', '回覆', () => startReply($, id)))
        buttons.push(act('done', '✓ 做完了', () => markWithFeedback($, id, 'done', 'done', '做完了')))
        buttons.push(act('keep', '還沒完', () => markWithFeedback($, id, 'open', 'keep', '還沒完')))
      } else if (c.column === 'done') {
        buttons.push(act('archive', '封存', () => startArchive($, r)))
        buttons.push(act('keep', '還沒完', () => markWithFeedback($, id, 'open', 'keep', '還沒完')))
      } else if (c.mark?.kind === 'open') {
        buttons.push(act('clear', '拿掉標記', () => markWithFeedback($, id, undefined, 'clear', '已拿掉')))
      }
      const tags: { text: string; isHot?: boolean }[] = []
      if (r.isWorking) tags.push({ text: '工作中，摘要是上一輪的' })
      if (r.summary === undefined) tags.push({ text: '沒有摘要' })
      if (c.column === 'talked' && c.isMaybeUnfinished) tags.push({ text: '可能沒做完', isHot: true })
      if (c.unmerged.length > 0) tags.push({ text: `${c.unmerged.length} 條分支還沒合併` })
      if (r.isPinned) tags.push({ text: '📌 釘選' })
      for (const a of c.also) if (a !== 'unmerged') tags.push({ text: COLUMNS.find(x => x.id === a)?.name ?? a })
      const isWaiting = c.column === 'waiting'
      const border = effect?.arrive === true ? OK : effect?.fade !== undefined ? tone.line : isWaiting ? ACCENT_LINE : LINE
      return (
        <Box
          key={`card-${id}`}
          flexDirection="column"
          gap={0}
          padding={1}
          borderStyle="round"
          borderColor={border}
          backgroundColor={effect?.arrive === true ? OK_BG : tone.bg}
          hover={{ borderColor: isWaiting ? ACCENT : LINE_HOVER }}
        >
          <Text size="footnote" color={tone.dim}>
            {[r.project, ago(r.lastActivityAt, now)].filter(x => x !== '').join('・')}
          </Text>
          <Text weight="semibold" color={tone.ink} maxLines={2}>
            {r.title}
          </Text>
          {r.summary !== undefined && (
            <Text color={tone.ink} maxLines={4}>
              {r.summary.detail}
            </Text>
          )}
          {r.summary?.action !== undefined && <Text color={tone.accent} maxLines={4}>{`要你：${r.summary.action}`}</Text>}
          {tags.length > 0 && (
            <Box flexDirection="row" flexWrap="wrap" gap={1} marginTop={1}>
              {tags.map(t => (
                <Box paddingX={1} backgroundColor={t.isHot === true ? ACCENT_BG : CHIP}>
                  <Text size="footnote" color={t.isHot === true ? ACCENT : CHIP_INK}>
                    {t.text}
                  </Text>
                </Box>
              ))}
            </Box>
          )}
          {extra.length > 0 && (
            <Box flexDirection="column" gap={1} marginTop={1}>
              {extra}
            </Box>
          )}
          {buttons.length > 0 && (
            <Box flexDirection="row" flexWrap="wrap" gap={2} alignItems="center" marginTop={1}>
              {buttons}
            </Box>
          )}
        </Box>
      )
    }

    // 寬：五欄，空的欄只留窄窄一條；中：一排三欄；窄：一次一欄
    const empties = COLUMNS.filter(col => !shown.some(c => c.column === col.id)).length
    const EMPTY_PCT = 10
    const fullPct = Math.floor((100 - EMPTY_PCT * empties) / Math.max(1, COLUMNS.length - empties))
    const column = (col: { id: Column; name: string }) => {
      const cards = shown.filter(c => c.column === col.id)
      const width = layout === 'narrow' ? '100%' : layout === 'mid' ? '32%' : `${cards.length === 0 ? EMPTY_PCT : fullPct}%`
      const isWaiting = col.id === 'waiting'
      return (
        <Box key={`col-${col.id}`} flexDirection="column" gap={1} width={width} flexShrink={1}>
          {layout !== 'narrow' && (
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text weight="bold" color={isWaiting ? ACCENT : INK}>
                {col.name}
              </Text>
              <Box paddingX={1} backgroundColor={isWaiting ? ACCENT_BG : LINE}>
                <Text size="footnote" weight="semibold" color={isWaiting ? ACCENT : CHIP_INK}>
                  {String(cards.length)}
                </Text>
              </Box>
            </Box>
          )}
          {cards.map(card)}
        </Box>
      )
    }

    const notes: string[] = []
    const lefts = projects.flatMap(p => {
      const n = (m.unclaimed[p.path] ?? []).length
      return n > 0 ? [{ name: p.name, n }] : []
    })
    const total = lefts.reduce((sum, x) => sum + x.n, 0)
    if (total > 0) {
      notes.push(
        v.project === ALL
          ? `另有 ${total} 條分支沒人認領：${lefts.map(x => `${x.name} ${x.n}`).join('、')}`
          : `另有 ${total} 條分支沒人認領`,
      )
    }
    for (const p of projects) {
      const err = m.errors[p.path]
      if (err !== undefined) notes.push(v.project === ALL ? `${p.name}：${err}` : err)
    }

    // 數字方塊：選了專案時只算那個專案，「比昨天」只在全部專案時顯示
    const counts = countsOf(shown, now)
    const yesterday = v.project === ALL ? past.yesterday : undefined
    const stat = (s: Stat) => {
      const n = counts[s.id]
      let trend: RenderChildren = null
      if (yesterday !== undefined) {
        const d = n - yesterday[s.id]
        trend =
          d === 0 ? (
            <Text size="footnote" color={DIM}>
              跟昨天一樣
            </Text>
          ) : (
            <Text size="footnote" color={DIM}>
              <Text weight="semibold" color={d > 0 === s.isMoreBetter ? OK : BAD}>
                {d > 0 ? `+${d}` : `−${-d}`}
              </Text>
              {' 比昨天'}
            </Text>
          )
      }
      return (
        <Box key={`stat-${s.id}`} flexDirection="column" flexGrow={1} padding={1} borderStyle="round" borderColor={LINE} backgroundColor={CARD}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start">
            <Box flexDirection="column">
              <Text size="footnote" color={DIM}>
                {s.label}
              </Text>
              <Text size="title" weight="bold" color={INK}>
                {String(n)}
              </Text>
            </Box>
            <Box paddingX={1} backgroundColor={BLACK}>
              <Text color="#ffffff">{s.icon}</Text>
            </Box>
          </Box>
          {trend}
        </Box>
      )
    }
    const stats =
      layout === 'narrow' ? (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1}>
            {STATS.slice(0, 2).map(stat)}
          </Box>
          <Box flexDirection="row" gap={1}>
            {STATS.slice(2).map(stat)}
          </Box>
        </Box>
      ) : (
        <Box flexDirection="row" gap={1}>
          {STATS.map(stat)}
        </Box>
      )

    const current = COLUMNS.find(c => c.id === v.column) ?? COLUMNS[0]!
    const heading = v.project === ALL ? '全部專案' : (board.projects.find(p => p.path === v.project)?.name ?? '全部專案')

    // 左側選單：選中的那項黑底白字
    const navItem = (key: string, name: string, n: number, isOn: boolean, onPress: () => unknown) => (
      <Button key={key} label={`${name} ${n}`} plain onPress={() => later(onPress())}>
        <Box flexDirection="row" justifyContent="space-between" paddingX={1} backgroundColor={isOn ? BLACK : CARD}>
          <Text color={isOn ? '#ffffff' : INK} weight={isOn ? 'semibold' : 'regular'} maxLines={1}>
            {name}
          </Text>
          <Text color={isOn ? '#d1d5db' : DIM}>{String(n)}</Text>
        </Box>
      </Button>
    )
    const side = (
      <Box key="side" flexDirection="column" gap={0} width={SIDE} flexShrink={0} padding={1} borderStyle="round" borderColor={LINE} backgroundColor={CARD}>
        {navItem('project-all', '全部', board.open, v.project === ALL, () => pick({ project: ALL }))}
        {board.projects.map(p =>
          navItem(`project-${p.path || 'none'}`, p.name, p.open, v.project === p.path, () => pick({ project: p.path })),
        )}
      </Box>
    )

    const searchBox = (
      <Input key="search" placeholder="搜尋對話，含已封存的" submitLabel="搜尋" onSubmit={text => void runSearch($, text)} />
    )

    const results = found.query !== '' && (
      <Box key="results" flexDirection="column" gap={1} padding={1} borderStyle="round" borderColor={LINE} backgroundColor={CARD}>
        <Box flexDirection="row" gap={2} alignItems="center">
          {found.isLoading ? (
            spinner(`搜尋中「${found.query}」`)
          ) : (
            <Text weight="bold" color={INK}>
              {`搜尋「${found.query}」：${found.hits.length} 筆`}
            </Text>
          )}
          <Button key="search-clear" label="清除搜尋" plain onPress={() => void update($, search, () => NO_SEARCH)}>
            <Text color={ACCENT}>清除搜尋</Text>
          </Button>
        </Box>
        {found.error !== undefined && line(`搜尋失敗：${found.error}`, WARN)}
        {!found.isLoading && found.error === undefined && found.hits.length === 0 && line('找不到', DIM)}
        {found.hits.map(hit => (
          <Box key={`hit-${hit.id}`} flexDirection="column" padding={1} backgroundColor={PAGE}>
            <Text weight="semibold" color={INK} maxLines={1}>
              {hit.title}
            </Text>
            <Box flexDirection="row" gap={1}>
              <Box paddingX={1} backgroundColor={LINE}>
                <Text size="footnote" color={CHIP_INK}>
                  {hit.project}
                </Text>
              </Box>
              {hit.isArchived && (
                <Box paddingX={1} backgroundColor={LINE}>
                  <Text size="footnote" color={CHIP_INK}>
                    已封存
                  </Text>
                </Box>
              )}
            </Box>
            <Text size="footnote" color={DIM} maxLines={2}>
              {hit.snippet}
            </Text>
            <Box flexDirection="row" marginTop={1}>
              {solid(`hit-open-${hit.id}`, '打開', () => openSession($, hit.id))}
            </Box>
          </Box>
        ))}
      </Box>
    )

    const main = (
      <Box key="main" flexDirection="column" gap={1} flexGrow={1} flexShrink={1}>
        {snap.readError !== undefined && (
          <Text color={WARN} weight="semibold">
            讀不到摘要，可能是 app 更新了。先用 app 的清單，全部算還沒完。
          </Text>
        )}
        <Box flexDirection={layout === 'narrow' ? 'column' : 'row'} gap={1} justifyContent="space-between">
          <Box flexDirection="column" flexShrink={1}>
            <Text size="heading" weight="bold" color={INK}>
              {heading}
            </Text>
            {notes.map(n => (
              <Text size="footnote" color={DIM}>
                {n}
              </Text>
            ))}
          </Box>
          <Box width={layout === 'narrow' ? '100%' : 40} flexShrink={0}>
            {searchBox}
          </Box>
        </Box>
        {layout === 'narrow' && (
          <Box flexDirection="row" gap={1} overflowX="scroll">
            {tab('project-all', `全部 ${board.open}`, v.project === ALL, () => pick({ project: ALL }))}
            {board.projects.map(p =>
              tab(`project-${p.path || 'none'}`, `${p.name} ${p.open}`, v.project === p.path, () => pick({ project: p.path })),
            )}
          </Box>
        )}
        {shownNotice.text !== '' && (
          <Box key="notice" flexDirection="row">
            <Box paddingX={2} backgroundColor={BLACK}>
              <Text color="#ffffff">{shownNotice.text}</Text>
            </Box>
          </Box>
        )}
        {stats}
        {results}
        {layout === 'narrow' ? (
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {COLUMNS.map(c =>
                tab(
                  `tab-${c.id}`,
                  `${c.name} ${shown.filter(x => x.column === c.id).length}`,
                  c.id === current.id,
                  () => pick({ column: c.id }),
                  ACCENT,
                ),
              )}
            </Box>
            {column(current)}
          </Box>
        ) : (
          <Box flexDirection="row" flexWrap={layout === 'mid' ? 'wrap' : 'nowrap'} gap={1} alignItems="flex-start">
            {COLUMNS.map(column)}
          </Box>
        )}
      </Box>
    )

    return (
      <Box flexDirection="row" gap={1} padding={1} backgroundColor={PAGE} minHeight={e.props.scroll.bodyRows}>
        {hasSide && side}
        {main}
      </Box>
    )
  })
}
