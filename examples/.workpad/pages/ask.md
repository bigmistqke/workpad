---
labels: [ask]
---

# Structured logs for the API

The API logs with `console.log` today: free text, no request id, nothing a machine can search. I'm switching it to structured logs. Four things are yours to decide before I start; the rest I can choose myself.

*Why a wide form: one decision, its problem drawn above the options and each option shown in a tab, all inside the form.*

:::::form[Which logger do we use?]{name=logger wide}
Now one request leaves three lines nobody can join:

```text
GET /upload 200
saved 3 files
done in 412ms
```

::::tabs{same-height}
:::item[pino]
```json
{"level":30,"time":1734450000000,"req":"r-81f2","msg":"saved 3 files","ms":412}
```
:::

:::item[console + jq]
```json
{"req":"r-81f2","msg":"saved 3 files","ms":412}
```
:::

:::item[OpenTelemetry]
```json
{"severity":"INFO","traceId":"4bf9…","spanId":"00f0…","body":"saved 3 files"}
```
:::
::::

The numbers I measured are in its chat:

::chat[Throughput numbers]{name=speed}

- :radio[pino]{name=logger recommended}
  Fast, JSON lines out of the box, child loggers carry the request id.
- :radio[console + jq]{name=logger}
  No dependency; we write the JSON ourselves and keep it consistent by hand.
- :radio[OpenTelemetry]{name=logger}
  Traces and logs joined, but a collector to run before anything shows.
- :radio[Other]{name=logger other placeholder="which one?"}
:::::

*Why checkboxes: several services can go first, and the reader picks any set.*

:::form[Which services get it first?]{name=services}
- :checkbox[upload]{name=services recommended}
  Most of the support tickets start here.
- :checkbox[auth]{name=services}
- :checkbox[billing]{name=services}
  Logs card numbers' last four today: needs a redaction pass first.
:::

*Why inputs in one form: the rollout's details belong together, and each input sends its own value.*

:::form[How do we roll it out?]{name=rollout}
:select[Environment first]{name=env options="staging, production"}

:date[Start on]{name=start}

:number[Sample one request in]{name=sample min=1 max=1000 value=10}

:range[Days on staging before production]{name=soak min=0 max=14 value=3}

:text[Log field for the request id]{name=field value=req}

:textarea[Anything the on-call team should know]{name=notes}

:hidden{name=plan value=v2}
:::

*Why buttons: a yes or a no needs no options to read, the button pressed is the answer.*

:::form[Remove the old console.log calls in the same pull request?]{name=cleanup chat=false}
:button[Same pull request] :button[A follow-up]
:::

## Later

*Why a parked form: an idea for later, waiting for no one until its button is pressed.*

:::form[Ship the logs to a hosted service]{name=start-hosted-logs chat=false parked}
Once the JSON lines are in, a hosted service could search them. Not now.

:button[Start it]
:::

*Why a details: how answers are handled is depth the first read doesn't need.*

:::details[What I do with your answers]
Each answer reaches me as it is sent. A question we settle while talking in its chat I close myself (`workpad append --settles`); one that has to wait on something else I hold (`workpad hold`), so it no longer counts as waiting for you.
:::
