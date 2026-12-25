# Viz agent worker protocol v1.1

Everything new in 1.1 is optional for a 1.0 worker. On an older qym, skip
unsupported additions and log an unknown page route (404 or 405) only once.

The worker calls qym. All example paths start at
`/v1/projects/{project_id}/viz-agent/workers/{key}`. Use the project ID.
For a separate ingestion service add its prefix, normally `/ingestion`.
The worker key is a stable name of 1 to 100 letters, digits or characters
from `_.:-`. Use a fresh instance ID from the same alphabet, at most 64
characters, on each process start.

Send these headers on every request, substituting values at runtime.

```http
Authorization: Bearer {project_api_key}
X-Qym-Worker-Instance: {instance_id}
Content-Type: application/json
```

Use UTC timestamps. qym uses its own receipt times. Keep credentials out
of names, reports, pictures, settings and errors. Never log request headers
or bodies, control documents, claims or token replies.

## 1. Register

`PUT /v1/projects/{project_id}/viz-agent/workers/{key}`

```json
{
  "name":"Chart worker",
  "info":{"worker_version":"1.0","engine_version":"1.0","chart_package_version":"0.5.3",
          "theme_package_version":"1.2.0",
          "host":"worker-1","recorded_questions":12},
  "defaults":{"instructions":"Check the chart.","contract":{},
              "chart_types":[{"key":"bar","label":"Bars","old":["bar"],"new":["bar"]}]}
}
```

The first registration returns 201. Later ones return 200.
A project has one worker. Once a manager selects a key, only that API key
can register or send heartbeats. A new process using the same worker name
replaces the old instance. The old process must exit on `instance_mismatch`.
A different worker name is accepted only after more than `stale_after_s`
seconds of silence with no active run. Otherwise expect `worker_limit_reached`.

```json
{
  "id":"w1","key":"charts","instance_id":"process-2",
  "secrets_disclosed":true,"resumable_run_id":"r1",
  "limits":{"heartbeat_interval_s":10,"control_interval_idle_s":10,
            "control_interval_run_s":2,"progress_interval_s":5,"stale_after_s":120,
            "progress_max_bytes":65536,"chart_max_bytes":524288,
            "picture_max_bytes":2097152,"page_max_bytes":524288,
            "page_template_max_bytes":8388608,"questions_per_run_max":2000}
}
```

The resumable ID is null without a claimed active run. Only the key
chosen by a manager can receive credentials or use run routes.

## 2. Heartbeat

`POST /heartbeat` every 10 seconds, including while waiting. Success is 204.

```json
{
  "state":"working","run_id":"r1","settings_version":2,
  "models":[{"name":"model-1","ok":true,"sees_pictures":true,"detail":null,
             "checked_at":"2026-12-01T11:30:00Z"}]
}
```

State is `idle`, `working` or `waiting`. Use null for an absent run or
settings version. Report up to five model checks. Only a `working` or
`waiting` heartbeat for the claimed run from its claiming instance counts
as contact for that run.

## 3. Control

`GET /control` every 10 seconds when idle, every 2 seconds with a run.
Send the last ETag in `If-None-Match`. A 304 keeps the previous document.
Example 200 reply with values shortened for space:

```json
{
  "settings":{"version":2,"values":{"judge":{"models":["model-1"]}}},
  "gateway":{"base_url":"https://example.test","api_key":"{gateway_key}"},
  "run":{"id":"r1","number":7,"status":"waiting_for_token","stop_requested":false,"token_version":4}
}
```

Settings stay pinned during a run. Otherwise control shows the newest saved
version or null. Only the chosen worker key can receive a gateway. The
connection must allow experiments and pass the same HTTPS rule. Its address
and key stay fixed during a judged run. Run is null when idle.
Claim a queued run or reclaim the active run after a restart. When
`stop_requested` is true, stop asking and report `stopped`. A replacement
claims a stopping run only to acknowledge the stop. This claim returns null
tokens and an empty saved list. Once a stop is requested, token reads and
rotations, question reads and uploads return 409 `stop_requested`.
A person can stop a queued run or one silent for 120 seconds
immediately. Other stops set `stopping`. Silence alone never ends a run.

## 4. Claim or resume

`POST /runs/r1/claim` with no body. Example 200 reply with settings shortened:

```json
{
  "run":{"id":"r1","number":7,"asks":3,"judge_enabled":true,"readings":3,
         "settings":{"judge":{"models":["model-1"]}},
         "environment":{"kind":"chat","id":"t1","name":"Test","base_url":"https://example.test",
                        "chat_path":"/chat","auth_path":"/refresh","auth_server":null,
                        "refresh_cookie_name":"session_rt","is_production":false}},
  "tokens":{"refresh_token":{"value":"{refresh_value}","version":4},"access_token":null},
  "saved":[{"question_key":"0123456789abcdef","ask":1,"tool_key":"bars"}]
}
```

A claim starts a queued run. Repeating it keeps the original start time
and progress. A replacement starts its own progress sequence. Skip only the
question, ask and tool combinations in `saved`. A delivered chart with no
failure stays out of `saved` until its picture arrives. If interrupted,
make that chart again and upload both the chart and its picture. Count it
in `charts_done` only after the picture upload succeeds. Recorded answers
use `kind: recorded`, a null target ID and no tokens.

Use the run's asks and readings (1, 3 or 5) over the defaults in settings.
Settings contain judge, instructions, scoring, drawing, chart_types, answers,
asking and links. Null text or contract selects the worker's built-in values.
`drawing.width` defaults to 736 CSS px, the width of the Insightor chat column.
When resuming a run, keep its pinned width.
`drawing.theme` sets the new tool's chart colours (`account` | `default` | `gold` | `executive`).
Missing means `account`, the colours saved in the signed-in Insightor account.
For recorded answers, `account` uses the Insightor default.
`links.langfuse_url` is the Langfuse base address (HTTP or HTTPS, up to 500
characters, trailing slashes removed). Empty or null hides the trace link.
When set, build `trace_url` as `{langfuse_url}/trace/{trace_id}`.

The model list starts empty. Judging requires a connection and one to five
model names. Try them in order. Divide point settings and weights by 100.
For chat, renew at `auth_server` (or `base_url` if null) plus `auth_path`.
Send the refresh token in the cookie named by `refresh_cookie_name`.
Use `base_url` plus `chat_path` for questions.

## 5. Questions

`GET /runs/r1/questions?after=0&limit=100`. Send `next_after` as the next
cursor. Stop at null. Limit is 1 to 1,000. Example 200 reply:

```json
{
  "items":[{"question_key":"0123456789abcdef","seq":1,"item_id":"q1",
            "question":"Sales by year?","expected_output":null,"metadata":{"chart_asked":"bar"}}],
  "next_after":null
}
```

The published version is pinned. Only enabled items with a nonblank string
input or a nonblank string in its `question` field count toward the 2,000
limit. Private and restricted datasets cannot be read by the worker, even
after a run starts. Use the supplied keys unchanged. They are the first 16 hex digits of SHA-256
of UTF-8 question text after NFKC and whitespace normalization.
Duplicates get `-2`, `-3` and so on. Metadata is optional.

## 6. Sign-in

`GET /runs/r1/tokens`. Example 200 reply:

```json
{"refresh_token":{"value":"{refresh_value}","version":5},"access_token":null}
```

A missing token is null. If sign-in fails, report `waiting_for_token`
and the token name. Watch control for a change to `token_version`
(the requested token, otherwise the refresh token). A token saved in
Performance changes this version. Fetch tokens again and report
`running` when ready. Keep checking for a stop.

`PUT /runs/r1/tokens/refresh_token` saves a rotated token. The path also
accepts `access_token`. Send the version of the token being replaced.

```json
{"value":"{rotated_value}","previous_version":5}
```

Success is 200 with `{"name":"refresh_token","version":6}`.
Repeating the rotation returns the same version. On `token_version_conflict`
fetch the newer tokens. Both areas use the same encrypted sign-in.
A load test and a Viz agent run cannot use one target at the same time.
While a run uses the target, a person can update tokens but cannot delete
them, change the sign-in route or archive the target.

## 7. Progress

`POST /runs/r1/progress` every 5 seconds and at each change.

```json
{
  "seq":12,"status":"running","step":"Reading charts","questions_done":1,
  "charts_done":3,"charts_total":6,"seconds_left":40,
  "seconds_per_ask":8,"seconds_per_chart":24,
  "tools":[{"key":"bars","name":"Bars","version":"0.2.0","versions":["0.2.0"]}],
  "judge_model":"model-1","error":null,"reason":null,"token_needed":null,"warnings":[]
}
```

Success is 200 with `{"status":"running","stop_requested":false}`.
Increase `seq` within an instance. Repeated or lower numbers are ignored.
Omitted counts retain their previous values. Use at most two tools.
Count a question as done only after every ask for every known tool arrives.
If this report or a saved chart adds a tool since the last `questions_done`
count, that count may go down once. Report the new count directly.
Neither `charts_done` nor `charts_total` may go down, even after a restart.
Move between `running` and `waiting_for_token`, then report `finished`,
`failed` or `stopped`. While waiting, set `token_needed` to `refresh_token`
(the default) or `access_token` so the page asks for the right token.
Report `stopping` only after a stop request. A finish without chart
records becomes a failure. Saved charts remain readable.

Use `warnings` for run-wide messages, including differences between the site's
chart code version and the version the worker used to draw the pictures.

Report `seconds_per_ask` as mean time per ask and `seconds_per_chart` as
mean judging time for **one chart**, summing its readings. Exclude queue
time and do not divide by concurrency. For example, three readings of
8 seconds give 24 seconds per chart. qym divides by the run's readings
to estimate seconds per reading. It averages measurements from the last
ten finished runs, with defaults of 30 seconds per ask and 15 per reading.

## 8. Chart

`PUT /runs/r1/charts/0123456789abcdef/1/bars`. The last three parts are
question key, ask number (starting at 1) and tool key
(`^[a-z0-9_-]{1,40}$`). A repeat replaces the chart under the same ID.

```json
{
  "tool_version":"0.2.0","delivered":true,"no_chart_expected":false,"failure":null,
  "chart_type":"bar","chart_type_raw":"bar","title":"Sales","state":"good",
  "score":1,"passed":true,"score_without_numbers":1,"passed_without_numbers":true,
  "numbers_unknown":false,
  "groups":{"numbers":{"score":1,"status":"pass","reasons":["Values match."]}},
  "judge":{"model":"model-1","overall":"good","unsure":false,"shows":"Sales",
           "asked":"Sales by year","items":{"answers":{"score":1,"reason":"All years shown."}},
           "readings":[{"n":1,"overall":"good","answers":1,"type":1,"clear":1,"title":1}],
           "faults":[],"error":null},
  "marks":[],"says":"No problem found.","rows_hash":null,"asked_seconds":8
}
```

The chart report also accepts these optional fields. Each defaults to null.

| Field | Meaning |
| --- | --- |
| `chat_url` | This ask's Insightor conversation, HTTP or HTTPS, at most 2,000 characters. |
| `trace_url` | This answer's Langfuse trace, HTTP or HTTPS, at most 2,000 characters. |
| `site_shows` | The saved conversation's display for this tool, `chart`, `table`, `map` or `nothing`. Use null when unknown. |
| `site_note` | Plain text explaining the display, up to 300 characters. |
| `drawn_with` | Chart code, theme package and colours used, e.g. `{"renderer":"0.5.3","theme":"1.2.0","colours":"account"}`. |

Success is 200 with `{"chart_id":"c1"}`. State is `good`, `problems`,
`wrong` or `not_judged`. Scores are 0 to 1. Group names are `answers`,
`type`, `clear`, `title`, `numbers`, `drawing`, `text` and `delivered`.
Supply `passed`, `score_without_numbers` and `passed_without_numbers` for each
judged chart. A missing pass flag or required adjusted score makes the
comparison unavailable. Within a run, qym compares matching judged asks.
Across runs, it uses every judged ask per side. Unknown numbers leave the
numbers check out for the matching ask within a run or both sets of asks
across runs. A failed numbers check still counts.

If the environment cannot finish an answer, ask the same question once more
in a new chat. Both attempts belong to the same ask number. If the second
attempt also fails, send a report for each tool with `state: "not_judged"`,
`delivered: false`, no picture, no score and no pass flag. Put the reason in
both `failure` and `says`, for example "The answer ended early." This completes
the ask without counting a chart, a fault or a change in chart type.
If the answer finished but an expected chart was missing, send `wrong` and
"No chart was delivered."

Run totals and reviews wait for all asks from all known tools until the run ends.
Replacing a chart clears its picture, live page and the question's reviews. An identical
retry keeps all three. A newly discovered second tool resets single-tool reviews.
Group status is `pass`, `partial`, `fail` or `skipped`. Judge is null without
a judge. Its overall word is `good`, `weak` or `bad`. Each mark has `n`,
`kind`, `text`, severity `error` or `warning`, and a null box or a box with
`x`, `y`, `w` and `h` as fractions of picture size.

## 9. Picture

Send raw bytes after saving a delivered chart.

```http
PUT /runs/r1/charts/0123456789abcdef/1/bars/picture
Content-Type: image/webp
X-Qym-Width: 1404
X-Qym-Height: 800

{raw image bytes}
```

Success is 204. A repeat replaces the image. Use PNG or WebP.
Content and dimensions must match the headers. Each dimension is
1 to 16,384 pixels.

## 10. Live chart page

After the chart report and checked picture, optionally send a self-contained
HTML page. No network requests are allowed. A page failure never changes the
picture, verdict, resume list or `charts_done`. Log a warning and continue.

Replace the verbatim text in JSON script elements (including `chart-data`
and any map, theme or host data) with `{{qym-part:<id>}}` tokens. Each ID
matches `^[a-z0-9-]{1,40}$` and occurs once, with at most eight tokens.
Name this template by its lowercase SHA-256 hex digest over the UTF-8 bytes.
Keep the removed strings exactly as written so substitution restores the page
byte for byte.

`PUT /runs/r1/charts/0123456789abcdef/1/bars/page` with JSON, up to
`page_max_bytes`. Width and height are CSS pixels from 1 to 16,384.

```json
{"template":"<sha256>","parts":{"chart-data":"[1,2]","chart-map":"null"},"width":736,"height":496}
```

Success is 204. A repeat replaces the page. An unknown chart returns 404.
The part IDs must match the template exactly or qym returns 422.
On 409 with `error.code` equal to `template_missing`, upload the template,
then repeat the page request once.

`PUT /page-templates/{sha256}` with `Content-Type: text/html` and the raw
UTF-8 template bytes, up to `page_template_max_bytes`. Only the chosen
worker key may upload. A bad digest or malformed or duplicate token returns
422. A saved or existing template returns 204 and is shared across the project's runs.

## Limits and errors

Use the limits returned at registration. Defaults in bytes are 524288
for registration and charts, 2097152 for pictures, 524288 for live pages,
8388608 for templates and 65536 for heartbeat,
token and progress bodies. JSON depth is at most 32. A run has at most
2,000 questions. The worker appears offline after 30 seconds.

Read `error.code` and `error.message`. Example 409:

```json
{"detail":"run already finished","error":{"code":"run_finished","message":"run already finished"}}
```

| HTTP | Meaning |
| --- | --- |
| 401, 403 | Check project, key and access. |
| 404 | Unknown worker, run, chart or question, or Viz agent is switched off. |
| 409 | Check control. A replaced instance must exit. |
| 413 | Body over the byte limit. |
| 415, 422 | Correct the image, fields, counters or exposed credentials. |
| 500 | A saved credential could not be decrypted. Contact the operator. |
| 503 | Maintenance. Wait before retrying. |
