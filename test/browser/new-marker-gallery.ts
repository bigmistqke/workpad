// The new marker's fuzz runs, for a person to look at: the probe (new-marker.ts) checks what it can
// measure, but a bar in the wrong place can pass every check and still look wrong. This replays
// fuzz runs (the same edits as new-marker-fuzz.test.ts makes from a seed) and writes a workpad page
// with, per edit: what it did, a picture right after the update, a short video of the transition
// at half speed, what got marked and what the probe said.
//
//   node test/browser/new-marker-gallery.ts [--out <pages dir>] [--steps 10] [--open 4] [run ...]
//
// A run is `page:<seed>[:<width>][:light|dark]` or `board:<seed>[:<width>][:light|dark][:state|project]`;
// width and columns default to what the fuzz test picks from the seed. Without runs, a varied set.
// It writes <out>/fuzz-markers.md and its files in <out>/fuzz-markers/ (emptied first); --out
// defaults to this checkout's .workpad/pages/review. Needs ffmpeg for the videos.
//
// The marks are kept from fading for the picture: the page is told its tab is hidden while an
// update comes in (nothing counts as seen), and shown again before the next, so the marks of one
// edit are gone before the next one's are made.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { CDPSession, Page } from 'playwright'
import { makeBoardEdits, makePageEdits, rng, runBoard, runPage, viewOf, widthOf, type Watch } from './new-marker.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

// ---- arguments -----------------------------------------------------------------------------------

type Run = { kind: 'page' | 'board'; seed: number; width: number; theme: 'light' | 'dark'; view: 'state' | 'project' }

const args = process.argv.slice(2)
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(name)
  if (i < 0) return fallback
  const [, value] = args.splice(i, 2)
  return value
}
const OUT = path.resolve(flag('--out', path.join(ROOT, '.workpad', 'pages', 'review')))
const STEPS = Number(flag('--steps', '10'))
/** the steps of a run shown open; the rest folded */
const OPEN = Number(flag('--open', '4'))

function parse(spec: string): Run {
  const [kind, seedText, ...rest] = spec.split(':')
  if (kind !== 'page' && kind !== 'board') throw new Error(`a run is page:<seed>… or board:<seed>…, not ${spec}`)
  const seed = Number(seedText)
  const width = Number(rest.find(r => /^\d+$/.test(r))) || (kind === 'page' ? widthOf(seed) : 1300)
  const theme = rest.includes('dark') ? 'dark' : 'light'
  const view = rest.includes('project') ? 'project' : rest.includes('state') ? 'state' : viewOf(seed)
  return { kind, seed, width, theme, view }
}

// the fuzz test's own widths and columns for these seeds: each width twice, each theme, both views
const DEFAULT = [
  'page:6:light',
  'page:7:dark',
  'page:5:light',
  'page:9:dark',
  'page:1:light',
  'page:16:dark',
  'board:21:light',
  'board:23:dark',
]
const RUNS = (args.length ? args : DEFAULT).map(parse)

// ---- one step, recorded ----------------------------------------------------------------------------

type Shot = {
  n: number
  edit: number
  what: string
  marked: string[]
  problems: string[]
  image: string
  video: string | null
}

const FILES = path.join(OUT, 'fuzz-markers')
/** how long after the write the video goes on: the bar's fade in is 1.2s */
const AFTER_MS = 1600

/** Ends a run once it has its steps. */
class Enough extends Error {}

function watcher(run: Run, shots: Shot[]): Watch {
  const prefix = `${run.kind === 'page' ? 'p' : 'o'}${run.seed}`
  let cdp: CDPSession
  let frames: { data: Buffer; ts: number }[] = []
  let wrote = 0
  return {
    context: { colorScheme: run.theme, deviceScaleFactor: 2 },
    async open(page) {
      // the tab's visibility as the gallery says: hidden while an update comes in
      await page.addInitScript(() => {
        const w = window as unknown as { __galleryHidden: boolean }
        w.__galleryHidden = false
        Object.defineProperty(document, 'visibilityState', { get: () => (w.__galleryHidden ? 'hidden' : 'visible') })
        Object.defineProperty(document, 'hidden', { get: () => w.__galleryHidden })
      })
      cdp = await page.context().newCDPSession(page)
      cdp.on('Page.screencastFrame', f => {
        frames.push({ data: Buffer.from(f.data, 'base64'), ts: f.metadata.timestamp ?? Date.now() / 1000 })
        void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
      })
    },
    async before(page) {
      if (shots.length >= STEPS) throw new Enough()
      // the last edit's marks seen and gone: the tab shown, the whole page in view
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewportSize({ width: run.width, height: Math.min(5000, Math.max(900, height + 400)) })
      await setHidden(page, false)
      await page
        .waitForFunction(() => !document.querySelector('#wp-main .wp-new'), undefined, { timeout: 8000, polling: 100 })
        .catch(() => {})
      await setHidden(page, true)
      const { width, height: h } = page.viewportSize()!
      frames = []
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: width, maxHeight: h })
      await page.waitForTimeout(200)
      wrote = Date.now() / 1000
    },
    async after(page, edit, what, problems) {
      const left = wrote + AFTER_MS / 1000 - Date.now() / 1000
      if (left > 0) await page.waitForTimeout(left * 1000)
      await cdp.send('Page.stopScreencast')
      const n = shots.length + 1
      const name = `${prefix}-${String(n).padStart(2, '0')}`
      const { marked, clip } = await page.evaluate(() => {
        const main = document.getElementById('wp-main')!
        const describe = (el: Element) => {
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
          const cls = [...el.classList].filter(c => !c.startsWith('wp-new')).join('.')
          return `<${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}> "${text}"`
        }
        const els = [...main.querySelectorAll('.wp-new')]
        // the text column, and the wide blocks reaching out of it (a grid)
        const boxes = [main, ...main.children].map(e => e.getBoundingClientRect()).filter(r => r.width)
        const m = { left: Math.min(...boxes.map(r => r.left)), right: Math.max(...boxes.map(r => r.right)) }
        const full = document.documentElement.scrollHeight
        const rects = els.map(e => e.getBoundingClientRect()).filter(r => r.height)
        let top = 0
        let bottom = Math.min(full, 2400)
        if (rects.length) {
          top = Math.max(0, Math.min(...rects.map(r => r.top)) - 140)
          bottom = Math.min(full, Math.max(...rects.map(r => r.bottom)) + 140)
        }
        const x = Math.max(0, m.left - 40)
        const right = Math.min(innerWidth, m.right + 40)
        return {
          marked: els.map(describe),
          clip: {
            x: Math.round(x),
            y: Math.round(top),
            width: Math.round(right - x),
            height: Math.round(Math.max(200, bottom - top)),
          },
        }
      })
      const image = `${name}.png`
      await page.screenshot({ path: path.join(FILES, image), clip, fullPage: true })
      const video = encode(frames, page.viewportSize()!, clip, path.join(FILES, `${name}.mp4`)) ? `${name}.mp4` : null
      frames = []
      shots.push({ n, edit: edit + 1, what, marked, problems, image, video })
      console.log(`${prefix} step ${n}: ${what}${problems.length ? ` — ${problems.length} problem(s)` : ''}`)
    },
  }
}

async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate(h => {
    ;(window as unknown as { __galleryHidden: boolean }).__galleryHidden = h
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

/**
 * The frames as a small video at half speed, cut to `clip` (css px of the viewport): each frame
 * shown as long as it was on screen. The frames are written to a temporary folder, removed after.
 */
function encode(
  frames: { data: Buffer; ts: number }[],
  viewport: { width: number; height: number },
  clip: { x: number; y: number; width: number; height: number },
  file: string,
) {
  if (frames.length < 2) return false
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-gallery-'))
  try {
    const list: string[] = []
    frames.forEach((f, i) => {
      const name = `f${String(i).padStart(4, '0')}.jpg`
      fs.writeFileSync(path.join(dir, name), f.data)
      const next = frames[i + 1]?.ts ?? f.ts + 0.3
      list.push(`file '${name}'`, `duration ${Math.max(0.001, next - f.ts).toFixed(4)}`)
    })
    // the concat demuxer drops the last frame's duration without it repeated
    list.push(`file 'f${String(frames.length - 1).padStart(4, '0')}.jpg'`)
    fs.writeFileSync(path.join(dir, 'list.txt'), list.join('\n'))
    const h = Math.min(clip.height, viewport.height - clip.y)
    // at most 960 wide, even sizes for the encoder
    const filter = [
      `scale=${viewport.width}:${viewport.height}`,
      `crop=${clip.width}:${h}:${clip.x}:${clip.y}`,
      `scale='trunc(min(960,iw)/2)*2':-2`,
      `setpts=2*PTS`,
      `fps=30`,
      `format=yuv420p`,
    ].join(',')
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        'list.txt',
        '-vf',
        filter,
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '30',
        '-movflags',
        '+faststart',
        file,
      ],
      { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] },
    )
    return true
  } catch (e) {
    console.error(`no video for ${path.basename(file)}: ${(e as Error).message}`)
    return false
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function record(run: Run) {
  const shots: Shot[] = []
  const watch = watcher(run, shots)
  // more edits than steps: some find nothing to act on, and the run ends once it has its steps
  try {
    if (run.kind === 'page') await runPage(makePageEdits(rng(run.seed), STEPS * 3), undefined, run.width, watch)
    else await runBoard(makeBoardEdits(rng(run.seed), STEPS * 3), run.view, run.width, watch)
  } catch (e) {
    if (!(e instanceof Enough)) throw e
  }
  return shots
}

// ---- the page ------------------------------------------------------------------------------------

const title = (run: Run) =>
  run.kind === 'page'
    ? `Page, seed ${run.seed}, ${run.width}px, ${run.theme}`
    : `Overview, seed ${run.seed}, by ${run.view}, ${run.width}px, ${run.theme}`
const label = (run: Run) => `${run.kind === 'page' ? 'seed' : 'overview seed'} ${run.seed}`
const code = (s: string) => '`` ' + s.replace(/`/g, "'") + ' ``'

function card(run: Run, s: Shot) {
  const marked = s.marked.length ? s.marked.map(code).join(', ') : '*nothing*'
  const probe = s.problems.length ? s.problems.map(p => `- :badge[fails] ${p}`).join('\n') : 'probe: ok'
  return [
    `:::item[${label(run)} · step ${s.n}${s.problems.length ? ' :badge[fails]' : ''}]`,
    `::image[${label(run)} step ${s.n}, right after the update]{src="fuzz-markers/${s.image}"}`,
    s.video
      ? `\n::video[${label(run)} step ${s.n}, the transition at half speed]{src="fuzz-markers/${s.video}" loop autoplay}`
      : '',
    `\n**edit** ${s.what}`,
    `\n**marked** ${marked}`,
    `\n${probe}`,
    ':::',
  ].join('\n')
}

function section(run: Run, shots: Shot[]) {
  const cols = run.width <= 480 ? 3 : 2
  const grid = (list: Shot[]) =>
    `::::grid{cols=${cols} compose=lightbox}\n${list.map(s => card(run, s)).join('\n\n')}\n::::`
  const failing = shots.filter(s => s.problems.length).map(s => s.n)
  const replay =
    run.kind === 'page'
      ? `WORKPAD_FUZZ_SEED=${run.seed}${run.width !== widthOf(run.seed) ? ` (the fuzz test's width for it is ${widthOf(run.seed)}px)` : ''}`
      : `WORKPAD_FUZZ_SEED=${run.seed}${run.view !== viewOf(run.seed) ? ` (the fuzz test's columns for it are by ${viewOf(run.seed)})` : ''}`
  const parts = [
    `## ${title(run)}`,
    `${shots.length} steps; the probe ${failing.length ? `failed on step ${failing.join(', ')}` : 'passed every one'}. The same edits in the fuzz test: ${replay}.`,
    grid(shots.slice(0, OPEN)),
  ]
  if (shots.length > OPEN)
    parts.push(`:::::details[${label(run)} · steps ${OPEN + 1}–${shots.length}]\n${grid(shots.slice(OPEN))}\n:::::`)
  return parts.join('\n\n')
}

function pageOf(results: [Run, Shot[]][]) {
  // the runs as given (the flags were taken out of args): none, the default set
  const command = [
    'node test/browser/new-marker-gallery.ts',
    `--out ${OUT}`,
    STEPS !== 10 ? `--steps ${STEPS}` : '',
    ...args,
  ]
    .filter(Boolean)
    .join(' ')
  const rows = results.map(([run, shots]) => {
    const failing = shots.filter(s => s.problems.length).length
    return `| ${title(run)} | ${shots.length} | ${failing ? `${failing} failing` : 'all pass'} |`
  })
  return `# Fuzz gallery: the new-content marker

Fuzz runs of the marker for new content, one card per edit, to look at by eye: the probe's checks
passed while a bar sat detached in the gap beside a card. Each card has the edit, a picture right
after the update (the tab pretends to be hidden, so the marks stay), the transition as a video at
half speed (from just before the write to ${AFTER_MS / 1000}s after; motion glitches show only there), what
got marked and what the probe said. Click a picture to see it large.

**What to look for**

- a bar on the wrong element (the list, not the item; the grid, not the card)
- a bar on content that did not change
- a missing bar on content that did
- a bar detached from its element, curved, cut off, or sliding in
- a bar that overlaps other content, or a cover in the wrong colour

Name a step as its card does, e.g. "seed 7 step 4", in the form at the end.

| run | steps | probe |
| --- | --- | --- |
${rows.join('\n')}

:::details[How it was made, and how to make it again]
\`test/browser/new-marker-gallery.ts\` replays the fuzz test's edits for each seed and records
each step. Made at ${new Date().toISOString().slice(0, 16).replace('T', ' ')} from commit \`${gitHead()}\`. From a checkout:

\`\`\`sh
${command}
\`\`\`
:::

${results.map(([run, shots]) => section(run, shots)).join('\n\n')}

## What looks wrong

:::form[What looks wrong]{name=fuzz-review}
:textarea[Steps that look wrong, one per line, with what you see]{name=wrong placeholder="seed 7 step 4: the bar sits in the gap, not on the card"}

:checkbox[Everything here looks right]{name=all-right}

:button[Send]
:::
`
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return '?'
  }
}

// ---- main ----------------------------------------------------------------------------------------

fs.rmSync(FILES, { recursive: true, force: true })
fs.mkdirSync(FILES, { recursive: true })
const results: [Run, Shot[]][] = []
for (const run of RUNS) results.push([run, await record(run)])
fs.writeFileSync(path.join(OUT, 'fuzz-markers.md'), pageOf(results))
console.log(`wrote ${path.join(OUT, 'fuzz-markers.md')}`)
