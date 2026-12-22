/**
 * Workpad's own migration steps: for the project's files, its log and its pads, and for the machine config.
 *
 * Each list is in order, its numbers rising from 1; a new step goes at the end with the next one.
 * A plugin's steps are its own (`Plugin.migrations`). The command line imports this on every
 * command to compare the project's record with `migrations`' newest number, so it stays a list of
 * data and imports only what a step is made with (src/steps.ts).
 */
import { step, type MachineStep, type Step } from './steps.ts'

/**
 * What a migrated project keeps where its pads were: a file, not a folder, so a workpad from before
 * the record (`versions.json`) can't make `pages/` again and start a second project beside this one.
 */
export const PAGES_TOMBSTONE = 'This project moved to .workpad/pads/. Update workpad: npm i -g @bigmistqke/workpad\n'

/** The project's: what `workpad migrate` runs for the owner `workpad`. */
export const migrations: Step[] = [
  step(1, 'pages → pads', {
    files: {
      'pages/': { moveTo: 'pads/' },
      pages: { write: PAGES_TOMBSTONE },
      '.gitignore': (text: string) => text.replace(/^pages\/$/m, 'pads/'),
    },
  }),
  step(2, 'the log says pad', {
    files: {
      // a pad archived because its file went keeps its id beside its events (src/gone.ts)
      'archive/.gone/**/*.json': (record: Record<string, unknown>) => withKey(record, 'page', 'pad'),
    },
    events: {
      '*': e => withKey(e, 'page', 'pad'),
      'workpad:unsubscribe': e => ({ ...e, data: withKey(e.data, 'page', 'pad') }),
    },
  }),
]

/** `value` with its key `from` named `to`, in its place among the others; as it is without one. */
function withKey<T extends object>(value: T, from: string, to: string): T {
  if (!(from in value)) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k === from ? to : k, v])) as T
}

/** The machine config's (`~/.config/workpad/config.json`), with a record of their own beside it. */
export const machineMigrations: MachineStep[] = []
