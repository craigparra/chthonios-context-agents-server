# Run the agents server in a container

The image `chthonios/context-agents-server` runs the [event listener](triggered-analyst.md). It enacts [named tasks](named-tasks.md), or one configured assignment.

## Configure

Mount a directory at `/config` with two files. The container runs as user 1000, which must be able to read them.

| File | Contents |
| --- | --- |
| `assignment.json` | The [task settings](named-tasks.md#configure), or one [assignment](triggered-analyst.md#repeat-the-demonstration). Set `base` to Chthonios as the container reaches it, such as `http://chthonios:8080/iac`. Keep `port` at its default of 19101, which the health check uses. |
| `profiles.json` | The [model profiles](live-agents.md#configure-a-profile). Provider URLs need HTTPS. |
| `kit-mcp.json` | With task settings: the toolkit's MCP configuration. Its profile's `baseUrl` is Chthonios as the container reaches it. Set `cacheDir` to a writable folder, such as `/tmp/chthonios-mcp`. |

Supply secrets as environment variables.

| Variable | Needed |
| --- | --- |
| `AGENT_SENDER_TOKEN` | Always. Chthonios sends it with each Event. |
| The profile's `apiKeyEnv`, such as `OPENCODE_API_KEY` | Always |
| `CHTHONIOS_AUTHORIZATION`, `CHTHONIOS_PUBLISHER_AUTHORIZATION` | When Chthonios requires them |

## Deliver flows with git

A route may name the toolkit's tool `deliver_flow`, which commits a flow's package and pushes it with git. The image
holds git and ssh. The toolkit reads where to push from these variables, which the agent server hands to it by name
and never reads itself. The toolkit's [flow page](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/flow.md#deliver-a-flow) says
what each may hold.

| Variable | Means |
| --- | --- |
| `FLOW_DELIVER_REMOTE` | The repository: an absolute path in the container, or a URL git can push to. Without it, or when it is empty, nothing is delivered |
| `FLOW_DELIVER_SSH_KEY` | The path of a private key file, for an `ssh` remote |
| `FLOW_DELIVER_KNOWN_HOSTS` | The path of a known-hosts file, for an `ssh` remote |
| `FLOW_DELIVER_AUTHOR_NAME`, `FLOW_DELIVER_AUTHOR_EMAIL` | Who the commits are by |

- **Mount a key and a known-hosts file read-only,** readable by user 1000. Never put a key's contents in a variable, and never put a password or token in the remote's URL: the toolkit refuses one.
- **A repository mounted from the host must belong to user 1000 on Linux.** Git refuses a repository that another user owns.
- **Don't keep the repository in a folder that Docker Desktop shares from a Mac.** On the demo stack, git there read a sound file as corrupt now and then, and a delivery failed at `fetch` or `push` with nothing wrong in the repository. Asking again mends it. Use a volume, or a remote over ssh or https.
- **The toolkit works in the system's temporary folder.** A container with a read-only root needs a writable `/tmp`.
- **Give the route a `timeout`.** A delivery emits first, which can take minutes. See [named tasks](named-tasks.md).

Of the agent server's own settings, the toolkit's process gets `PATH`, `HOME`, `CHTHONIOS_MCP_CONFIG`, `CHTHONIOS_AUTHORIZATION` and these variables, besides the few a child process always inherits, such as `USER` and `TERM`. It gets no model key and no sender token.

Run the container with an init process, as `init: true` does in Compose, so a git process that outlives a stopped delivery is reaped.

## Judge bodies here

A route may name the toolkit's tool `choose_body`, which runs code that a model wrote, to judge it. It needs the tools of the
package's language, and the published image holds none. `judge/build.sh` adds them to an image, for the languages you name:

```sh
docker build -t agents-server:plain .
judge/build.sh agents-server:plain agents-server:judge py js      # any of py, js, java and rs
```

The image says in `FLOW_JUDGE_IMAGES` which images' tools it has. A package of any other language or version is an error,
and isn't judged.

Measured on a Mac, for one small body and its 23 to 25 breaks. The first judgement in a language with something to
install needs the network, for npm, Maven Central or crates.io.

| Language | Adds to the image | Judges a right body in | Memory at its peak |
| --- | --- | --- | --- |
| Python and JavaScript, together | 240 MB | 3 seconds or less | Not measured |
| Java | 490 MB | 15 seconds, and 27 for the first judgement | 510 MB |
| Rust | 950 MB | 23 seconds | 1.6 GB |

**The judge isn't contained.** A body runs in this container as its user. Its commands are given `PATH`, `HOME` and nothing
else of the environment, and what the model is told forbids files, connections and processes. Nothing makes a breach
impossible: code that sets out to can read what this user can, the keys of this container's processes among them. Add the
tools only where you accept that.

## Run

With Chthonios on the Docker network `context` and the variables exported, run

```sh
docker run -d --name agents --network context \
  -v "$PWD/config:/config:ro" \
  -e AGENT_SENDER_TOKEN -e OPENCODE_API_KEY \
  chthonios/context-agents-server:unstable
docker inspect -f '{{.State.Health.Status}}' agents
docker logs agents
```

Point the Chthonios event connection at `http://agents:19101/events`. With task settings, the agent server reads the routes and loads each skill when a request comes. It runs the toolkit's MCP server inside the container, as a child process, to call the routes' tools. The image holds the toolkit, so no tool is fetched at run time. With one assignment, it loads the persona and skill at startup and exits if Chthonios is unavailable or a release is missing, so use a restart policy.

To run it with Chthonios and eval, use the [Compose stack](../deploy/README.md).

## Network

**Do not publish a port.** Only Chthonios sends to this server, and [clients never connect to it](architecture.md#the-contract). Keep it and eval on a private network inside one host or Kubernetes namespace, with no ingress.

The server accepts plain HTTP for the Chthonios and publisher URLs you configure, so their credentials cross that network unencrypted. Use HTTPS if the traffic leaves it.

`/events` needs the sender token. `/health` is open and serves the container's own health check. Outside the image the listener stays on `127.0.0.1` unless `AGENT_HOST` is set.

## Image tags

The [workflow](../.github/workflows/publish-image.yml) publishes AMD64 and ARM64 images.

| Tag | Published |
| --- | --- |
| `unstable`, `sha-<commit>` | On a push to `main` that changes the image or its tests |
| The package version, `latest` | By running the workflow by hand with `release` selected, once `package.json` has a release version |

## Test the image

This runs an Event through to a stored finding against a stub Chthonios and a stub model. It makes no provider calls.

```sh
docker build -t agents-server:smoke .
test/container/smoke.sh agents-server:smoke
```
