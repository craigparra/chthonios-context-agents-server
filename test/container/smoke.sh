#!/usr/bin/env bash
# Runs the image against a stub Chthonios and a stub model. No provider calls.
#   docker build -t agents-server:smoke . && test/container/smoke.sh agents-server:smoke
set -euo pipefail
image=${1:?Supply the image to test}
root=$(cd "$(dirname "$0")/../.." && pwd)
id=agents-smoke-$$
work=$(mktemp -d)
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then docker logs "$id" 2>&1 | tail -20 || true; fi
  docker rm -f "$id" "$id-stub" >/dev/null 2>&1 || true
  docker network rm "$id" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
wait_for() {
  for _ in $(seq 40); do
    if "${@:2}" 2>/dev/null | grep -q "$1"; then return 0; fi
    sleep 0.5
  done
  echo "Timed out waiting for $1" >&2
  return 1
}

cat > "$work/assignment.json" <<'JSON'
{ "base": "http://chthonios:8080/iac", "requests": "context-requests", "namespaces": ["ledger-demo"],
  "source": "urn:ledger-demo", "profile": "routine" }
JSON
cat > "$work/profiles.json" <<'JSON'
{ "routine": { "driver": "openai-compatible", "baseURL": "http://127.0.0.1:8080/v1",
  "model": "stub", "apiKeyEnv": "STUB_KEY" } }
JSON
cp "$root/deploy/config/kit-mcp.json" "$work/kit-mcp.json"
chmod 755 "$work"
chmod 644 "$work"/*

# The toolkit delivers with git, as the image's own user: git 2.32 or later, ssh, and a repository it can make and read.
docker run --rm --entrypoint sh "$image" -ec '
  [ "$(id -u)" != 0 ]
  set -- $(git --version | sed "s/[^0-9.]//g" | tr . " ")
  [ "$1" -gt 2 ] || { [ "$1" -eq 2 ] && [ "$2" -ge 32 ]; }
  ssh -V 2>/dev/null
  git init -q --bare /tmp/smoke.git
  git ls-remote /tmp/smoke.git'

docker network create "$id" >/dev/null
docker run -d --name "$id-stub" --network "$id" --network-alias chthonios \
  -v "$root/test:/app/test:ro" "$image" node test/container/stub.ts >/dev/null
wait_for Skill docker exec "$id-stub" node -e \
  "fetch('http://127.0.0.1:8080/iac/namespaces/context-kit/Skill/research').then(r => r.text()).then(console.log)"
docker run -d --name "$id" --network "$id" -p 127.0.0.1::19101 --health-interval=1s \
  --read-only --cap-drop ALL -v "$work:/config:ro" -v "$root/test:/app/test:ro" \
  -e AGENT_SENDER_TOKEN=smoke-sender -e STUB_KEY=smoke "$image" >/dev/null
# The provider must be HTTPS or loopback, so the stub model runs beside the server.
docker exec -d "$id" node test/container/stub.ts
url=http://$(docker port "$id" 19101/tcp)
wait_for '"ready"' curl -fsS "$url/health"
wait_for healthy docker inspect -f '{{.State.Health.Status}}' "$id"
[ "$(docker exec "$id" id -u)" != 0 ]

# Chthonios stores the request, then publishes it to the server.
docker exec "$id-stub" node test/container/event.ts > "$work/request.json"
docker exec -i "$id-stub" node -e "fetch('http://127.0.0.1:8080/iac/resources', { method: 'POST',
  body: require('fs').readFileSync(0) }).then(r => process.exit(r.ok ? 0 : 1))" < "$work/request.json"
post() {
  curl -sS -o /dev/null -w '%{http_code}' "$url/events" \
    -H "authorization: Bearer $1" -H 'content-type: application/json' -H 'ce-specversion: 1.0' -H 'ce-id: one' \
    -H 'ce-source: urn:ledger-demo' -H 'ce-type: org.chthonios.iac.v1.Event' -H 'ce-verb: create' \
    --data-binary "@$work/request.json"
}
[ "$(post wrong)" = 401 ]
[ "$(post smoke-sender)" = 202 ]
name=$(sed -n 's/.*"name":"\(request-[0-9a-f-]*\)".*/\1/p' "$work/request.json")
wait_for '"answer":"orderNumber"' docker exec "$id-stub" node -e \
  "fetch('http://127.0.0.1:8080/iac/namespaces/context-requests/Event/result-$name').then(r => r.text()).then(console.log)"
docker stop -t 10 "$id" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$id")" = 0 ]
echo 'Container smoke test passed'
