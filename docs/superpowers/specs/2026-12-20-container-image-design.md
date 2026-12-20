# Containerise the agents server

**Why** — The full stack should run from published images. The server is the last part without one.

## Design

Craig expects eval and the agents server to be protected endpoints inside one host or Kubernetes namespace, and asked for the easiest approach.

- The image runs the existing listener on Node 24 as a non-root user. Files are mounted at `/config` and secrets come from the environment.
- `AGENT_HOST` sets the listening address. The default stays on loopback and the image uses `0.0.0.0`.
- Configured Chthonios and publisher URLs may use plain HTTP. Model providers still need HTTPS or loopback.
- The workflow follows eval. A push to `main` tests and publishes `unstable` and a commit tag. Version and `latest` tags need a manual release.
- A smoke test runs one Event through the image to a stored result with a stub model.

**Corrected the same day** — The first image also carried `POST /secretary`. It was removed to restore the [event-only contract](../../architecture.md#the-contract), so no port is published.

## Approaches set aside

- **A list of hostnames trusted over HTTP.** One more setting, with little gain on a protected network.
- **Sharing Chthonios's network namespace.** Ties the containers together and still needs the listening address changed.
- **A TLS proxy.** Certificates to manage for private development traffic.

## Later

Server keys between services, a Compose file for the full stack, and concurrent assignments (3.3f.6).
