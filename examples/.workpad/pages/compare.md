---
labels: [compare]
---

# The settings header, three ways

The settings header holds four buttons. On a phone **Save** falls off the edge, and support hears about it weekly. I sketched three layouts; pick one and I build it.

## Today

*Why a gallery (a grid with `compose=lightbox`): two screenshots side by side, each opens large on a click, ← → between them.*

::::grid{cols=2 compose=lightbox}
:::item[Wide]
::image[Today on a laptop]{src="compare/today-wide.png"}
:::

:::item[Phone]
::image[Today on a phone: Save is gone]{src="compare/today-phone.png"}
:::
::::

## The options

*Why sketches in tabs inside the form: the options are layouts, so each is drawn in HTML, and `same-height` keeps the frame still while flipping between them.*

::::::form[Which header do we build?]{name=header wide}
:::::tabs{same-height}
::::item[A. Save on the right, the rest in a menu]
:::iframe{compose=""}
<link rel="stylesheet" href="@workpad/base.css">
<style>
  body { margin: 0; padding: 16px }
  header { display: flex; gap: 8px; align-items: center; padding: 12px 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface) }
  h1 { font-size: 1.1rem; margin: 0; flex: 1 }
  .primary { background: var(--accent); color: var(--accent-text); border-color: var(--accent) }
  [popover] { margin: 0; inset: 64px 16px auto auto; padding: 4px; border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-pop) }
  [popover] button { display: block; width: 100%; text-align: left; border: 0 }
</style>
<header>
  <h1>Settings</h1>
  <button popovertarget="more">⋯</button>
  <button class="primary">Save</button>
</header>
<div id="more" popover><button>Discard</button><button>Reset to defaults</button><button>Export</button></div>
<p style="color: var(--muted)">Press ⋯ to open the menu.</p>
:::
::::

::::item[B. A bar at the bottom while something changed]
:::iframe{compose=""}
<link rel="stylesheet" href="@workpad/base.css">
<style>
  body { margin: 0; padding: 16px }
  header { padding: 12px 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface) }
  h1 { font-size: 1.1rem; margin: 0 }
  .bar { display: flex; gap: 8px; align-items: center; margin-top: 48px; padding: 10px 16px; border-radius: var(--radius); background: var(--text); color: var(--bg) }
  .bar span { flex: 1 }
  .primary { background: var(--accent); color: var(--accent-text); border-color: var(--accent) }
</style>
<header><h1>Settings</h1></header>
<div class="bar"><span>2 unsaved changes</span><button>Discard</button><button class="primary">Save</button></div>
:::
::::

::::item[C. Two rows on a phone]
:::iframe{compose=""}
<link rel="stylesheet" href="@workpad/base.css">
<style>
  body { margin: 0; padding: 16px }
  header { display: grid; gap: 8px; padding: 12px 16px; max-width: 320px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface) }
  h1 { font-size: 1.1rem; margin: 0 }
  .row { display: flex; gap: 8px; flex-wrap: wrap }
  .primary { background: var(--accent); color: var(--accent-text); border-color: var(--accent) }
</style>
<header>
  <h1>Settings</h1>
  <div class="row"><button class="primary">Save</button><button>Discard</button><button>Reset</button><button>Export</button></div>
</header>
:::
::::
:::::

- :radio[A. Save on the right, the rest in a menu]{name=layout recommended}
  One button always in view; the others are rare.
- :radio[B. A bar at the bottom while something changed]{name=layout}
  Save shows only when there is something to save.
- :radio[C. Two rows on a phone]{name=layout}
  Nothing hidden, but the header doubles in height.
::::::

*Why a grid of cards with badges: what each option costs, read across at a glance.*

::::grid{cols=3}
:::item[A :badge[small]{color=green}]
A popover and one breakpoint. Half a day.
:::

:::item[B :badge[medium]{color=orange}]
Tracking unsaved changes is new. Two days.
:::

:::item[C :badge[small]{color=green}]
CSS only. Two hours.
:::
::::

*Why a table in a window: the full comparison is wide, and ⤢ gives it the whole screen.*

:::window[Each option against what we care about]
| | A | B | C |
| --- | --- | --- | --- |
| Save always in view | :badge[yes] | :badge[no] | :badge[yes] |
| Works with a keyboard | :badge[yes] | :badge[yes] | :badge[yes] |
| Header height on a phone | 56 px | 56 px | 104 px |
| New code to keep | a popover | change tracking | none |
:::
