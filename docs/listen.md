# Listening for answers

When nothing brings the answers to you (`workpad agent ping` says so, or no
pong came), listen for them.

With a confirmed channel and no role, you hear every page from the moment
you confirm: nothing to listen for. What was waiting before that (other
sessions' chats, old forms) isn't brought to you: the confirm lists it by
page, and `workpad listen --channel --page <page>` takes a page up, with
what waits there for you: the reader's answers, messages and comments, not
what other agents said there before (their new messages come as they
come). With a role, you hear what it hears (`workpad docs
agents`).
A page you write is a page you follow: `workpad new` makes it yours, and so
do `workpad show <file>` and `workpad check <file>`, also for a page you
wrote straight into the pages folder. They say `you follow <page>` on
standard error, and what brings its answers, those the reader gave before
you followed it first: your channel, or the `listen` below to run.

Pass your page's file path as `--page`, so you only hear about your own
page (`--page plan` also works, and includes the pages below `plan/`).
With several pages, give `--page` once for each, in one listen
(`workpad listen --wait --page a.md --page b.md`): it listens on all of
them and exits with what came on any. Never watch pages by polling `workpad
events` in a loop: that reads the log without listening and marks nothing
received, so the pages tell the user that nobody is listening, their answers
never show as received, and the reminders and `workpad status` keep
reporting them.

- `workpad listen --wait --page <file>` prints everything on the page
  you haven't handled yet, one line each, and exits; with nothing there, it
  blocks until the next one comes (`--type <name>` for one form only,
  `--timeout <s>` exits 2). What came before you started listening is there
  too, so you never miss one. Run it in the background and keep working;
  you are notified when it exits.
- **Run it again** for as long as the page has questions or chats waiting,
  and only then: when it exits it lists, on stderr, the answers still to
  handle (with `workpad handled`), the chats waiting for your reply, and the
  questions still unanswered, with the command to listen again. When
  nothing is left, stop: nothing keeps running. When you add a question
  later, listen again. Background commands have no time limit, unlike a
  monitor tool, which expires.
- `workpad listen` without `--wait` never exits: it prints each one as
  it comes. Never run it in the foreground, where it holds your turn for
  good; use it only with something that reports each printed line as it
  comes (a monitor), and restart that when it expires.
- Without `--page`, `listen` listens on every page; in a project of the
  user's shared server, on every project served with it (all their
  worktrees and job folders), each line saying where it is from: `project`
  (its folder) and `url`; act on it in that folder. Use it only when asked
  to look after the whole board, and with a confirmed channel, take
  `workpad listen --channel` instead.
- `workpad listen --unfollowed` is for a coordinator: see `workpad docs
  agents`.
- `workpad events --page <file> [--type <name>] [--last 1]` lists what was
  submitted so far, for when you need the history rather than the next
  answer. With `--follow` it then prints each new event as it comes, without
  taking anything. Use these only for something `listen` doesn't do, never
  to watch for answers.

## What the page shows while nobody listens

The page shows the user what waits for them: every question without an
answer says "● unanswered" in its bar, and a message
from you they haven't read is marked as waiting for them (a reply in a
comment thread, a chat message). Pills in the bar at the bottom right of the
page (an icon and how many: open questions, unread messages) go from one to
the next (shift-click: the one before), its ☰ lists the page's questions and
chats with what waits in each,
and the tab title and the header count them. Whether you listen doesn't
change that, so answers given while nobody listens wait in the log, and the
user is told nobody listens.

An answer goes through three states:

- **not received**: nobody has it yet; the form waits, marked "● waiting for
  an agent" in grey in its bar.
- **received**: it was brought to someone, or a listen handed it to
  someone. The form folds: the question, the answer, marked
  "received", and a bar for each of its chats, which opens that chat under
  it. Your messages there count on the chat's bar and in the page's bar for
  the user; they open nothing.
- **handled**: someone replied in its chat or ran `workpad handled <id>`.
  The form keeps its ✓, and says no more.

A form settled in its chat (`workpad append --settles`, `workpad settle`)
folds the same way, saying "in the chat", with the message
that settled it as its answer.

Listening on a handled form by name (`--type`) asks the user again: it is
open again.
