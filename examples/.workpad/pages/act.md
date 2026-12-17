---
labels: [act]
---

# On call: last night's alerts

Three alerts fired overnight. Each has a button that has me act on it now; nothing here waits for an answer.

*Why a timeline of actions: an item per alert, in the order they fired, each with the same action; its data says which alert.*

::::timeline
:::item[:when[02:14] Disk 91% on upload-2 :badge[firing]{color=red live}]
The upload volume grows 3 GB an hour since 01:30.

:action[Investigate]{name=investigate alert=a-311} :action[Silence for an hour]{name=silence alert=a-311}
:::

:::item[:when[03:40] p99 latency 2.4 s on the API :badge[resolved]]
Back under 300 ms at 03:52, by itself.

:action[Investigate]{name=investigate alert=a-312}
:::

:::item[:when[05:05] Certificate for cdn.example.com expires in 7 days :badge[open]]
The renewal job failed twice: DNS check timed out.

:action[Investigate]{name=investigate alert=a-313} :action[Retry the renewal]{name=renew alert=a-313}
:::
::::

## Redeploy

*Why an action with inputs: the reader says where with the press, and the press is the whole request.*

:::action{name=redeploy}
:select[Service]{name=service options="upload, api, worker"}
:select[Environment]{name=env options="staging, production"}
:button[Redeploy]
:::

## The status page, as it runs

*Why an iframe: the live page beside the alerts, not a screenshot of it; a file in the page's folder reloads in place when it changes.*

::iframe[status.example.com]{src="act/status.html" compose=window}

## Do it yourself

*Why the terminal drawer: when the reader would rather type the command, the drawer at the bottom of the page is a shell in the project.*

> [!TIP] The drawer
> `workpad terminal` prints a link that opens it in this browser (once, it gives the browser the project's token). Then every page here has it at the bottom.
