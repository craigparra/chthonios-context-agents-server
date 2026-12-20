# Run the agents server in a container

The image `chthonios/context-agents-server` runs the [event listener and the secretary](live-agents.md). One container handles one configured assignment.

## Configure

Mount a directory at `/config` with two files. The container runs as user 1000, which must be able to read them.

| File | Contents |
| --- | --- |
| `assignment.json` | The [assignment](triggered-analyst.md#repeat-the-demonstration). Set `base` to Chthonios as the container reaches it, such as `http://chthonios:8080/iac`. Keep `port` at its default of 19101, which the health check uses. |
| `profiles.json` | The [model profiles](live-agents.md#configure-a-profile). Provider URLs need HTTPS. |

Supply secrets as environment variables.

| Variable | Needed |
| --- | --- |
| `AGENT_SENDER_TOKEN` | Always. Chthonios sends it with each Event. |
| The profile's `apiKeyEnv`, such as `OPENCODE_API_KEY` | Always |
| `SECRETARY_TOKEN` | For the secretary, unless the assignment sets `directory` |
| `CHTHONIOS_AUTHORIZATION`, `CHTHONIOS_SPEAKER_AUTHORIZATION`, `CHTHONIOS_PUBLISHER_AUTHORIZATION` | When Chthonios requires them |

## Run

With Chthonios on the Docker network `context` and the variables exported, run

```sh
docker run -d --name agents --network context -p 127.0.0.1:19101:19101 \
  -v "$PWD/config:/config:ro" \
  -e AGENT_SENDER_TOKEN -e SECRETARY_TOKEN -e OPENCODE_API_KEY \
  chthonios/context-agents-server:unstable
curl -fsS http://127.0.0.1:19101/health
```

Publish Events to `http://agents:19101/events`. From the host, the secretary CLI works unchanged against the published port. The server loads its persona and skill at startup and exits if Chthonios is unavailable or a release is missing. Use a restart policy when starting both together.

## Network

Keep this server and eval on a private network inside one host or Kubernetes namespace. The server accepts plain HTTP for the Chthonios, publisher and directory URLs you configure, so their credentials cross that network unencrypted. Use HTTPS if the traffic leaves it.

`/events` and `/secretary` need their bearer tokens. `/health` is open. Outside the image the listener stays on `127.0.0.1` unless `AGENT_HOST` is set.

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
