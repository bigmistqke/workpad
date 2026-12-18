/**
 * Lists the built-in plugins every project has before its config's own.
 *
 * The built-in plugins: what every project has, before its config's `plugins` (which add to them,
 * and replace one of the same name: `code({ themes })` for the default `code`). The terminal and the
 * Claude Code plugin are not among them: they run code, or are about one agent, so a project adds
 * them itself. The table of contents is, but shows only on a page that asks for it, unless the
 * config replaces it with `toc({ always: true })`.
 */
import type { Plugin } from '../src/define.ts'
import alert from './alert/index.ts'
import chat from './chat/index.ts'
import code from './code/index.ts'
import columns from './columns/index.ts'
import comments from './comments/index.ts'
import details from './details/index.ts'
import dock from './dock/index.ts'
import forge from './forge/index.ts'
import form from './form/index.ts'
import action from './action/index.ts'
import grid from './grid/index.ts'
import iframe from './iframe/index.ts'
import mermaid from './mermaid/index.ts'
import quiet from './quiet/index.ts'
import windows from './window/index.ts'
import tabs from './tabs/index.ts'
import draft from './draft/index.ts'
import lightbox from './lightbox/index.ts'
import badge from './badge/index.ts'
import ansi from './ansi/index.ts'
import timeline from './timeline/index.ts'
import toc from './toc/index.ts'
import task from './task/index.ts'

export function builtins(): Plugin[] {
  return [
    // first: its stylesheet was the core's, before the others'
    dock(),
    alert(),
    chat(),
    code(),
    columns(),
    comments(),
    details(),
    forge(),
    form(),
    action(),
    grid(),
    iframe(),
    mermaid(),
    quiet(),
    windows(),
    tabs(),
    draft(),
    lightbox(),
    badge(),
    ansi(),
    timeline(),
    toc(),
    task(),
  ]
}
