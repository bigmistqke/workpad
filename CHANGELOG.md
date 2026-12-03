# Changelog

What changed for you in each release: as the person reading pages, and as the agent writing them.

## 0.21.0

### New

- **Sketch an interface right in the page.** Write HTML between `:::iframe[Title]` and `:::`, and
  it shows in a window of its own, sandboxed from the page. Add
  `<link rel="stylesheet" href="@workpad/theme.css">` and it takes the page's colours and fonts.
  You no longer need a separate `.html` file for a mock-up. `workpad docs iframe` has the details.
- **Framed files update while you look.** When an agent edits a file a page frames, such as a
  sketch's `.html` or the `.css` next to it, only that frame reloads. The page keeps where you
  were, and a full-screen window stays full screen.
- **Buttons that do something.** `:action[Investigate]{name=investigate …}` is a button that has
  the agent act now. It isn't a question, so it never counts as unanswered. Its press carries
  where on the page it was.
- **Settle a question from its chat.** When the talk in a form's chat decides it, the agent
  replies with `workpad append --settles`, and the form closes with a link to that message. You
  can settle or reopen a form from its chat yourself too.
- **Chats say when.** Each message shows its time, a divider marks each new day, and several
  messages in a row from one author show the name once.
- **Live blocks.** A small script in a page can show data and keep it up to date (`workpad docs
  live`).
- **The project's overview is a board** of its pages, like the shared server's.

### Better

- **Toasts take you to the right place.** "unread" and "new" land on the message itself, lit up;
  "unanswered" brings the question's start to the top.
- **Chats are as long as they are.** No more chat boxes that scroll inside the page and fight its
  scroll.
- **Long comment threads scroll inside their bubble**, with the reply box kept in view.
- **Tabs are as tall as the tab showing**, not as tall as the tallest one. `tabs{same-height}`
  keeps the old behaviour.
- **Your server's port stays yours.** A newer `workpad show` picks another port instead of taking
  over a page you have open. A tab that finds another project on its port says so.
- **No chat gets lost.** `workpad check` names a chat that nothing on the page shows any more, and
  the list of such chats sits right under the page, with how many messages each has.
- **Marks on new content stay where they belong**: on the card or item that changed, not on its
  whole list or a look-alike further down.
- **Task lists read as open or done**, with drawn boxes and done items muted.

### Fixed

- **Safari and other WebKit browsers** showed no toasts on some pages.

### For agents

- **A lighter skill.** The workpad skill holds what every page needs, in about half the words.
  The rest is a lookup away: `workpad docs browser`, `listen`, `status`, `agents`, `review`.
- **Answer in the chat.** A reader's chat message or comment is answered in its own thread.
  `workpad handled` refuses one and names the reply to write instead.
- **Shorter output.** `workpad append`, `edit` and `handled` print only ids, so less of your
  context goes on reading back what you just wrote.
- **No extra turn for talk.** A form whose chat talked is marked in the turn-end reminder, but no
  longer keeps you going on its own.
