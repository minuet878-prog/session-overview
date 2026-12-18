// 合併檢查：查 git 和 GitHub，算出每個 session 還沒合併的分支，和沒人認領的分支。
import type { Merges, SessionRecord } from '../types'

export type Run = (argv: readonly string[], cwd: string) => Promise<{ exitCode: number; stdout: string; stderr: string }>

const lines = (s: string): string[] => s.split('\n').map(l => l.trim()).filter(l => l !== '')
const bare = (b: string): string => b.replace(/^(remotes\/)?origin\//, '')

async function ok(run: Run, argv: readonly string[], cwd: string): Promise<string> {
  const r = await run(argv, cwd)
  if (r.exitCode !== 0) throw new Error(lines(r.stderr)[0] ?? `${argv[0]} 結束碼 ${r.exitCode}`)
  return r.stdout
}

type RepoFacts = { notMerged: Set<string>; mergedPr: Set<string>; openPr: Set<string>; base: string; ghError?: string }

async function repoFacts(run: Run, root: string): Promise<RepoFacts> {
  // 預設分支：遠端記的那條；沒有遠端時找 main、master，都沒有就用目前的分支
  let ref = ''
  const head = await run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root)
  if (head.exitCode === 0) ref = head.stdout.trim()
  for (const name of ['main', 'master']) {
    if (ref !== '') break
    if ((await run(['git', 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`], root)).exitCode === 0) ref = name
  }
  if (ref === '') ref = (await ok(run, ['git', 'symbolic-ref', '--short', 'HEAD'], root)).trim()
  const base = bare(ref)
  // 只看本機和自己遠端（origin）的分支，fork 來源的分支不算
  const out = await ok(
    run,
    ['git', 'for-each-ref', '--no-merged', ref, '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin'],
    root,
  )
  const notMerged = new Set(lines(out).map(bare).filter(b => b !== 'HEAD' && b !== base && b !== 'origin'))
  const mergedPr = new Set<string>()
  const openPr = new Set<string>()
  let ghError: string | undefined
  try {
    const json = await ok(run, ['gh', 'pr', 'list', '--state', 'all', '--limit', '300', '--json', 'headRefName,state'], root)
    for (const p of JSON.parse(json) as { headRefName: string; state: string }[]) {
      if (p.state === 'MERGED') mergedPr.add(p.headRefName)
      if (p.state === 'OPEN') openPr.add(p.headRefName)
    }
  } catch (error) {
    // 沒有接遠端的專案本來就沒有 PR，不算錯
    if (!/no git remotes|none of the git remotes/i.test(String(error))) {
      ghError = `查不到 GitHub：${String(error).replace(/^Error: /, '')}`
    }
  }
  return { notMerged, mergedPr, openPr, base, ...(ghError === undefined ? {} : { ghError }) }
}

/** 分支還沒合併：還在「沒併入預設分支」的清單裡、又沒有已合併的 PR；或有開著的 PR。 */
export async function checkMerges(run: Run, records: readonly SessionRecord[], now: number): Promise<Merges> {
  const bySession: Record<string, string[]> = {}
  const unclaimed: Record<string, string[]> = {}
  const errors: Record<string, string> = {}
  const roots = [...new Set(records.map(r => r.projectPath).filter(p => p !== ''))]

  for (const root of roots) {
    const mine = records.filter(r => r.projectPath === root)
    let facts: RepoFacts
    try {
      const top = (await ok(run, ['git', 'rev-parse', '--show-toplevel'], root)).trim()
      if (top !== root) continue
      facts = await repoFacts(run, root)
    } catch (error) {
      if (!/not a git repository|不是一個 git/i.test(String(error))) {
        errors[root] = `查不到 git：${String(error).replace(/^Error: /, '')}`
      }
      continue
    }
    if (facts.ghError !== undefined) errors[root] = facts.ghError

    const claimed = new Set<string>()
    for (const r of mine) {
      const named = new Set([...r.branches, ...r.prs.map(p => p.branch)])
      if (r.worktree !== undefined) {
        const cur = await run(['git', 'branch', '--show-current'], r.worktree)
        if (cur.exitCode === 0 && cur.stdout.trim() !== '') named.add(cur.stdout.trim())
      }
      named.delete(facts.base)
      for (const b of named) claimed.add(b)
      const open = [...named].filter(
        b => facts.openPr.has(b) || (facts.notMerged.has(b) && !facts.mergedPr.has(b)),
      )
      const prs = r.prs.filter(p => p.state === 'OPEN' || facts.openPr.has(p.branch))
      const shown = open.map(b => {
        const pr = prs.find(p => p.branch === b)
        return pr === undefined ? b : `PR #${pr.number}`
      })
      if (shown.length > 0) bySession[r.id] = shown
    }
    const left = [...facts.notMerged].filter(b => !claimed.has(b) && !facts.mergedPr.has(b)).sort()
    if (left.length > 0) unclaimed[root] = left
  }
  return { at: now, bySession, unclaimed, errors }
}
