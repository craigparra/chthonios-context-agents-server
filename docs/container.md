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
