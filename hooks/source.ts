// 讀取：app 檔案的格式只在這裡出現。只讀，不寫。
import type { EngineInterface } from 'claude-code'
import type { Pr, SessionRecord, Snapshot, Summary } from '../types'

type $ = EngineInterface

/** app 官方清單裡的一列（list_sessions）。 */
export type Official = {
  sessionId: string
  title?: string
  cwd?: string
  state?: string
  pinned?: boolean
  isArchived?: boolean
  lastActivityAt?: string | number
}

const NO_PROJECT = '沒有專案'

export function projectOf(dir: string): { path: string; name: string } {
  if (dir === '' || dir.includes('/Library/Application Support/Claude/scratch-workspaces/')) {
    return { path: '', name: NO_PROJECT }
  }
  const root = dir.replace(/\/\.claude\/worktrees\/.*$/, '').replace(/\/+$/, '')
  return { path: root, name: root.split('/').pop() || root }
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const time = (v: unknown): number =>
  typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) || 0 : 0

/** 一個 session 檔，整理成 SessionRecord；格式不對就是 undefined。封存的也是 undefined。 */
export function parseSession(raw: unknown, official?: Official): SessionRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const d = raw as Record<string, unknown>
  const id = text(d.sessionId)
  if (id === undefined || typeof d.title !== 'string') return undefined
  if (d.isArchived === true) return undefined

  const origin = text(d.originCwd) ?? text(d.cwd) ?? ''
  const cwd = text(d.cwd) ?? origin
  const project = projectOf(origin)

  const s = d.postTurnSummary as Record<string, unknown> | undefined
  const summary: Summary | undefined =
    s && typeof s === 'object' && text(s.status_detail) !== undefined
      ? {
          category: text(s.status_category) ?? '',
          detail: String(s.status_detail),
          ...(text(s.needs_action) === undefined ? {} : { action: String(s.needs_action) }),
        }
      : undefined

  const branches: string[] = []
  for (const w of Array.isArray(d.writtenBranches) ? d.writtenBranches : []) {
    if (typeof w !== 'string') continue
    const [repo, branch] = w.split('\u0000')
    if (branch !== undefined && projectOf(repo ?? '').path === project.path) branches.push(branch)
  }
  const prs: Pr[] = []
  for (const p of Array.isArray(d.prs) ? d.prs : []) {
    const pr = p as Record<string, unknown>
    if (typeof pr.prNumber === 'number' && typeof pr.branch === 'string') {
      prs.push({ number: pr.prNumber, branch: pr.branch, state: text(pr.state) ?? '' })
    }
  }

  const state = official?.state
  const isWorking = state === 'working' || (state === undefined && d.turnOpenAt !== undefined)
  return {
    id,
    title: d.title,
    project: project.name,
    projectPath: project.path,
    ...(cwd.includes('/.claude/worktrees/') ? { worktree: cwd } : {}),
    lastActivityAt: time(d.lastActivityAt),
    isWorking,
    isStale: summary !== undefined && text(d.postTurnSummaryFor) !== text(d.lastAssistantUuid),
    isWaiting:
      state === 'needs_input' ||
      summary?.category === 'blocked' ||
      summary?.action !== undefined ||
      d.interruptedAwaitingPerson === true,
    isPinned: d.isStarred === true || official?.pinned === true,
    ...(summary === undefined ? {} : { summary }),
    branches,
    prs,
  }
}

/** app 的檔案讀不到時，只靠官方清單：沒有摘要，全部算還沒完。 */
export function fromOfficial(o: Official): SessionRecord | undefined {
  if (o.isArchived === true || typeof o.sessionId !== 'string') return undefined
  const project = projectOf(o.cwd ?? '')
  return {
    id: o.sessionId,
    title: o.title ?? o.sessionId,
    project: project.name,
    projectPath: project.path,
    lastActivityAt: time(o.lastActivityAt),
    isWorking: o.state === 'working',
    isStale: false,
    isWaiting: o.state === 'needs_input',
    isPinned: o.pinned === true,
    branches: [],
    prs: [],
  }
}

export const ROOT = 'Library/Application Support/Claude/claude-code-sessions'

async function officialList($: $): Promise<Official[] | undefined> {
  try {
    const { content, isError } = await $.mcp.call('ccd_session_mgmt', 'list_sessions', { limit: 500 })
    if (isError === true) return undefined
    const body = (content ?? []).map(c => ('text' in c && typeof c.text === 'string' ? c.text : '')).join('')
    const list: unknown = JSON.parse(body.slice(body.indexOf('[')))
    return Array.isArray(list) ? (list as Official[]) : undefined
  } catch {
    return undefined
  }
}

async function sessionFiles($: $, root: string): Promise<string[]> {
  const files: string[] = []
  for (const a of await $.fs.list(root)) {
    if (a.kind !== 'dir') continue
    for (const b of await $.fs.list(`${root}/${a.name}`)) {
      if (b.kind !== 'dir') continue
      const dir = `${root}/${a.name}/${b.name}`
      for (const f of await $.fs.list(dir)) {
        if (f.kind === 'file' && /^local_.*\.json$/.test(f.name)) files.push(`${dir}/${f.name}`)
      }
    }
  }
  return files
}

export async function readSnapshot($: $): Promise<Snapshot> {
  const now = await $.clock.now()
  const official = await officialList($)
  const byId = new Map((official ?? []).map(o => [o.sessionId, o]))
  let readError: string | undefined
  const records: SessionRecord[] = []
  try {
    const home = (await $.env.get('HOME')) ?? ''
    const files = await sessionFiles($, `${home}/${ROOT}`)
    let shaped = 0
    for (const path of files) {
      let raw: unknown
      try {
        raw = JSON.parse(String(await $.fs.read(path)))
      } catch {
        continue
      }
      const d = raw as { sessionId?: unknown; title?: unknown }
      if (typeof d?.sessionId !== 'string' || typeof d.title !== 'string') continue
      shaped += 1
      const r = parseSession(raw, byId.get(d.sessionId))
      if (r !== undefined) records.push(r)
    }
    if (shaped === 0) readError = files.length === 0 ? '找不到 session 檔案' : '檔案格式看不懂'
  } catch (error) {
    readError = String(error)
  }
  if (readError === undefined) return { records, at: now }
  const fallback = (official ?? []).flatMap(o => fromOfficial(o) ?? [])
  return { records: fallback, readError, at: now }
}
