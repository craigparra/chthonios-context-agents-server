#!/bin/sh
# Runs the isolated event publisher only. Keep its primer output and stores private.
set -eu
: "${AGENT_SENDER_TOKEN:?Export the same sender token to both processes}"
jar=${1:?Supply the absolute path to the deployment-all executable jar}
case "$jar" in /*) ;; *) echo 'Expected an absolute jar path' >&2; exit 2;; esac
umask 077
home=$(mktemp -d)
cd "$home"
echo "Chthonios publisher on port 18080. Private log in $home/publisher.log"
export LEDGER_SENDER="Bearer $AGENT_SENDER_TOKEN"
unset OPENCODE_API_KEY ANTHROPIC_API_KEY AGENT_SENDER_TOKEN
exec java -Xmx768m -XX:ActiveProcessorCount=4 -jar "$jar" \
  --spring.profiles.active=in-memory --chthonios.home="$home" \
  --server.address=127.0.0.1 --server.port=18080 \
  --management.server.address=127.0.0.1 --management.server.port=19091 \
  --spring.ldap.embedded.port=18389 \
  --chthonios.service.iac.knative.producer.source=urn:ledger-demo \
  --chthonios.service.iac.publication.mode=restricted \
  --chthonios.service.knative.connections.analyst.url=http://127.0.0.1:19101/events \
  '--chthonios.service.knative.connections.analyst.authorization=${LEDGER_SENDER}' \
  > publisher.log 2>&1
