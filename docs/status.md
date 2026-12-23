# Status: your inbox

`workpad status` lists, per pad, who is subscribed to it, the questions
waiting for the user (no answer yet, or a listen asks for a new one), the
answers nobody received, the answers received and not handled (with
`workpad handled`), the chats waiting for a reply, and who is listening,
with the `listen` command that takes them, and the task lists running. It
covers every pad: it is your inbox. Run it when you resume work, or when
you're unsure what is still open.

When `listen` hands you answers, it also says (on stderr) what is left on
the pad: answers to handle, chats waiting for your reply, questions still
open, with the command to listen again: run it once you've acted on
the answers.

The user can also select text on a pad and comment on it, or comment on
lines of a code block: those come to you as `comments:new` events, as
answers do. `workpad docs comments` says how to reply (by editing the
pad, or in the thread with `workpad append`). A reply, like a chat
message, is checked as a pad is, and refused with its problems.
