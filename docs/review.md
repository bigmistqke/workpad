# Putting changes up for review

To have the user review code you changed, write the diff into a page, one
file at a time: each file's diff in a `diff` fence, inside a chat named
after the file. The fence shows the file's name, where each part starts
and line numbers, and leaves out the headers only tools read. Its lines are
coloured, the user can comment on any of them (each comment's `at` says
which file and line: `src/a.ts:12`, or `src/a.ts (old):9` for a removed
line), and the chat under it is for the file as a whole. End with a form
for the verdict.

```sh
git add -N .   # new files show in the diff too
{ printf '# Review: <what changed>\n\n<why, in a few lines>\n\n'
  git diff HEAD --name-only | while read -r f; do
    printf ':::chat{name="%s"}\n````diff\n' "$f"
    git diff HEAD -- "$f"
    printf '````\n:::\n\n'
  done
  printf ':::form{name=review}\n:button[Approve] :button[Request changes]\n:::\n'
} > <the file workpad new printed>
```

Get the file from `workpad new review` first, as for any page. Then
`workpad listen --wait --page <file>` (or your channel): it hands you the
line comments (`comments:new`), the messages about a file (`chat:message`,
with the file as `chat`) and the verdict. For a comment or message, change
the code or reply in its thread; after changing code, write the page again
the same way, so each diff shows what the file is now (comments whose lines
are gone stay open, marked as no longer on the page, beside where they
were, or listed after the page when nothing of there is left; a file's chat
stays with its name). Add a line of explanation above a file's fence where
it helps. Use four backticks for the fence, since a diff can hold three.
