// Links to a GitHub, GitLab or Forgejo repository's issues and pull/merge requests, as written in a page's
// text: `#12` is issue 12, `!34` pull or merge request 34, and `owner/repo#12` or
// `group/project!34` the same in another repository on the same host. Which repository is read
// from the project's `origin` remote (https or ssh), so self-hosted GitLab works too; without one,
// or one whose host's name says none of them, it links nothing (a self-hosted Forgejo's never does). `forge({ repo, host, kind })` in the
// config says it instead. Links only: nothing is fetched.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { definePlugin, type Plugin, type TextLink } from '@bigmistqke/workpad'

export type ForgeKind = 'github' | 'gitlab' | 'forgejo'
export interface Forge {
  kind: ForgeKind
  host: string
  repo: string
}

/** A git remote's URL → its host and repository path: https, ssh (`git@host:path`), ssh://. */
export function parseRemote(url: string): { host: string; repo: string } | null {
  const u = url.trim()
  const scp = /^[\w.-]+@([^:/]+):(.+?)(?:\.git)?\/?$/.exec(u)
  if (scp) return { host: scp[1], repo: scp[2] }
  const full = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(u)
  if (full) return { host: full[1], repo: full[2] }
  return null
}

/** GitHub, GitLab or Forgejo (codeberg.org runs it), by the host's name; null for any other. */
export const kindOf = (host: string): ForgeKind | null =>
  /(^|\.)github\./.test(host)
    ? 'github'
    : /(^|\.)gitlab\./.test(host) || /^gitlab/.test(host)
      ? 'gitlab'
      : host === 'codeberg.org'
        ? 'forgejo'
        : null

/** The links for one forge: issues (`#n`) and pull or merge requests (`!n`), here or in `owner/repo`. */
export function forgeLinks({ kind, host, repo }: Forge): TextLink[] {
  const base = (path: string | undefined) => `https://${host}/${path ?? repo}`
  // after the start, a space or punctuation, so `C#1`, `a/b.md#12` and `x!3` stay text; an optional
  // repository in front (`owner/repo#12`); then the number, ending at a word's end
  const ref = (sign: string) => new RegExp(`(?<![\\w/.#!-])(?:([\\w.-]+(?:/[\\w.-]+)+))?${sign}(\\d+)(?![\\w-])`, 'g')
  // Forgejo: issues and pull requests share their numbers, `#n` is either (Forgejo redirects) and `!n` a pull request
  const issue = kind === 'gitlab' ? '-/issues' : 'issues'
  const change = { github: 'pull', gitlab: '-/merge_requests', forgejo: 'pulls' }[kind]
  const what = kind === 'gitlab' ? 'merge request' : 'pull request'
  return [
    { pattern: ref('#'), href: m => `${base(m[1])}/${issue}/${m[2]}`, title: m => `issue ${m[1] ?? repo}#${m[2]}` },
    { pattern: ref('!'), href: m => `${base(m[1])}/${change}/${m[2]}`, title: m => `${what} ${m[1] ?? repo}!${m[2]}` },
  ]
}

/**
 * The config file of the git repository `dir` is in (a linked worktree's or submodule's `.git` file
 * followed, then its common folder), or null outside one: what `git remote` reads `origin` from.
 */
export function gitConfigFile(dir: string): string | null {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const dot = path.join(at, '.git')
    let gitDir: string | undefined
    try {
      if (fs.statSync(dot).isDirectory()) gitDir = dot
      else {
        const named = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dot, 'utf8'))?.[1]?.trim()
        if (named) gitDir = path.resolve(at, named)
      }
    } catch {
      /* no .git here */
    }
    if (gitDir) {
      try {
        gitDir = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim())
      } catch {
        /* its own common folder */
      }
      return path.join(gitDir, 'config')
    }
    if (at === path.dirname(at)) return null
  }
}

/** What detect() found for a folder, and the state of the git config it read it from. */
const detected = new Map<string, { config: string; forge: Forge | null }>()

/**
 * The project's forge, from its `origin` remote; null without one it knows. Outside a repository,
 * null without asking git; inside one, git is asked once, and again only when its config changed.
 */
export function detect(dir: string): Forge | null {
  // a repository named by the environment, as git finds it
  const file = process.env.GIT_DIR ? path.resolve(dir, process.env.GIT_DIR, 'config') : gitConfigFile(dir)
  if (!file) return null
  let config: string
  try {
    const stat = fs.statSync(file)
    config = `${file} ${stat.mtimeMs} ${stat.size}`
  } catch {
    config = `${file} none`
  }
  const known = detected.get(dir)
  if (known?.config === config) return known.forge
  let url: string | null
  try {
    url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    url = null
  }
  const remote = url === null ? null : parseRemote(url)
  const kind = remote && kindOf(remote.host)
  const forge = remote && kind ? { kind, ...remote } : null
  detected.set(dir, { config, forge })
  return forge
}

export interface ForgeOptions {
  /** the repository's path on its host: `owner/repo`, `group/subgroup/project` */
  repo?: string
  /** github.com, gitlab.com, codeberg.org, or a self-hosted GitLab's or Forgejo's host */
  host?: string
  kind?: ForgeKind
}

export default function forge(options: ForgeOptions = {}): Plugin {
  return definePlugin({
    name: 'forge',
    links({ dir }) {
      const found = detect(dir)
      const host = options.host ?? found?.host
      const repo = options.repo ?? found?.repo
      const kind = options.kind ?? (options.host ? kindOf(options.host) : null) ?? found?.kind
      return host && repo && kind ? forgeLinks({ kind, host, repo }) : []
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
