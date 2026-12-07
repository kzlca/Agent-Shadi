# Review Studio and Remote Live Review

This document describes the 2.0.0-beta.1 review destination and the network contract used when a reviewer extracts a message on a remote GPU host.

## Standalone browser Review Studio

The dashboard remains the local application shell. Its **Review Studio** action opens `/review-studio` in a separate, spacious browser window. The route is served by the same local Agent Shadi process; it does not start another Python process or terminal window.

The implementation is split across:

- `app/static/review_studio.html` — page structure and accessible controls.
- `app/static/review-studio.css` — full-viewport three-pane layout and responsive behavior.
- `app/static/review-studio.js` — queue loading, field editing, decisions, undo, keyboard shortcuts, and prefetch.

The left pane is the queue and supports source/issue filters, paging, quick selection, and queue statistics. The centre pane displays the complete original message in normal page flow, with automatic text direction and wrapping. The right pane contains workflow-schema-driven editable values, provenance labels, warnings, and confidence. The source message is not placed inside a nested scroll container; the queue and the page itself remain independently navigable.

The UI supports two paths:

- **Live Auto-extract**: when a queued message is selected on initial load or after advancing, the Studio automatically submits extraction. Manual retry remains available after a failure. The extracted record then waits for a human approve/reject decision.
- **Review extracted records**: opens records that have already been processed and awaits the same explicit human review.

Saving, approval, rejection, and undo use the existing workflow/record APIs and correction history. They do not create a second dataset or a new storage system. Queue prefetch calls the local Agent Shadi API for the next queue page; it does not contact the remote Worker.

Keyboard controls: J/K or Up/Down move through the queue; A approves; R rejects; S saves; E focuses an editable field; U undoes the last review action; X retries a failed live extraction. Ctrl/Cmd+S and Ctrl/Cmd+Enter save. Normal shortcuts are suppressed while an input, textarea, select, content-editable element, or IME composition is active.

## Remote Live Review: one complete response per message

The dedicated Live Review path uses a deliberately different transport from the older streaming/batch extraction paths.

```text
Review Studio
    |
    | local Agent Shadi API: extract selected message
    v
Client Agent Shadi server
    |
    | one authenticated POST /jobs/complete
    | body: selected source + optional date + allowlisted workflow config
    v
Remote Worker
    |
    | authenticate bearer token
    | enqueue one in-memory job
    | process using host's configured model
    | wait internally for job completion
    v
One complete JSON HTTP response
    |
    v
Client Agent Shadi server saves result in the client's own workspace
```

For each selected remote Live Review message:

1. The client submits the complete extraction payload once to `POST /jobs/complete`.
2. The Worker authenticates the bearer token and queues the extraction job.
3. The host processes the job using its configured model and workflow-safe extraction configuration.
4. The Worker waits inside that same HTTP request until the job completes, fails, is cancelled, or reaches the worker response limit.
5. The Worker returns the complete structured result as one JSON response. The client saves the result in its own local database and presents it for human review.

This Live Review request path does **not** make a per-message Worker `/session` health preflight. It does not open `/jobs/stream`, subscribe to an SSE/event stream, reconnect, request `/jobs/{id}` status, or poll for progress. The client does not make a follow-up Worker API request to retrieve the result. A subsequent message is a separate one-request/one-response exchange.

The client still has independent connection-status monitoring, which uses the existing health cache/backoff policy rather than being run for every message. The current successful-probe cache lifetime is 600 seconds; failed probes use bounded exponential backoff. The dashboard's background 30-second status refresh now runs only while that window is focused, so opening the dedicated Studio does not keep an obscured dashboard refreshing its status. The Studio can also prefetch the next page of the local review queue; these are requests to the client-side Agent Shadi server, not Worker API requests. Other extraction paths may continue to use the existing streaming or legacy polling transport; the one-request guarantee described here applies to the dedicated Live Review message path.

Both host and client must run a compatible version. An older Worker that does not expose `/jobs/complete` returns an unsupported-endpoint response so the client can ask the operator to update the host. A long-running complete-response request also depends on the tunnel and hosting environment permitting a response to remain open for the model's full processing time. Reducing request count does not remove provider request, transfer, concurrency, or duration limits.

## Verification and release acceptance

Automated tests cover:

- Exactly one Worker `POST /jobs/complete` for one remote extraction.
- No Worker GET, stream, SSE, status-poll, or progress-subscription call in that extraction.
- Worker returns a complete result after the in-memory job is finished.
- `remote_online` is recognized as a valid remote UI state.
- Live Review auto-extracts on load/advance without browser-side progress polling.
- The standalone window route, queue prefetch, Undo controls, and input-safe keyboard shortcuts.

Automated tests do not establish that every ngrok plan will keep an HTTP response open long enough for a real model run. Before calling the feature production-ready, test an actual home-host/office-client pair over the intended tunnel, record provider-side HTTP request/transfer usage, and verify long-running response behavior. Also complete target Windows UI and UTF-8 collector smoke tests. The review-only terminal program has been removed; `run.sh`, `run_windows.bat`, and `run_macos.command` remain because they start the local service.


### Worker request accounting

| Action | Worker API request |
|---|---|
| Initial password connection | `POST /auth/login`, followed by one authenticated `GET /session` to validate the returned session |
| Each dedicated remote Live Review message | Exactly one `POST /jobs/complete` |
| Dashboard connection status | A cached `GET /session` only when the health cache expires or a forced refresh is requested; not part of a message extraction |
| Queue prefetch, record save, approve/reject, Undo | Local client-server API only; no Worker request |
| Other streaming/batch extraction modes | May use the legacy `/jobs`, `/jobs/stream`, event, or status endpoints; not used by dedicated Live Review |

This separates the extraction request count from connection setup and health monitoring. For a useful provider-side audit, measure a quiet period first, then run one message at a time in Live Review, and compare the number of remote `POST /jobs/complete` requests with the number of messages reviewed. Account for initial connection and any health-cache expiry separately.
