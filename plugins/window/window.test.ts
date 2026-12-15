import { test } from 'node:test'
import assert from 'node:assert/strict'
import windows, { openOf } from './index.ts'

test('window: what it opens on its own is the file of one image or video, its only content', () => {
  const img = { type: 'image', url: 'shot.png' }
  assert.equal(openOf([{ type: 'paragraph', children: [img] }]), 'shot.png')
  assert.equal(openOf([{ type: 'html', value: '<video src="demo.mp4" controls></video>' }]), 'demo.mp4')
  assert.equal(
    openOf([{ type: 'paragraph', children: [img, { type: 'text', value: ' and words' }] }]),
    null,
    'an image with words: nothing on its own',
  )
  assert.equal(
    openOf([
      { type: 'paragraph', children: [img] },
      { type: 'paragraph', children: [img] },
    ]),
    null,
    'two images',
  )
  assert.equal(openOf([{ type: 'code', value: 'graph LR' }]), null, 'a diagram')
})

test('window: a height is a box that shares it; composed around a block, the window takes the height', async () => {
  const { windowFrame } = await import('../../src/pages/window.ts')
  assert.match(String(windowFrame({ body: 'x', height: '300px' })), /<div class="wp-window-body"\s+data-wp-shares style="height: 300px">/)
  assert.doesNotMatch(String(windowFrame({ body: 'x' })), /data-wp-shares|style=/)
  const compose = windows().compose!
  const out = String(await compose({ children: '<img src="a.png">', label: 'A', open: null, attrs: { height: '340' } } as any))
  assert.match(out, /data-wp-shares style="height: 340px"/)
})
