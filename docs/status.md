# Status: your inbox

`workpad status` lists, per page, who is subscribed to it, the questions
waiting for the user (no answer yet, or a listen asks for a new one), the
answers nobody received, the answers received and not handled (with
`workpad handled`), the chats waiting for a reply, and who is listening,
with the `listen` command that takes them, and the task lists running. It
covers every page: it is your inbox. Run it when you resume work, or when
you're unsure what is still open.

When `listen` hands you answers, it also says (on stderr) what is left on
the page: answers to handle, chats waiting for your reply, questions still
unanswered, with the command to listen again: run it once you've acted on
the answers.

The user can also select text on a page and comment on it, or comment on
lines of a code block: those come to you as `comments:new` events, as
answers do. `workpad docs comments` says how to reply (by editing the
page, or in the thread with `workpad append`). A reply, like a chat
message, is checked as a page is, and refused with its problems.
