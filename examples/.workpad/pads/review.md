---
labels: [review]
---

# Review: rate-limit the upload endpoint

One client sent 9,000 uploads in a minute last night and filled the disk (#12). This caps each API key at 60 uploads a minute and answers 429 past that. It builds on the key lookup from !34; the limiter is express-rate-limit (github:express-rate-limit/express-rate-limit#384 is on keys).

*Why forge links as plain text: `#12`, `!34` and `github:owner/repo#384` link themselves to the issue or pull request.*

## The change

*Why a chat per file around its diff: the reader comments on any line (the + beside it), and talks about the file as a whole in the chat under it.*

:::chat{name="src/upload.ts"}
````diff
diff --git a/src/upload.ts b/src/upload.ts
--- a/src/upload.ts
+++ b/src/upload.ts
@@ -1,9 +1,17 @@
 import { Router } from 'express'
+import { rateLimit } from 'express-rate-limit'
 import { store } from './store.ts'
 
 export const upload = Router()
 
-upload.post('/upload', async (req, res) => {
+// 60 a minute per API key; the key, not the address, since clients share NATs
+const limit = rateLimit({
+  windowMs: 60_000,
+  limit: 60,
+  keyGenerator: req => req.get('x-api-key') ?? req.ip,
+})
+
+upload.post('/upload', limit, async (req, res) => {
   const saved = await store(req.files)
   res.json({ saved: saved.length })
 })
````
:::

:::chat{name="test/upload.test.ts"}
````diff
diff --git a/test/upload.test.ts b/test/upload.test.ts
--- a/test/upload.test.ts
+++ b/test/upload.test.ts
@@ -20,3 +20,12 @@ test('saves the files', async () => {
   assert.equal(res.status, 200)
 })
+
+test('the 61st upload in a minute is refused', async () => {
+  for (let i = 0; i < 60; i++) await post('/upload', { key: 'k1' })
+  const res = await post('/upload', { key: 'k1' })
+  assert.equal(res.status, 429)
+  // another key is not held up by the first
+  assert.equal((await post('/upload', { key: 'k2' })).status, 200)
+})
````
:::

## The tests

*Why an `ansi` fence in a window: the test run as the terminal showed it, colours and all, and ⤢ for the whole screen.*

```ansi {compose=window title="npm test"}
\e[1m▶ upload\e[0m
  \e[32m✔\e[0m saves the files \e[2m(18ms)\e[0m
  \e[32m✔\e[0m the 61st upload in a minute is refused \e[2m(240ms)\e[0m
  \e[32m✔\e[0m answers 413 past 50 MB \e[2m(9ms)\e[0m
\e[1m▶ store\e[0m
  \e[32m✔\e[0m writes under the key's folder \e[2m(4ms)\e[0m

\e[32mℹ tests 4\e[0m  \e[32mℹ pass 4\e[0m  \e[2mℹ fail 0\e[0m
```

*Why a code fence with `{wrap}`: a command to copy, too long for one line, wrapped instead of scrolling.*

```sh {wrap}
for i in $(seq 1 61); do curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'x-api-key: k1' -F file=@photo.jpg http://localhost:3000/upload; done | sort | uniq -c
```

## Verdict

*Why a form with two buttons at the end: the review's answer is one of two, after everything above.*

:::form[Merge the rate limit?]{name=review}
:button[Approve] :button[Request changes]
:::
