/**
 * Runs `workpad -C <host>:<path> <command>` on another machine's board over ssh.
 *
 * `workpad -C <host>:<path> <command> …` (or WORKPAD_PROJECT=<host>:<path>): the command runs on
 * another machine's board, by that machine's own workpad over ssh. Nothing of the project is looked
 * up here: the remote's command line does all the work on its own files, and what it prints, reads
 * and exits with passes through.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

/** Another machine's folder, as scp and rsync name it: `host:path`. */
export interface Remote {
  /** what one would type after `ssh`: a host of ~/.ssh/config, or user@host */
  host: string
  /** the folder there; relative to the home folder, as with scp */
  path: string
}

/**
 * The remote folder `given` (-C's folder, or WORKPAD_PROJECT) names, or null for a local one: a
 * `host:path` whose host (before the first colon) has no slash, unless the whole is a folder here,
 * so that a local folder with a colon in its name still works. On Windows a drive (`C:\`) is local.
 */
export function remoteAddress(given: string, cwd: string): Remote | null {
  const remote = parseRemote(given)
  if (!remote || isDir(path.resolve(cwd, given))) return null
  return remote
}

/**
 * `host:path` as written, whatever is on this disk: the host before the first colon, without a
 * slash, the folder after it; null for anything else. On Windows a drive (`C:\`) is no host.
 */
export function parseRemote(given: string): Remote | null {
  const colon = given.indexOf(':')
  if (colon <= 0) return null
  const host = given.slice(0, colon)
  // a host never starts with -: ssh would take it as an option
  if (host.includes('/') || host.startsWith('-')) return null
  if (process.platform === 'win32' && /^[a-z]$/i.test(host)) return null
  return { host, path: given.slice(colon + 1) }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** A word quoted for a POSIX shell (and fish): as it is when it needs no quoting. */
const quote = (word: string) => (/^[\w./:@%+=,-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`)

/**
 * The remote folder as a shell word: a leading `~` or `~user` left unquoted, for the remote's shell
 * to expand into its home folder (`mini:~/rg/develop`); no folder at all is the home folder, as
 * `host:` is for scp.
 */
export function folderWord(folder: string): string {
  if (!folder) return '.'
  const home = /^(~[\w.-]*)(\/.*)?$/.exec(folder)
  if (home) return home[1]! + (home[2] ? quote(home[2]) : '')
  return quote(folder)
}

/**
 * The arguments for ssh that run `workpad -C <path> <args>` on the remote. ssh hands its command to
 * the remote user's shell as one string, and that shell runs it without being a login shell: zsh
 * reads only .zshenv, bash only .bashrc, so a workpad on a PATH set in .zprofile or .bash_profile
 * (Homebrew, a Node version manager) isn't found. So the string starts the user's own shell again
 * as a login shell, `exec "$SHELL" -lc '<command>'`, which works the same from zsh, bash and fish
 * and finds workpad as a terminal there would. BatchMode: an agent's command fails at once rather
 * than wait at a password prompt nobody sees; ConnectTimeout: a machine that is off fails in
 * seconds. No tty is asked for: no command needs one, and with one the remote's standard error and
 * output would come back as one stream.
 */
export function sshArgs(remote: Remote, args: string[]): string[] {
  const command = ['workpad', '-C', folderWord(remote.path), ...args.map(quote)].join(' ')
  return ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', remote.host, `exec "$SHELL" -lc ${quote(command)}`]
}

/** The options that read a file, `-` for standard input: the core's, and the task list's. */
const FILE_OPTIONS = ['--file', '--text-file', '--replace-with', '--reflection']
/** fetch's options for a body, a file when `@file` (`@-` for standard input), as curl's. */
const BODY_OPTIONS = ['-d', '--data', '--data-binary']

/**
 * The arguments with the one file of this machine they name, which the remote can't read, as
 * standard input instead (`--file plan.md` as `--file -`), and that file's content; `input`
 * undefined when they name none. A second file, or one with standard input already taken (`--file
 * - --text-file reply.md`), is an error: there is one standard input to send them on.
 */
export function filesThroughStdin(args: string[], cwd: string): { args: string[]; input?: Buffer } {
  const fetch = args[0] === 'fetch'
  // each place an argument names a file: its index, the option, whether the value is joined to it
  // (`--file=x`, `-d@x`), and the file (`-` for standard input)
  const named: { at: number; option: string; joined: string | null; file: string }[] = []
  for (let i = 1; i < args.length; i++) {
    const a = args[i]!
    if (a === '--') break
    const [option, joined] =
      a.startsWith('--') && a.includes('=')
        ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]
        : fetch && /^-d./.test(a)
          ? ['-d', a.slice(2)]
          : [a, null]
    const body = fetch && BODY_OPTIONS.includes(option)
    if (!body && !FILE_OPTIONS.includes(option)) continue
    const value = joined ?? args[i + 1]
    if (value === undefined) continue
    if (joined === null) i++
    // a body that isn't `@file` is the body itself
    if (body && !value.startsWith('@')) continue
    named.push({ at: joined === null ? i - 1 : i, option, joined, file: body ? value.slice(1) : value })
  }
  const files = named.filter(n => n.file !== '-')
  if (!files.length) return { args }
  const said = (n: (typeof named)[number]) => `${n.option} ${n.file}`
  if (files.length > 1)
    throw new Error(
      `${files.map(said).join(' and ')}: only one file of this machine can go to the remote, as its standard input`,
    )
  const stdin = named.find(n => n.file === '-')
  if (stdin)
    throw new Error(
      `${said(files[0]!)}: the file goes to the remote as its standard input, which ${stdin.option} - takes already`,
    )
  const { at, option, joined, file } = files[0]!
  const from = path.resolve(cwd, file)
  if (!fs.existsSync(from)) throw new Error(`${option} ${file}: no such file`)
  const dash = BODY_OPTIONS.includes(option) && fetch ? '@-' : '-'
  const changed = [...args]
  if (joined === null) changed[at + 1] = dash
  else changed[at] = option === '-d' ? `-d${dash}` : `${option}=${dash}`
  return { args: changed, input: fs.readFileSync(from) }
}

/** Where the remote's command reads and prints: the command's own (Io in src/cli.ts). */
export interface RemoteIo {
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
  /** its standard input, when not the process's own */
  stdin?: string | Uint8Array
}

/**
 * Run `workpad -C <path> <args>` on the remote machine: its exit code, once it ended (ssh's own,
 * 255, when it couldn't connect). The process's standard streams are the remote command's when the
 * command has them; one run in-process (a test) gets what it was given.
 */
export function runRemote(remote: Remote, args: string[], io: RemoteIo): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn('ssh', sshArgs(remote, args), {
      stdio: [
        io.stdin === undefined ? 'inherit' : 'pipe',
        io.stdout === process.stdout ? 'inherit' : 'pipe',
        io.stderr === process.stderr ? 'inherit' : 'pipe',
      ],
    })
    child.on('error', err => reject(new Error(`ssh ${remote.host}: ${err.message}`)))
    child.stdout?.pipe(io.stdout, { end: false })
    child.stderr?.pipe(io.stderr, { end: false })
    // a remote command that ends without reading all of it closes the pipe: not an error here
    child.stdin?.on('error', () => {})
    child.stdin?.end(io.stdin)
    child.on('close', code => resolve(code ?? 1))
  })
}
