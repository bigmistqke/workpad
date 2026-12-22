/**
 * Workpad's own migration steps: for the project's files, its log and its pads, and for the machine config.
 *
 * Each list is in order, its numbers rising from 1; a new step goes at the end with the next one.
 * A plugin's steps are its own (`Plugin.migrations`). The command line imports this on every
 * command to compare the project's record with `migrations`' newest number, so it stays a list of
 * data and imports only what a step is made with (src/steps.ts).
 */
import type { MachineStep, Step } from './steps.ts'

/** The project's: what `workpad migrate` runs for the owner `workpad`. */
export const migrations: Step[] = []

/** The machine config's (`~/.config/workpad/config.json`), with a record of their own beside it. */
export const machineMigrations: MachineStep[] = []
