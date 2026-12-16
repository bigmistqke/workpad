// The servers a test starts end with it. Each is a process in the background, apart from what
// started it (`workpad show` and a chat message's check start one as they would a user's; a test of
// the server runs `workpad serve`), so a run killed before its cleanup ran left them serving for
// hours. Loaded, this makes every server started from this process, or from a command it runs,
// leave when this process ends ($WORKPAD_STOP_WITH, see leaveWhenGone in src/serve.ts).

process.env.WORKPAD_STOP_WITH = String(process.pid)
