# akapen

A tool for leaving inline feedback on rendered markdown, and handing that feedback — its position and the text it points at — to an agent in a structured form.

Comments are never written into the markdown file. They live in a sidecar under `~/.akapen/comments/`. When the markdown itself is the deliverable, as it is in a vault, this removes by design the path by which review notes end up in a commit.

![A design note rendered by akapen, with comments in the right rail and an agent's reply under the first](docs/images/review.png)

## How a review goes

An agent writes a markdown file and registers it with the server. A person reads the rendered page in a browser and comments on lines. The agent picks the comments up, edits the file, and answers on the thread.

```mermaid
sequenceDiagram
    participant A as Agent (Claude Code)
    participant K as akapen
    participant P as Person (browser)
    A->>K: akapen add note.md
    P->>K: comment on a line
    K-->>A: channel event (pushed)
    A->>K: or akapen comments (pulled)
    A->>A: edit note.md
    A->>K: akapen reply note.md <id> "done" --resolve
    P->>K: End this round, to read the new text
```

The push needs Claude Code's development channel flag, since channels are a research preview (see below). An agent resolves what it changed the document for; a reply that only answers a question, or asks the person to decide, stays open.

- One binary, and one server for every document. Nothing to install on the reading side but a browser.
- Comments are anchored to source lines in a frozen round and carry the text they point at, so an agent can find the spot while the live file has moved on.
- Rounds freeze what was reviewed. The page shows that snapshot, not the live file, so the agent can keep writing while the person keeps reading.
- Replies are threaded one level deep, and each reply says whether a person or an agent wrote it, and which Claude Code session.
- Every request needs a token unless you start it with `--no-auth`, and the bind address defaults to `127.0.0.1`.
- Mermaid, tables, code with highlighting, frontmatter, and images beside the document all render. The keymap and the stylesheet can be overridden.

## Quick start

```bash
curl -fsSL https://raw.githubusercontent.com/TakashiAihara/akapen/main/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"   # where install.sh puts it, if not on PATH yet
akapen serve &                         # once per host: the server for every document (a service unit is under Running the server)
sleep 1                                # until it prints its url; add does not wait for it
akapen add notes/design.md             # registers the document and prints the URL to open, token included
```

From another shell, once someone has commented:

```bash
akapen comments notes/design.md        # unresolved comments, as JSON
```

On a remote machine, start the server with `akapen serve --host 0.0.0.0` and open the LAN address `akapen add` printed (see Usage).

## Why it exists

Three things got in the way of using crit (tomasz-tomczyk/crit) day to day. All of them follow from its design, so no setting turns them off.

1. Lines sprawl. crit keeps "one source line = one DOM row", so a blank line in markdown becomes a row a full line high.
2. Line numbers are always present. Clicking one is how you comment in crit, so they stay visible while reading.
3. Frontmatter passes through as body text. `key: value` merges into a paragraph, so a single line like `status: draft` cannot be addressed.

akapen avoids all three by construction.

- Blank lines get no row.
- Line numbers are hidden by default (anchors are held internally; press `l` to show them).
- Frontmatter renders as one source line = one block. Even a line wrapped mid-value stays addressable.

There is also a hook for extra CSS, open from the start. crit had none, so the only way in was a browser extension such as Stylus.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/TakashiAihara/akapen/main/install.sh | sh
```

A single binary lands in `$HOME/.local/bin/akapen`. No bun, no clone.

| Environment variable | Meaning |
|---|---|
| `AKAPEN_VERSION` | tag to install (default `latest`) |
| `AKAPEN_INSTALL_DIR` | where to put it (default `$HOME/.local/bin`) |

**Checksum verification is mandatory.** The install aborts when `SHA256SUMS` cannot be fetched, when it has no line for the asset, or when neither `sha256sum` nor `shasum` exists — anything unverified is not installed.

`AKAPEN_VERIFY_ATTESTATION=1` additionally verifies build provenance where `gh` is available. The checksum comes from the same release, so whoever can tamper with one can replace both; this is what checks authenticity.

```bash
gh attestation verify ~/.local/bin/akapen \
  --repo TakashiAihara/akapen \
  --signer-workflow TakashiAihara/akapen/.github/workflows/release.yml
```

With `--repo` alone an attestation from any workflow in the repository passes, so the signing workflow is pinned too.

Binaries exist for linux and darwin on x64 and arm64. GitHub Actions builds them for every push to main that passes CI and releases them one release candidate past the highest tag (`v0.1.0-rc.3` → `v0.1.0-rc.4`, `v0.1.0` → `v0.1.1-rc.1`), so `latest` is what is on main (`.github/workflows/release.yml`). Pushing a `v*` tag by hand releases that tag, which is how a final version is cut. The version lives only in the tag; every `package.json` stays at `0.0.0`.

### Running from the repository

```bash
bun install
bun run start serve [options]
```

The examples below use `bun run packages/cli/src/cli.ts`; read that as `akapen` if you installed it.

## Usage

The options of `akapen serve`, and `--root`, which belongs to `akapen add`:

| Option | Meaning |
|---|---|
| `--host <addr>` | listen address for `serve`: `127.0.0.1` (default), `0.0.0.0` or `::`; anything else is refused, since the other commands reach it on `127.0.0.1` |
| `-p, --port <n>` | port (default `$AKAPEN_PORT`, else `4300`). One that is taken is a failure, not a move, since a URL already handed out has to keep working; `0` lets the OS pick |
| `-A, --advertise <addr\|iface>` | address to print in the URL, or an interface to take one from (`AKAPEN_ADVERTISE` sets it once per host) |
| `--css <file>` | extra stylesheet, loaded after the defaults so it can override everything |
| `--keymap <file>` | JSON overriding the keymap, merged over the defaults |
| `--root <dir>` | `akapen add` only, per document. File root: serve images the document refers to from anywhere under this directory (default: the document's own directory) |
| `--author <name>` | comment author (default `$USER`) |
| `--token <s>` | use this token instead of the stored one (`AKAPEN_TOKEN` does the same without appearing in `ps`) |
| `--no-auth` | serve with no token at all, for running behind something that authenticates |

Use `--host 0.0.0.0` to run it on a remote machine and read it from a local browser. A wildcard bind is not an address anything connects to, so what gets printed is the machine's address that carries the default route — the section below says how to pin another. An address, not a name: akapen serves literal addresses and `localhost` only, because a name is the one thing another machine on the network can claim and rebind.

### One process for many documents

`akapen serve` is a long-lived server that hands out every registered document under its own path, so a host reviewing fifty documents runs one akapen rather than fifty:

```bash
akapen serve --host 0.0.0.0          # once per host, run however you run services
akapen add notes/plan.md             # prints http://<addr>:4300/d/plan-<hash>/
akapen remove notes/plan.md          # stops serving it; its comments stay
```

- The path segment is the store directory's name: the file name and a hash of its absolute path. The same file always gets the same URL, across restarts of the server and re-registration, and two files with the same name in different directories get different ones
- The server listens on `-p`, else `$AKAPEN_PORT`, else `4300`. A taken port is a failure rather than a move, since a URL already handed out has to keep working
- `add`, `remove` and `list` reach it on `127.0.0.1` at `-p`, else `$AKAPEN_PORT`, else the port the running server recorded in `~/.akapen/serve.json`, else `4300`. `list` shows what the server holds
- `--host` for `serve` is `127.0.0.1` (the default), `0.0.0.0` or `::`: the commands above connect to `127.0.0.1`
- One server per `~/.akapen`: a second refuses to start while the first runs, also when both are started at the same moment
- `add` does not start a server. With none answering it says so and exits 1
- Registrations are kept in `~/.akapen/documents.json`, which only the server writes. Registering and listing take a second secret, `~/.akapen/manage-token` (created by the first `serve`, readable only by its user; one whose mode gives group or others any access, or that belongs to another user, is refused. ACLs are not looked at), on top of coming from this machine: whoever holds the token can read what is registered, and registering would let them read any file. A request relayed by a proxy in front does not have that secret. A server or CLI that does not share the home (a container) is handed the same value in `AKAPEN_MANAGE_TOKEN`, and the CLI the server's port in `AKAPEN_PORT`. The CLI sends that secret only to a port chosen that way or recorded by a server that is still running, never to a bare 4300 another user could be listening on (the token goes there as before)
- `--root <dir>` belongs to `add`, per document. `--css`, `--keymap`, `--author` and the authentication options belong to `serve`
- `reply`, `resolve`, `rounds cut` and `comments` reach a registered document through the server, and say so when the document is not registered
- `akapen <file.md>`, one process for one document, no longer exists: it exits 2 and names `akapen serve` and `akapen add`

#### Running the server

`akapen serve` is an ordinary server: start it the way services are started on the host. `install.sh` puts the binary at `~/.local/bin/akapen`.

A systemd user unit, at `~/.config/systemd/user/akapen.service`:

```ini
[Unit]
Description=akapen serve

[Service]
ExecStart=%h/.local/bin/akapen serve --host 0.0.0.0
Restart=on-failure

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now akapen.service
loginctl enable-linger "$USER"    # keep it running while you are logged out
```

A LaunchAgent on macOS, at `~/Library/LaunchAgents/site.akapen.serve.plist`, with `/Users/me` replaced by your home:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>site.akapen.serve</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/me/.local/bin/akapen</string>
    <string>serve</string>
    <string>--host</string>
    <string>0.0.0.0</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>/Users/me/.akapen/serve.log</string>
</dict>
</plist>
```

```bash
mkdir -p ~/.akapen                # launchd does not create the log's directory
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/site.akapen.serve.plist
```

A container on Linux, with the binary from the host. The documents are mounted at the same path as on the host, since a registration names a file by its absolute path. Host networking shares the host's addresses, so the CLI on the host reaches the server on `127.0.0.1`, and `--host 0.0.0.0` publishes it to the LAN exactly as it would without a container; use `--host 127.0.0.1` to keep it to this machine. The CLI cannot see the container's process, so give it the port in `AKAPEN_PORT`:

```yaml
services:
  akapen:
    image: debian:stable-slim
    command: ["/usr/local/bin/akapen", "serve", "--host", "0.0.0.0"]
    network_mode: host
    user: "${UID:-1000}:${GID:-1000}"
    environment:
      AKAPEN_HOME: /akapen
    volumes:
      - ${HOME}/.local/bin/akapen:/usr/local/bin/akapen:ro
      - ${HOME}/.akapen:/akapen
      - ${HOME}/notes:${HOME}/notes:ro
    restart: unless-stopped
```

```bash
# Stop any one-document akapen from an earlier version first (what it left is in ~/.akapen/instances/):
# from inside the container its process looks gone, and the first start would move ~/.akapen/reviews/ under it.
mkdir -p ~/.akapen                # created by you, not by Docker as root
chmod 700 ~/.akapen
export UID GID="$(id -g)"         # bash keeps UID unexported and has no GID
docker compose up -d
export AKAPEN_PORT=4300           # in the shell that runs akapen add / list, and starts claude (its channel inherits it).
                                  # Needed here: the server's record names a pid inside the container, which the host cannot check
```

A registration belongs to the Claude Code session that made it (`CLAUDE_CODE_SESSION_ID`), and lasts as long as the session:

- `akapen channel` connects to the server, so a comment reaches the session as it is written. A session whose channel has been gone for 30 seconds is unregistered; the 30 seconds start when the last channel connected since its last restore disconnects, so a session that never loaded the channel keeps its documents until its SessionEnd hook removes them
- The SessionEnd hook unregisters the session's documents, and the SessionStart hook registers them again when the session is resumed. The URLs come back as they were, since they follow from the paths. A hook is handed the session id as `session_id` in the JSON on its stdin:

```json
{
  "hooks": {
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "akapen remove --session \"$(jq -r .session_id)\"" }] }],
    "SessionStart": [{ "matcher": "resume", "hooks": [{ "type": "command", "command": "akapen restore \"$(jq -r .session_id)\"" }] }]
  }
}
```

### A schema, not a markdown document

```bash
akapen add schema.dbml
```

A `.dbml` file is opened as the diagram it describes, drawn where it lives rather than pasted into a scratch document first.

It is one figure over the whole file, so it takes one comment — the whole schema, not the line that declares a particular table. That is the honest limit of the first version of this; #82 is what makes it a line.

It does not go through markdown. That is the point rather than an omission: markdown rewrites what it finds, so a note reading `__pending__` would arrive on screen as **pending**, and what you were reviewing would no longer be what is on disk. A schema that fails to parse shows the parser's message, with its line and column, and keeps its source.

It is read by `@dbml/parse`, the parser of the DBML project itself, so what dbdiagram.io accepts is what akapen draws: tables with their schema, columns and types, partials, enums, and every relationship (inline, standalone, named, composite) as an edge between the rows it joins, labelled with its cardinality at each end and pointing from the many side when there is one. Notes, indexes, checks, records and table groups are read but not drawn. No colour is drawn either, `headercolor` included, so the figure follows the page's light or dark theme.

### Pushing comments into a Claude Code session

`akapen channel` is a [channel](https://code.claude.com/docs/en/channels): an MCP server Claude Code spawns over stdio, which pushes each new comment into the session that is already running, as it is written. Without it a session has to be told to go and look, and the looking is something it has to keep re-arming.

Register it, and start the session with the flag that admits it. Channels are a research preview, so one that is not on Anthropic's allowlist needs the development flag and answers a confirmation dialog at startup:

```json
{ "mcpServers": { "akapen": { "command": "akapen", "args": ["channel"] } } }
```

```bash
claude --dangerously-load-development-channels server:akapen
```

It reports only the documents that session registered — `akapen add` stamps `CLAUDE_CODE_SESSION_ID` on the registration, and the same id reaches the channel — so a host running several sessions does not tell all of them about each comment. When the channel first sees a document, what was written on it before it was registered is not reported: that backlog is what `akapen comments` already hands over, and pushing it would bury whatever is new. What was written after the start is pushed, so a comment typed in the first seconds, or while the channel was not running, still arrives. A channel that restarts (a resumed session, a reconnect) does not know what was delivered before; one that keeps running remembers a document across a moment it is not listed, and on its return reports only what is new. On a thread the session has replied on, it pushes only what was written at or after the session's latest reply; anything else written since the start arrives again. That is a guess, and it can lose a reply: one written in the few seconds before the session's answer, which the stopped channel had not delivered yet, is taken as read and not pushed. A batch arrives in the order it was written, not in line order.

For a session that loads the channel, it replaces anything that waits on `akapen comments` and wakes the session, such as `akapen-wait-comment`. Run one or the other: with both, every comment arrives twice.

A channel lives as long as its session, and its instructions are handed over once, at startup. When akapen is replaced on disk while it runs, it asks the new binary for its instructions and, if they changed, sends them to the session as an event (`event="instructions"`) that replaces the old ones. An update that leaves them as they were says nothing.

It is one way. The channel does not declare `claude/channel/permission`, which would let whoever can write a comment approve the session's tool calls: akapen authenticates the host, not the person. For the same reason a comment arriving this way is somebody's text landing in a running session unasked — it is given to the model as data rather than as instructions, and anyone who can reach the review can write it.

### Authentication

Every request needs a token, at every bind address. The URL akapen prints carries it:

```text
akapen serve
  url     http://192.168.1.20:4300/?token=<token>
```

Opening that once is the whole of logging in. akapen answers with a cookie and a redirect that takes the token back out of the address bar, so every later visit is the bare `http://host:4300` — and the URL above, kept as a bookmark, still works when the cookie is gone or you are on another browser. Opening the bookmark again redirects again: the token comes out of the address bar every time, not only on the first visit.

The token is one per host, kept in `~/.akapen/token` (mode `0600`), and it does not expire. `--token` and `AKAPEN_TOKEN` override it for one run, in that order, and neither is written to the store. One per host is deliberate: cookies are not isolated by port ([RFC 6265 §8.5](https://www.rfc-editor.org/rfc/rfc6265#section-8.5)), so a browser holding the cookie of one akapen sends it to every other on the machine, and the one token authenticates it for all of them.

For curl and agents there is a header, and no cookie is set for it:

```bash
curl -H "Authorization: Bearer $(akapen token)" http://127.0.0.1:4300/d/<id>/api/comments
```

| Command | Meaning |
|---|---|
| `akapen token` | print this host's token |
| `akapen token --rotate` | replace it — every browser and every script holding the old one is locked out |

It is a shared secret, not a key: nothing is signed or encrypted, holding it is the whole of the authorisation, and it travels on every request. There is no TLS, so it crosses the wire in the clear — on a network where that matters, put akapen behind something that terminates TLS. Keep the token on while you do: TLS encrypts the traffic, it does not decide who may connect, and `--no-auth` behind a proxy that only terminates TLS hands the review to everyone who can reach the proxy. Rotation is the only revocation there is; a single secret cannot lock out one client and keep another. Rotating takes effect on servers that are already running — except one started with `--token` or `AKAPEN_TOKEN`, which keeps the token it was handed for as long as it runs.

`--no-auth` turns the credential off completely, so it is only for a front that authenticates on akapen's behalf — Tailscale Serve, or a proxy asking for a login. It also needs nothing else to be able to reach the port. Bind it to loopback and point the proxy there:

```bash
akapen serve --host 127.0.0.1 -p 4300 --no-auth
```

A proxy does not protect a port that is still listening on the LAN beside it, and the `Host` check is not a credential — a client connecting directly can send whichever name it likes.

Writes have to come from akapen's own page. `SameSite` is about the site and a site does not include the port, so anything served from another port on this host — a dev server, another person's process — is same-site, and the browser attaches akapen's cookie to requests it makes here. Unsafe methods therefore require `Sec-Fetch-Site: same-origin`, or no such header at all, which is what curl and agents send.

Separately from the token, akapen refuses any request whose `Host` header is not a name it actually serves. That is not the same job. A page you visit can point its own hostname at `127.0.0.1` after loading — DNS rebinding — and the browser will then treat akapen as that page's origin and attach the cookie itself, so the token proves nothing. The `Host` header is the part of the request a script cannot choose, which is why it is the one checked. It is why loopback alone was never a defence, and it stays on under `--no-auth`.

### Listing what is registered

```bash
akapen list          # what akapen serve holds
akapen list --json   # the same, for agents
```

```text
PID    SESSION   URL                                              ROUND  UNRESOLVED  FILE
serve  0e79fa27  http://192.168.1.20:4300/d/design-ab12cd34ef56/  R002   3           /path/to/design.md
serve  -         http://192.168.1.20:4300/d/plan-0123456789ab/    R001   0           /path/to/plan.md
```

`PID` says `serve` because a document is held by the server rather than by a process of its own; `--json` has `null` there.

The column is a URL rather than the address the server was bound to, for the same reason the startup block is one: `0.0.0.0:4300` is not somewhere to go. It carries no token — the terminal it is read in belongs to whoever runs the server, and a secret printed on every row would be in the scrollback of every other thing they did. `akapen token` prints it when a script needs one.

`--json` also carries `title`: the document's first top-level heading with the markup taken off, the heading the browser tab is named after. It is empty for a document with none — `file` is beside it, so the fallback is yours to pick.

`0.0.0.0` names every interface and no machine, so it is not printed back. When the bound address is a wildcard, the startup block prints the machine's own non-loopback IPv4 address that carries the default route, because which one your browser can reach is knowledge akapen does not have; the next section pins another.

```text
akapen serve
  url     http://192.168.1.20:4300/?token=<token>
```

A concrete `--host` is printed unchanged. Ordering by the default route reads `/proc/net/route`, so on a platform without it the address is the first one the OS reports.

### Pinning the one to hand over

The address printed for a wildcard bind is a guess at which of the machine's addresses you can reach. `--advertise` (`-A`) says which one, and `AKAPEN_ADVERTISE` says it once for a host that always wants the same answer — the flag wins, so reaching for it is what marks this run as the exception.

```bash
akapen serve --host 0.0.0.0 --advertise 192.168.1.20   # this address
akapen serve --host 0.0.0.0 -A eth0                     # whatever that interface has
export AKAPEN_ADVERTISE=eth0                              # and then neither
```

An interface yields its IPv4 address. What is pinned is checked rather than believed: akapen refuses to start on an address it does not answer to, because it would otherwise print that address and then meet it with its own 403.

A hostname is refused rather than resolved, and this is deliberate. The `Host` check leaves this machine's own name out of the set it serves — a name is the one entry somebody else on the network can claim, and rebinding it produces a same-origin page rather than a cross-origin one, which is the attack the check exists to stop. Advertising a name would mean widening that set, which is a separate decision.

### Handing comments to an agent

Besides the channel, the handoff to an agent is a CLI command. It reads through `akapen serve`, so the document has to be registered (`akapen add`).

```bash
bun run packages/cli/src/cli.ts comments <file.md>          # unresolved comments as JSON
bun run packages/cli/src/cli.ts comments <file.md> --all    # include resolved ones
```

```json
[
  {
    "id": "c_b683c8",
    "path": "/path/to/note.md",
    "round": 2,
    "current_round": true,
    "start_line": 5,
    "end_line": 5,
    "body": "feedback on the status line",
    "anchor": "status: active",
    "author": "root",
    "resolved": false,
    "last_author_kind": "agent",
    "replies": [
      {
        "id": "r_1a2b3c",
        "body": "could not fix, because X",
        "author": "agent-1",
        "author_kind": "agent",
        "session_id": "00000000-0000-4000-8000-000000000000",
        "created_at": "2026-08-12T14:03:11.000Z"
      }
    ]
  }
]
```

`start_line` and `end_line` are line numbers inside that round's snapshot and will not match the live file. An agent matches the current file on `anchor` — the text as it was.

**Unresolved comments from earlier rounds are included.** Since nothing carries over, round N's feedback does not appear on N+1's screen. Disappearing from the screen is what history is for; not reaching the agent would lose the feedback itself. Closing a round *means* handing work over.

Current-round comments come first, ordered by line. Entries with `current_round: false` are feedback on the document as it was, so treat their line numbers as already shifted.

`last_author_kind` is who spoke last on the thread, `human` or `agent`; a comment with no replies is `human`. A comment an agent has answered stays listed until someone resolves it, so this is what tells it from one nobody has answered, for threads whose replies carry the session header (see below). `replies` is the thread on that comment, oldest first, one level deep — a reply cannot be replied to. An agent's own replies are noise to it, but a person's answer to one is not: "could not fix, because X" met with "then do Y instead" makes Y new feedback, and it only arrives if the thread comes with the comment. `author_kind` says which side wrote it, and `session_id` which Claude Code session. An agent replies with `akapen reply <file.md> <id> <text>` (`--resolve` to close it in the same call; `--` before a text that starts with a dash, such as a list) and resolves with `akapen resolve <file.md> <id>`; both go through the akapen serving the file and send the session header themselves. With nothing serving it they write nothing and exit 1: start `akapen serve`, `akapen add <file.md>`, and run them again. Over HTTP the same reply is `POST /d/<document id>/api/comments/<id>/replies`, the body `{"body": "..."}`, and the headers `Authorization: Bearer $(akapen token)` and `X-Akapen-Session: ${CLAUDE_CODE_SESSION_ID:?}`. The server files a reply carrying the second header as `agent` and keeps the id; one without it is `human`, printed here with `session_id: null`. Write `:?` rather than a bare `$`: curl leaves out a header whose value is empty, so an unset variable would file the reply as a person's without a word. Replies written before this existed are all `human`, whoever wrote them. The header is a claim made by whoever holds the token, not an identity. An agent closes the current round and opens the next with `akapen rounds cut <file.md>`, which goes through the akapen serving the file the same way and prints `round N is now current`; a file that matches the current round's snapshot opens no round, and the line names that round, which stays current. It exits 1 when nothing serves the file or the server refuses the cut, and `akapen list` shows the current round.

An agent resolves with `POST /d/<document id>/api/comments/<id>/resolve` and the `Authorization` header. The call flips the state, so a second one reopens the comment; check `resolved` in the response. Which comments an agent should resolve is the caller's policy; the channel's instructions say: ones it changed the document for or did what they asked, or when the person says so, and not a reply that only answers a question.

### Extra CSS and the sample document

There is an example stylesheet in `examples/dense.css`. The space above a heading is the variable `--ak-heading-above`, set per heading row (`.row.heading { --ak-heading-above: 12px; }`), not the heading's `margin-top`: the line number and the + are placed with it, so a sheet that sets the margin leaves them behind.

```bash
bun run packages/cli/src/cli.ts serve --css examples/dense.css
```

`examples/sample.md` is there to try it on.

```bash
bun run packages/cli/src/cli.ts add examples/sample.md
```

## Design

### Line mapping

Walk markdown-it's tokens and split the document into "one source line = one block" (`packages/core/src/blocks.ts`). Paragraphs, list items, table rows, code lines and frontmatter lines each become an independently addressable unit.

There is one invariant: every non-blank source line belongs to exactly one block. Break it and you get the worst failure there is — the line you want to point at is not on the screen. Lines that produce no token (a bare `>` inside a quote, for instance) are picked up at the end.

### Images beside the document

`![](png/overview.png)` shows the image, resolved relative to the document the way any markdown renderer resolves it. Only images are served (`png` / `jpg` / `jpeg` / `gif` / `webp` / `avif` / `svg`), only from under the file root, and behind the same token as everything else. The file root is the document's directory; `--root` widens it for a vault that writes `../images/foo.png`. A closed round shows an image as it is now: rounds freeze the text, not the files beside it. The decisions are in `docs/design/document-images.md`.

Clicking an image or a diagram (mermaid or graphviz), or pressing `z` on its line, shows it in an overlay: a diagram at its own size, scrolling when it is larger than the window, and an image fitted to the window but never enlarged. An SVG with only a `viewBox` counts as 300px wide, the size Chromium gives it. A click or Escape closes it. An image the page already shows whole, at its own size and no taller than the window, has nothing to enlarge, so it is left alone (no zoom cursor, and a click selects its line). An image inside a link follows the link instead.

### HTML written directly in the markdown

It is escaped and shown as text (`markdown-it` runs with `html: false`).

What akapen renders is markdown under review, and it does not always come from you. With `html: true` the document goes straight into `innerHTML`, so opening a file runs arbitrary JS on akapen's origin — where the browser is already authenticated, and where `/api/doc` returns the absolute path.

Leaving a hole for non-markdown to slip into a markdown reader buys less than closing it.

### Keys

While skimming you are scrolling, so a hover-based path is needed. While writing several in a row you do not want to leave the keyboard. Both exist, and **both enter the same function** — no half-working path such as "the mouse can select a range, the keyboard cannot".

| Key | Action | Action name |
|---|---|---|
| `j` / `k` | move the line focus | `row.next` / `row.prev` |
| `shift+j` / `shift+k` | grow the selection (same as a mouse drag) | `row.extendNext` / `row.extendPrev` |
| `c` | comment on the selection | `comment.start` |
| `Ctrl+Enter` | send | `comment.submit` |
| `Esc` | close an enlarged figure; otherwise cancel (outline, then draft, then rail, then selection) | `comment.cancel` |
| `l` | toggle line numbers | `lines.toggle` |
| `t` | the outline | `outline.toggle` |
| `z` | enlarge the first figure (a diagram, or an image shown smaller than its own size or taller than the window) on the focused line | `figure.zoom` |

The assignment is provisional and will be revisited as a whole. It is defined in one place: `packages/web/src/keys.ts`.

Arrow keys and `Enter` are deliberately unbound. Taking the arrows breaks page scrolling, which breaks reading. Add them with `--keymap`.

```bash
bun run packages/cli/src/cli.ts serve --keymap examples/keymap.json
```

```json
{
  "row.next": ["j", "down"],
  "comment.start": ["c", "i"],
  "lines.toggle": null
}
```

Each action lists its keys. Actions you do not name keep their defaults; `null` disables one. A broken JSON starts with the default keymap and logs a warning on the server, so a mistake in the config never makes the tool unusable.

Modifiers can be written in any order: `shift+ctrl+k` and `ctrl+shift+k` are the same binding. A modifier that is not one of `ctrl`, `meta`, `alt` or `shift` cannot match any key press, so the browser console names it rather than leaving the key quietly dead.

### Packages

One binary, five packages. The split is about which direction knowledge is allowed to flow, not about shipping units.

| Package | What it is |
|---|---|
| `@akapen/shared` | the contract: Valibot schemas for every payload, and the types derived from them |
| `@akapen/core` | line mapping and the comment store. Knows nothing about HTTP |
| `@akapen/server` | Hono routes over `Bun.serve`, plus the embedded assets |
| `@akapen/web` | the browser side, bundled by `bun build` |
| `@akapen/cli` | argument parsing and the subcommands (`serve`, `add`, `remove`, `restore`, `comments`, `reply`, `resolve`, `rounds`, `list`, `token`, `channel`) |

Everything points at `shared`, and nothing points back. `server` embeds `web`'s build output, which is the one edge that runs the other way; it stays acyclic because `web` never reaches for the server. A typed client generated from the routes (Hono's `hc`, tRPC) would close that loop — the browser would import the server to learn the shapes — and clients only get added over time. Putting the contract in `shared` keeps every client one hop from the same definition.

### The browser side is TypeScript too

`packages/web/` is bundled with `bun build` before being served, so the same `tsconfig` as the server (`@tsconfig/strictest` plus `ts-reset`) applies.

Both sides read the payloads through the same schemas rather than casting to a shared type. A cast holds only at compile time, and the two places that need it most are both run time: a request body arrives as unknown JSON, and akapen is left open while the file is edited, so a tab can outlive the server it was built against.

Schemas are Valibot, not Zod. The browser imports them, so what matters is that only the validators actually reached get bundled: checking the whole contract at run time cost 2.4KB gzipped on top of a 5.8KB `app.js`.

There is one output per entry, since `bun build --compile` embeds them by name.

| Output | Contents |
|---|---|
| `packages/web/dist/app.js` | 38KB |
| `packages/web/dist/mermaid.js` | 3.4MB, **fetched only when the document has a diagram** |
| `packages/web/dist/graphviz.js` | 0.8MB, likewise |
| `packages/web/dist/dbml.js` | 0.5MB, fetched only when a dbml document is open |

Bundling mermaid into `app.js` makes that 3.3MB, parsed on every load even with no diagram. `--splitting` emits a hundred-odd hash-named chunks, which does not fit embedding by name. Separate entries satisfy both.

### Figures, and where akapen differs from GitHub

Two fences are drawn rather than shown as code.

| Fence | Engine | GitHub |
|---|---|---|
| ` ```mermaid ` | mermaid | draws it too |
| ` ```dot `, ` ```graphviz ` | graphviz, compiled to wasm | **highlights it, does not draw it** |

The second row is a difference worth knowing before you rely on it. GitHub renders four things from a fence — mermaid, geoJSON, topoJSON and ASCII STL — and DOT is not among them, though Linguist knows the language well enough to colour it. So a document with a `dot` fence is a figure here and a code block there.

That is accepted rather than overlooked. DOT is what tooling already emits (`go mod graph`, `cargo tree`, profilers, ORM schema dumps), and mermaid's layout gives up on a graph of forty nodes long before graphviz does — neither of which GitHub's list changes. But a document written to be read in both places should stay on `mermaid`.

`dbml.js` is a parser, not an engine: it turns DBML into DOT and hands it to the graphviz above. It carries `@dbml/parse` alone; the same project's `@dbml/core` adds SQL importers and an antlr4 runtime and bundles to 15.7MB. A test holds the size, since nothing about the product would look any different with that in there.

Neither engine is bundled into `app.js`: a document with no figure in it fetches neither, and nothing is fetched from the network — the wasm is inlined into `graphviz.js` rather than loaded at run time, which is what keeps a private document private.

### The right rail

Comments do not go between the lines; they appear as bubbles in a rail on the right.

This is about continuity of reading, not looks. An interruption inline breaks the thread of what you were reading. The point is to skim and keep throwing feedback as you go, and a document cut into pieces makes that impossible.

- Bubbles line up with their anchor row; overlaps push down. All the alignment is absorbed by the rail, and no rows are inserted into the document.
- The mark on the document side is a thin line at the left of the anchor row. Neither height nor position changes.
- The input box is in the rail too. A form wedged into the document would interrupt it just the same.
- Bubble and document highlight track each other, both ways.
- Below 1200px the rail collapses. Per-row markers remain, and clicking one opens it.

Dimensions can be overridden with `--ak-rail-width`, `--ak-rail-gap` and `--ak-bubble-gap`.

### History

Rounds carry no comments over. Instead, what was raised before is kept in two places.

- **Unresolved comments from earlier rounds** appear at the end of the rail. With nothing carrying over, "gone from the screen" would otherwise read as "dealt with".
- The round selector at the top, or the `R001` tag on an older comment, **switches to that round's snapshot**. The document and the comments appear exactly as they were.

**A comment is never refused because the round moved or because an earlier round is on screen.** akapen is read while an agent keeps writing, so a round being cut under a screen, or going back to an earlier round to say something about it, is the normal way it is used. Refusing the comment there throws away a review somebody already wrote.

A comment is filed on the round its screen shows — the one opened from history, or the one a screen was still on when another screen cut the next. Its line numbers point into that round's `content.md`, so round number + `content.md` + line number still reproduces where it pointed. A screen left on an earlier round says so, and loading the current round is a click nobody is made to take before writing.

Resolving and replying work on comments from every round as well. Freezing them would leave no way to close an unresolved comment, and `akapen comments` would emit the same feedback forever.

### Rounds

A round is a frozen snapshot of the file contents. What you see is the current round's snapshot, not the live file, and comments attach to lines inside that snapshot.

A live change never swaps the document. It only says "the document changed N times", and moving on happens when a person presses "End this round", or an agent runs `akapen rounds cut`. An agent's intermediate save never cuts a round. A cut on a file that matches the current round's snapshot opens nothing and answers with that round, so two people pressing the button a moment apart end up on one round, not two. A press that lands while another cut is still in progress is refused instead, and its screen learns of the new round as any other screen does.

The same rule applies to the whole screen: **SSE (`/events`) is a notification channel, not a rendering channel.** All it carries is that the document changed. The document DOM is rebuilt only when a person cuts a round or opens history. A round cut by an agent with `akapen rounds cut` does not swap a screen that is already open: it shows that the round moved on, and the new round appears when the person clicks it or reloads. Adding or resolving a comment updates the rail and the per-row marks alone.

A screen replaced by a payload arriving from the server destroys the reading position, the focused input, an in-flight IME composition and the text selection, with nothing to do with what the person did.

The trade-off: what the agent fixed does not appear until the next round begins. Use mdserve alongside when you want to watch it change. crit makes the same call.

### Finding your own again

A document is registered by a session, and its URL follows from its path, so a session can ask for its own again.

```bash
akapen list --session "$CLAUDE_CODE_SESSION_ID"          # only what this session registered
akapen list --json --session "$CLAUDE_CODE_SESSION_ID"   # the same, with the session as `origin`
akapen add notes/design.md                               # the same URL as before
```

`--session` also takes the short id the table prints, as long as only one session starts with it; a prefix that more than one session starts with is refused, with the candidates. A value no registered document's session matches is answered as such ("no document registered with akapen serve belongs to a session matching …"), which is also what a session that has no documents any more looks like.

After `akapen token --rotate` the existing cookies are void, so a bare url answers 401 until you open a URL carrying the token once more (`akapen add` prints one). That is what rotating is for.

### The outline

The headings are shown as the tree they already describe, from a panel in the header. Everything it needs is on the blocks the document is drawn from: a heading is a block, its level is one of its flags, and where to go is its first line. Nothing is added to the payload and nothing is parsed twice.

It points at a line rather than at an anchor derived from the heading text, so two sections called `Open` are two rows that go to two places. Deriving an id from the text is what makes those collide everywhere else.

A heading inside a blockquote is left out: a quote is someone else's document copied in, so its sections are not this document's. One written inside a list item is left out too, and for a sharper reason — `- # Buried` is a heading to CommonMark, and taking it would make it a root with every real section after it hanging underneath, so the outline would be describing a structure the document does not have.

It goes down to `h3`, and `down to h6` at the foot of the panel opens the rest. A note whose headings are all deeper than that says so rather than showing an empty panel. A skipped level indents by one step and not by two: `# One` followed by `### Three` has no `## Two` for the space to stand for.

A panel and not a column of its own, because the columns are meant to be source, document and comments left to right ([#76](https://github.com/TakashiAihara/akapen/issues/76)). What a column gives away for free is where you are, so the panel works that out the moment it opens — the last heading at or above the line a jump lands on. That distance is written once, in `--ak-jump-offset`, and both the jump and the panel read it: any shorter on one side and the heading just jumped to would not be the one the panel calls current on the way back in.

### What the tab is called

The tab said `akapen` for every review, which is the one name that cannot tell two of them apart — and the way akapen is read is with several open at once, one note per tab. The document already carries something that names it: its first top-level heading. That is what the tab is called, with the brand after it, so the part that identifies the review survives a narrow tab and the part that says which tool it is falls off first. A document with no top-level heading is named by its file, not by the brand.

The name is taken from the rendered heading rather than the source line, so `# The **rail**` is a tab called `The rail`. A heading written under its text (`Title` over `=====`) is a top-level heading too, and is read the same way. One inside a quote or a list item is not: `> # Quoted` is something the document shows, not what it is called, and the outline leaves it out for the same reason. It follows the round on screen, history included, because the heading is part of the snapshot like everything else.

### Where comments are stored

The markdown file is never touched. A home from before this version keeps them in `~/.akapen/reviews/` until `akapen serve` renames it; while a one-document akapen from before is running it does not, and `reviews/` is the one to look in or back up. Once `comments/` exists it is the store; a `reviews/` beside it holds only what an akapen from before wrote after the rename (serve says so on start), so back up both.

```text
~/.akapen/comments/<basename>-<hash>/
  review.json          # round metadata and the current round number
  rounds/
    001/content.md     # the frozen document
    001/comments.json  # comments anchored to lines in 001
    002/content.md
    002/comments.json
~/.akapen/documents.json # what akapen serve has registered; only the server writes it
~/.akapen/token        # the shared secret, mode 0600
```

`~/.akapen/instances/` holds what a one-document akapen of an earlier version left. Nothing writes it now; `akapen serve` only reads it, to refuse a file such a process still serves and to hold back the move from `reviews/` while one runs.

`AKAPEN_HOME` replaces `~/.akapen` (the tests use it to avoid touching the real store). `AKAPEN_SETTLE_MS` replaces the 50ms gap between the two reads that decide the file has stopped moving; the test that asserts a moving file is refused hands over a long one, because at 50ms the assertion rested on its writer outrunning that gap and lost the race on CI ([#135](https://github.com/TakashiAihara/akapen/issues/135)).

## Checks

```bash
bun run typecheck                  # types
bun run test                       # line mapping and round invariants (vitest)
bun run test:e2e                   # regressions in a real browser (playwright)
bun run sweep <dir>                # block splitting across every markdown file in a directory
bun run scripts/smoke-binary.ts    # build the single binary and check the embedded assets
```

There are two layers, and they sit in different places for a reason.

- `packages/<name>/tests/` — what one package promises. `core` covers line mapping and the storage layer: when these break, the line you want is missing from the screen, or a frozen document disappears. `server` covers the HTTP surface, where unknown JSON becomes a stored comment; it starts akapen as a process rather than importing it, because the assets are embedded through Bun's import attributes and because that is the path the binary takes.
- `tests/e2e/` — a real browser, driving the whole product, so it belongs to no single package and stays at the root. Focus, IME composition, the text selection and re-rendering are only visible in real DOM behaviour. None of those bugs were caught by the storage-layer tests.

E2E starts a server, a markdown file and a store per test (`tests/e2e/fixtures.ts`). Sharing one mixes comments between tests.

`install.sh` and the GitHub Actions workflows are checked in CI. To run them locally, use docker.

```bash
docker run --rm -v "$PWD:/mnt" koalaman/shellcheck:stable install.sh
docker run --rm -v "$PWD:/repo" --workdir /repo rhysd/actionlint:latest -color
```

Across all 152 notes in a vault, no line was dropped or duplicated (24164 blocks).

## Not done yet

- Starting the agent from akapen. The channel pushes comments into a session that is already running; nothing like crit's `agent_cmd` starts one.

## Licence

MIT. See `LICENSE`.

The binary bundles third-party software under its own licences, among them Graphviz (EPL-2.0, compiled to WebAssembly by `@hpcc-js/wasm-graphviz`) and Mermaid. Every release carries their notices as `THIRD-PARTY-NOTICES.txt` next to the binaries; `bun scripts/third-party-notices.ts` prints the same file from a checkout.
