// A window's buttons from elsewhere: a `<template data-wp-window-button for="…">` on the page is copied
// into the bar (`.wp-window-buttons`) of every window its `for` matches, its `commandfor` set to that
// window's id; a window it doesn't match gets none. The dock's ↘ is one, for `[data-wp-dockable]`: a
// chat's window has it, a `:::window` none, and a press on it docks the chat.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const PAGE = '# Buttons\n\n:::chat[Notes]{name=notes}\n:::\n\n:::window[A table]\n| a | b |\n| - | - |\n| 1 | 2 |\n:::\n'

test('a template marked data-wp-window-button is copied into the bars its `for` matches', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { b: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('b'))
  const chat = page.locator('.wp-chat-window[data-chat=notes]')
  const table = page.locator('.wp-window:has(> .wp-window-bar .wp-window-title:text-is("A table"))')
  await until('the chat drawn', () => chat.count())

  // the dock's templates, rendered once by the server, outside the content: ↘ for a window that can
  // be docked, ↖ and ✕ for the docked one
  const template = await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLTemplateElement>('template[data-wp-window-button]')]
    return { for: all.map(t => t.getAttribute('for')), inMain: all.some(t => !!t.closest('#wp-main')) }
  })
  assert.deepEqual(template, { for: ['[data-wp-dockable]', '[data-wp-dockable][data-wp-docked]'], inMain: false })

  // the chat says it can be docked and gets ↘ in its bar's buttons, naming it; the table's window doesn't
  assert.equal(await chat.getAttribute('data-wp-dockable'), '')
  const dockButton = chat.locator(':scope > .wp-window-bar > .wp-window-buttons > [data-wp-dock]')
  await until('↘ on the chat', () => dockButton.count())
  assert.equal(await dockButton.count(), 1)
  const id = await chat.getAttribute('id')
  assert.ok(id, 'the chat window has an id')
  assert.equal(await dockButton.getAttribute('commandfor'), id)
  assert.equal(await dockButton.getAttribute('command'), '--dock')
  assert.equal(await table.count(), 1)
  assert.equal(await table.locator('.wp-window-buttons').count(), 1, 'the table has a button area')
  assert.equal(await table.locator('.wp-window-buttons > *').count(), 0, 'but nothing in it')

  // any plugin's template: copied into what it matches, the window given an id to name it by
  await page.evaluate(() => {
    const t = document.createElement('template')
    t.setAttribute('data-wp-window-button', '')
    t.setAttribute('for', '.wp-window:not([data-wp-dockable])')
    t.innerHTML = '<button type="button" class="wp-window-button" data-test-pin command="--pin" commandfor>p</button>'
    document.body.append(t)
  })
  const pin = table.locator('.wp-window-buttons > [data-test-pin]')
  await until('the pin on the table', () => pin.count())
  const tableId = await table.getAttribute('id')
  assert.ok(tableId)
  assert.equal(await pin.getAttribute('commandfor'), tableId)
  assert.equal(await chat.locator('[data-test-pin]').count(), 0, 'not on the chat, which it does not match')
  // its template gone, its copies go too
  await page.evaluate(() => document.querySelector('template[for=".wp-window:not([data-wp-dockable])"]')!.remove())
  await until('the pin gone', async () => (await pin.count()) === 0 || null)
  assert.equal(await dockButton.count(), 1, '↘ stays')

  // a press on ↘ docks the chat, whose bar then has the dock's ↖ and ✕ (their own template, for a
  // docked window); ✕ puts it back, and they go
  await dockButton.click()
  await page.locator('[data-wp-docked]:popover-open').waitFor({ state: 'visible' })
  assert.equal(await page.locator('[data-wp-docked]:popover-open').getAttribute('data-chat'), 'notes')
  assert.equal(await dockButton.getAttribute('aria-pressed'), 'true')
  assert.equal(await chat.getAttribute('data-wp-docked'), '')
  assert.equal(await chat.locator('.wp-dock-close').getAttribute('commandfor'), await chat.getAttribute('id'))
  await chat.locator('.wp-dock-close').click()
  await until('back', async () => (await chat.getAttribute('data-wp-docked')) === null || null)
  await until('its ✕ gone', async () => (await chat.locator('.wp-dock-close, .wp-dock-goto').count()) === 0 || null)
  assert.equal(await dockButton.getAttribute('aria-pressed'), 'false')

  // a page update leaves one ↘, as it was
  proj.page('b', PAGE + '\nOne more line.\n')
  await until('the update', () => page.getByText('One more line.').count())
  assert.equal(await dockButton.count(), 1)
  assert.deepEqual(errors, [])
})
