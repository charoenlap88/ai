# Production security and token controls

Deployment builds and tests on the GitHub Actions runner. The deploy job downloads
that artifact, copies it into the existing `~/ai` application directory and restarts
`ai-agent` with PM2. No build, npm install or dependency compilation runs on the
production host. The server uses Node.js built-ins only (Node 20.3+). No browser runtime is installed or launched on the server.
Runtime data and `.env` are excluded from rsync deletion.

Only the HTML entry point, icons/manifest, installer downloads and generated
user files are served. Source, environment files, accounts, sessions, backups and
login tokens are never public static files. Legacy login tokens are rejected;
users must sign in again. New sessions expire after seven days.

Registration is closed by default. `ALLOW_REGISTRATION=1` permits applications
that remain pending until an administrator approves them. Password registration
cannot grant admin privileges based on a claimed email address.

Default spending controls (configured in the server environment):

| Variable | Default |
| --- | ---: |
| MAX_ROUNDS | 0 (continue until model completion; positive values opt into a cap) |
| MAX_REQUEST_TOKENS | 50000 |
| MAX_OUTPUT_TOKENS | 2048 |
| MAX_CONTEXT_BYTES | 40000 |
| DAILY_TOKEN_LIMIT | 250000 per account |
| GLOBAL_DAILY_TOKEN_LIMIT | 1000000 across positive-quota accounts |
| MAX_CONCURRENT_RUNS | 2 across accounts; one per chat |
| LLM_TIMEOUT_MS | 120000 per provider call, not total job duration |

An explicit account quota of `0` exempts that account from every application token
quota: cumulative, per-request, daily and shared daily. Unlimited usage is still
metered and audited, but is excluded from the positive-quota accounts' shared pool.
Provider billing and provider-side balance requirements remain unchanged. All
accounts retain context, per-response output, concurrency, cancellation, per-call
timeout and repeated-tool-failure controls. Positive-quota accounts keep all token caps.
The profile exposes effective account allowances and the shared system limit;
budget errors distinguish request, daily, cumulative and global limits. Blocked
requests are also recorded in the private prompt audit without a provider call.

Daily counters use Asia/Bangkok and are persisted in the existing users database.
Each provider call reserves input UTF-8 bytes plus 1024 overhead and the maximum
output allowance before sending it, then reconciles with reported usage. If a
connection is lost or cancelled before the provider reports usage, the reservation
is retained as a conservative estimate. Logs mark `estimated: true`; these local
estimates are not the provider's final bill. Failed HTTP requests refund the
reservation. Earlier successful rounds remain charged if a later round fails.
Provider calls are not automatically retried. Both scheduled jobs and companion
requests use the same limits. Client disconnect aborts the upstream request;
already generated tokens may still be billed by the provider.

The context keeps at most eight complete recent user turns and limits tool
results to 6000 characters. If one task still exceeds the byte budget, completed
assistant/tool exchanges are replaced together by a bounded runtime checkpoint
containing tool names, paths and quoted result excerpts. This checkpoint is user
context, never a system instruction. Original history, files, latest user prompt
and pending tool calls remain untouched; retained exchanges keep full reasoning
and matching tool IDs. Compaction uses no additional model calls. Oversized user
input, pending calls or fixed system/tool definitions still fail with CONTEXT_LIMIT.
The UI reports compaction for cloud and companion requests.
Schedules must be at least five minutes apart and
can only be run or deleted by their owner.

## Incident follow-up

The previous deployment exposed environment settings, login tokens, password
hashes and user extension credentials. Blocking the files does not invalidate
copies already taken. Revoke the exposed DeepSeek key and install a new one;
rotate any other secrets present in those settings and user integrations.
Password accounts should change their passwords. This release invalidates the
old application sessions, but cannot revoke credentials at external providers.

## Verification

Provider requests are recorded before sending in `logs/deepseek-YYYY-MM-DD.txt`
(daily files use Asia/Bangkok). Each JSON text line records either the latest user
prompt and request metadata, or the corresponding result/token count. Call IDs
join request/result entries; source distinguishes chat, companion and schedules.
An estimated token count is not a final provider bill. API keys and bearer tokens
are redacted. Files have mode 0600 in a 0700 directory, are never publicly served,
are ignored by Git and are preserved across deployments. If the initial log write
fails, the provider is not called. These files contain private prompt text and
start recording with this release; they cannot recover historical provider calls.

Run `npm run check` and `npm test`. Tests use isolated temporary data and a mock
provider; they do not call the paid DeepSeek API. Deployment also verifies the
public homepage and checks that private resources return HTTP 404.

## Workspace UI and desktop release

The UI supports persistent empty categories, category rename/delete, moving owned
chats, pin/unpin, and local filtering without a network request on each keystroke.
Removing a category keeps its chats. Automatic saves preserve custom chat titles.
Only the latest 40 messages are initially rendered; earlier messages load on demand.
Only recent complete user turns are sent to the model, while saved history remains.

The desktop preload uses asynchronous IPC from a sandboxed renderer. Local file
operations and shell commands run in the main process, restricted to folders chosen
through the OS dialog. Commands can be cancelled and no longer block the renderer.
The Companion workflow builds Windows and universal macOS installers on GitHub,
verifies copied checksums on the host, and publishes update feeds after binaries.
The server only receives the prebuilt files; it does not build installers.

## Working directory and model picker

The composer always shows the active workspace and directory. In the desktop app,
"This computer" uses the operating system directory chooser and the main process
must authorize the chosen folder before tools run. Saved directories are checked
again after an app restart. In the browser, filesystem access is to the server;
only administrators can browse and select server directories. Other accounts keep
their existing sandbox. Choosing local files does not grant server filesystem access.

Model IDs and thinking effort are validated server-side for both `/api/chat` and
`/api/llm`. Flash and Pro use the current DeepSeek model IDs; retired chat/reasoner
IDs are migrated. Model, thinking mode, workspace type and directory are saved per
chat. Thinking metadata is retained for tool continuations. Existing quota,
concurrency, context and output limits still apply to every selection.

## Long-running chat activity

Cloud and local work show an animated activity dot while generation/tool execution
is active, including in the sidebar while viewing another chat. It stops on completion, error or cancellation; reduced-motion
preferences use a static dot. Cloud jobs send 15-second stream heartbeats and have
no fixed two-minute total job deadline. MAX_ROUNDS=0 removes the arbitrary round
limit; a positive explicit value still caps cloud/scheduled jobs. Local jobs continue
until completion or cancellation. Spending controls apply to positive-quota accounts; repeated identical
tool failures still stop failed work for all accounts. Successful status polling does not trigger the
repeated-failure guard. Workspace write_file supports append=true so large files can
be written in small complete chunks instead of truncated shell commands.

## Independent chats and messages during work

Switching chats detaches the view without cancelling its request. Each running chat
keeps its own transcript, directory, permissions, queue and cancel controller. Send
and Stop are separate icon buttons; Stop only cancels the selected chat. The app/page
must remain open: reload, logout or closing it disconnects and cancels its requests.
Queued messages run after the current task. Live corrections interrupt the current
model response and are applied before the next tool; completed actions are not undone.
Pending messages remain available after an error or Stop until the page closes.
Local shell commands are serialized because the desktop command bridge has one process.

Administrators can browse any server directory readable by the service account,
enter an absolute path or ~/path, follow breadcrumbs, search subfolders and explicitly
create a directory. Selection is not restricted to the application directory. Permission
errors are shown without changing the chosen workspace. Desktop local selection uses
the OS chooser and retains its existing authorization boundary.

## Project rules, progress and compression

Cloud and desktop use the same AGENT_RULES.md policy. Project rule excerpts are loaded
before a turn and marked as untrusted context; the agent must read complete relevant
files before editing. update_progress records the plan, completed work, next steps and
verification in `.lapai/tasks/<account-chat>/TASK_PROGRESS.md` inside the chosen project.
Successful file/command/browser tool outcomes are journaled without another model call.
Read-only mode keeps progress in the running context without writing a project file.
A later message in the same chat and directory reloads its checkpoint. Chats have separate
files; this is resumable context, not automatic restart of jobs when an app closes.
Project checkpoints are private static paths, ignored by Git and preserved by deployment.

Compression pins a bounded workspace checkpoint as a user message, retaining original
goals/next steps and recent tool results without granting file text system privileges.
The latest prompt and incomplete tool groups are never dropped. Long document excerpts
may require read_file; tail=true reads the end of a large file without loading it all.
The 2500-character guidance is per tool argument, not a maximum project/file size.

## UI test browser

Browser execution uses the client desktop app exclusively. Cloud chat sends bounded
NDJSON browser requests and waits for authenticated, account-scoped results from that
same client's Electron window. No Chromium/Playwright process, browser dependency,
profile or screenshot runs on the server. Plain browser sessions without the desktop
bridge do not advertise the tool. This works for both server and local file workspaces;
localhost in a browser command always refers to the client computer.

The desktop window is sandboxed, has no preload/Node integration, uses separate
ephemeral cookies and denies permissions/downloads/popups. Captures remain in the app's
private ui-test-captures directory; only a path and bounded DOM/layout evidence are sent
back to the model, never screenshot base64. Browser operations are capped at one chat,
with an idle timeout, and close on task completion/Stop/disconnect/reload. Native browser
and tail features require installing the new desktop release.

Tools support open/inspect/click/fill/resize/screenshot/close, with DOM, computed body
styles, overflow, small targets and console errors. Screenshots appear as previews in the desktop chat and are saved on the client. The current text-model flow receives
DOM/layout evidence and capture paths, not screenshot pixels. It must not claim visual
inspection of images. UI testing must not send real messages, purchase, delete user
data or perform other real transactions without explicit task authorization.

`npm test` uses mocks and no paid provider calls, including the cloud/client browser
relay and cross-account ownership checks. scripts/desktop-browser-smoke.cjs tests real
Electron navigation, fill, click, mobile resizing and PNG capture against a local fixture.

## Running and handing over a program

For local workspaces, start_preview/preview_status/stop_preview manage dev servers in
the desktop main process. Start requires shell permission and an authorized project
directory, checks that the requested loopback URL is not already occupied, and returns
readiness, command, URL and bounded logs. A preview stays available for user testing
after model completion, expires after 20 minutes, and stops when the app quits. Each
chat owns its process; at most two previews run. Neither these processes nor the browser
run on the application server. Server file work still uses existing server command tools;
client browser testing requires a URL reachable from the client.

The shared policy requires reading actual project run instructions, launching/testing
when permissions permit, fixing and retesting observed failures, then reporting exact
setup/start commands, directory, URL, stop instructions and actual verification. It
must distinguish unavailable testing from a passing result, and document RUN_GUIDE.md
or README when appropriate and writing is permitted. This is a workflow instruction,
not a guarantee that a model's claims are correct; tool results remain the evidence.

## Deploying while work is active

Deployment drains provider work before PM2 restart. The loopback deployment gate uses
a per-process random credential in a private 0600 .deploy-token file (never public,
committed or printed). New provider calls receive SERVER_UPDATING before spending;
clients wait for admission while existing requests finish. The first upgrade from a
version without the gate waits for no outstanding audited calls and five seconds of
quiet. Failed deployment releases the gate; the gate also expires automatically.

Client JSON handling detects proxy HTML/errors and reports the HTTP failure without
dumping HTML or a JSON parser exception. Completed local tools/history/checkpoints
remain intact; interrupted chats offer an explicit resume action. Ambiguous network
failures do not automatically repeat paid provider calls.

## Task checklist controls

The Tasks drawer supports stopping one pending/running item, clearing completed/failed/
cancelled items, or cancelling and clearing the entire account checklist. All routes
use the signed-in account; another account cannot stop or clear these entries. Task
cancellation is terminal to AI task_update calls. New tasks carry run/session ownership.
Cancelling a live subtask interrupts its inference, signals its command/process group
and related background jobs, then steers the agent to skip that task and continue other
work. Clearing an active run's plan also prevents that run recreating the old checklist.
Legacy entries without run ownership can be cancelled/removed, but cannot safely identify
an old external process to terminate. Files, chat history and other accounts are retained.

## Client toolchain discovery

The desktop main process resolves its command environment from a bounded login-shell
PATH probe and inherited/common Homebrew, Volta, asdf, mise, fnm and nvm directories.
It does not change shell profiles or install Node. Shell startup output is discarded
except for the PATH marker; no full environment is returned to the model. General
commands and managed previews share this environment. Stop during command preparation
prevents the command launching later.

The authorized-project runtime_info bridge reports actual Node/npm executable paths
and version probes separately from project package.json/node_modules/PnP presence.
Local turns include this client evidence before generation. Missing node_modules does
not establish that Node is absent or that dependencies are unavailable in a workspace.
A fresh desktop installer is required for the environment resolver and runtime_info IPC.
