#!/usr/bin/env bash
# Local stand-in for the deployed web environment (k8s/cc-web-deploy.yml, k8s/cc-db-deploy.yml).
#
#   stack.sh env                      write the container env file (once)
#   stack.sh db-up                    PostgreSQL 15, 1 CPU, 1024 MiB, loaded from $PERF_HOME/fixture.sql
#   stack.sh db-reset                 drop and reload the fixture
#   stack.sh web-up <slot> <image> [docker run args...]
#                                     web container with the deployment's limits: 1 CPU, 2 GiB
#   stack.sh web-down <slot>
#   stack.sh mem <slot>               one memory sample as JSON
#   stack.sh url <slot>               plain HTTP address
#   stack.sh url-tls <slot>           HTTPS + HTTP/2 address (the app's NEXTAUTH_URL)
#
# Slots a, b, c, d listen on http://localhost:3200..3203 and on https://localhost:3300..3303
# (HTTP/2, self-signed certificate) through an nginx proxy that stands in for the ingress
# controller (HTTP/1.1 keep-alive upstream, no gzip, as ingress-nginx defaults). Browsers
# reach the deployed app over HTTPS and HTTP/2, so page measurements use the 33xx ports;
# server timings from Node use the plain 32xx ports. The containers sit on a Docker network without internet access, so the build's
# monitoring and analytics clients cannot reach their real back ends from a test run.
#
# MEMORY=1g stack.sh web-up ...       the test environment's limit (k8s/test/cc-test-web-deploy.yml)
# WEB_CMD="node ..." stack.sh web-up  replace the image's start command
set -euo pipefail

PERF_HOME="${PERF_HOME:-$HOME/.cache/citycatalyst-perf2}"
NET=ccperf
EDGE=ccperf-edge
ENV_FILE="$PERF_HOME/web.env"
mkdir -p "$PERF_HOME"

port_of() {
  case "$1" in
    a) echo 3200 ;; b) echo 3201 ;; c) echo 3202 ;; d) echo 3203 ;;
    *) echo "unknown slot $1" >&2; exit 2 ;;
  esac
}

ensure_tls() {
  mkdir -p "$PERF_HOME/tls"
  if [ ! -f "$PERF_HOME/tls/cert.pem" ]; then
    openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=localhost" \
      -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
      -keyout "$PERF_HOME/tls/key.pem" -out "$PERF_HOME/tls/cert.pem" 2>/dev/null
    chmod 644 "$PERF_HOME/tls/key.pem" "$PERF_HOME/tls/cert.pem"
  fi
}

ensure_net() {
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal "$NET" >/dev/null
  docker network inspect "$EDGE" >/dev/null 2>&1 || docker network create "$EDGE" >/dev/null
}

write_env() {
  local key
  key="$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 2>/dev/null | awk '{printf "%s\\n", $0}')"
  {
    cat <<EOF
DATABASE_USER=citycatalyst
DATABASE_PASSWORD=$(openssl rand -hex 16)
NEXTAUTH_SECRET=$(openssl rand -base64 32)
VERIFICATION_TOKEN_SECRET=$(openssl rand -hex 32)
RESET_TOKEN_SECRET=$(openssl rand -base64 32)
NODE_ENV=production
PORT=3000
DATABASE_HOST=ccperf-db
DATABASE_NAME=citycatalyst
DATABASE_USE_SSL=false
SMTP_FROM_EMAIL=citycatalyst@example.invalid
SMTP_HOST=127.0.0.1
SMTP_PORT=9
GLOBAL_API_URL=http://127.0.0.1:9
HIAP_API_URL=http://127.0.0.1:9
HIAP_MEED_API_URL=http://127.0.0.1:9
CA_BASE_URL=http://127.0.0.1:9
NEXT_PUBLIC_OPENCLIMATE_API_URL=http://127.0.0.1:9
OPENCLIMATE_API_URL=http://127.0.0.1:9
NEXT_PUBLIC_CC_CCRA_REPLIT_URL=http://127.0.0.1:9
CDP_MODE=test
CHAT_PROVIDER=openai
OPEN_AI_MODEL=gpt-4o-mini
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-local-not-a-key
NEXT_PUBLIC_FEATURE_FLAGS=ENTERPRISE_MODE,ACCOUNT_SETTINGS_ENABLED,OAUTH_ENABLED,ANALYTICS_ENABLED,JN_ENABLED,CA_SERVICE_INTEGRATION,CONCEPT_NOTE_BUILDER,STATIONARY_ENERGY_AGENTIC,HIGHLIGHT_ENABLED,NUMERICAL_FORMATS,HIAP_BR_DEMO
NEXT_PUBLIC_POSTHOG_KEY=phc_local_not_a_key
NEXT_PUBLIC_POSTHOG_HOST=http://127.0.0.1:9
NEXT_PUBLIC_HIGHLIGHT_PROJECT_ID=localperf
NEXT_PUBLIC_DEPLOYMENT_ENV=development
NEXT_PUBLIC_SUPPORT_EMAILS=info@example.invalid
CC_CRON_JOB_API_KEY=local-cron-key
CC_SERVICE_API_KEY=local-service-key
WEBHOOK_SECRET_ENCRYPTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
OAUTH_SIGNING_KEY=$key
PLAYWRIGHT_TEST=1
EOF
  } >"$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "wrote $ENV_FILE"
}

db_password() { grep '^DATABASE_PASSWORD=' "$ENV_FILE" | cut -d= -f2-; }

db_up() {
  ensure_net
  docker rm -f ccperf-db >/dev/null 2>&1 || true
  docker run -d --name ccperf-db --network "$NET" --cpus=1 --memory=1024m \
    -e POSTGRES_USER=citycatalyst -e POSTGRES_PASSWORD="$(db_password)" -e POSTGRES_DB=citycatalyst \
    postgres:15 >/dev/null
  for _ in $(seq 1 60); do
    docker exec ccperf-db pg_isready -U citycatalyst -q 2>/dev/null && break
    sleep 1
  done
  sleep 3
  db_load
}

db_load() {
  docker exec -i ccperf-db psql -q -U citycatalyst -d citycatalyst <"$PERF_HOME/fixture.sql" >/dev/null
  docker exec ccperf-db psql -q -U citycatalyst -d citycatalyst -c 'ANALYZE'
}

db_reset() {
  docker exec ccperf-db psql -q -U citycatalyst -d postgres \
    -c 'DROP DATABASE IF EXISTS citycatalyst WITH (FORCE)' -c 'CREATE DATABASE citycatalyst'
  db_load
}

# The proxy lists only the slots that are running, so nginx never waits on a missing upstream.
proxy_sync() {
  ensure_net
  ensure_tls
  local conf="$PERF_HOME/nginx.conf" slot
  {
    cat <<'EOF'
worker_processes 2;
events { worker_connections 2048; }
http {
  access_log off;
  gzip off;
  client_max_body_size 25m;
  proxy_http_version 1.1;
  proxy_set_header Connection "";
  proxy_set_header Host $http_host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 300s;
  ssl_certificate /tls/cert.pem;
  ssl_certificate_key /tls/key.pem;
  http2 on;
EOF
    for slot in a b c d; do
      if docker ps --format '{{.Names}}' | grep -qx "ccperf-web-$slot"; then
        echo "  upstream web_$slot { server ccperf-web-$slot:3000; keepalive 64; }"
        echo "  server { listen $(port_of "$slot"); listen $(($(port_of "$slot") + 100)) ssl; location / { proxy_pass http://web_$slot; } }"
      fi
    done
    echo "}"
  } >"$conf"
  if docker ps --format '{{.Names}}' | grep -qx ccperf-proxy; then
    docker exec ccperf-proxy nginx -s reload >/dev/null 2>&1
  else
    docker rm -f ccperf-proxy >/dev/null 2>&1 || true
    docker run -d --name ccperf-proxy --network "$EDGE" \
      -p 127.0.0.1:3200-3203:3200-3203 -p 127.0.0.1:3300-3303:3300-3303 \
      -v "$conf:/etc/nginx/nginx.conf:ro" -v "$PERF_HOME/tls:/tls:ro" nginx:1.27-alpine >/dev/null
    docker network connect "$NET" ccperf-proxy
    docker exec ccperf-proxy nginx -s reload >/dev/null 2>&1 || true
  fi
}

web_up() {
  local slot="$1" image="$2"
  shift 2
  local port
  port="$(port_of "$slot")"
  # As deployed: the app's public address is HTTPS, so next-auth uses its secure cookie names.
  local public="https://localhost:$((port + 100))"
  ensure_net
  docker rm -f "ccperf-web-$slot" >/dev/null 2>&1 || true
  local mem="${MEMORY:-2g}"
  docker run -d --name "ccperf-web-$slot" --network "$NET" \
    --cpus="${CPUS:-1}" --memory="$mem" --memory-swap="$mem" \
    --env-file "$ENV_FILE" \
    -e NEXTAUTH_URL="$public" -e HOST="$public" \
    -e NEXT_PUBLIC_APP_URL="$public" -e NEXT_PUBLIC_API_URL="$public" \
    -e ALLOWED_ORIGINS="$public" \
    "$@" "$image" ${WEB_CMD:-} >/dev/null
  proxy_sync
  # Same path as the deployment's startupProbe.
  local start_ns now_ns
  start_ns="$(date -d "$(docker inspect -f '{{.State.StartedAt}}' "ccperf-web-$slot")" +%s%N)"
  for _ in $(seq 1 600); do
    if curl -fsS -o /dev/null "http://localhost:$port/api/v1/check/liveness/" 2>/dev/null; then
      now_ns="$(date +%s%N)"
      echo "{\"slot\":\"$slot\",\"image\":\"$image\",\"readyMs\":$(((now_ns - start_ns) / 1000000))}"
      return 0
    fi
    sleep 0.1
  done
  echo "web $slot did not become ready" >&2
  docker logs --tail 40 "ccperf-web-$slot" >&2
  return 1
}

web_down() {
  docker rm -f "ccperf-web-$1" >/dev/null 2>&1 || true
  proxy_sync
}

# heldMiB (anonymous + kernel memory) is what the pod cannot give back; compare builds on it.
# workingSetMiB is what the kubelet compares with the memory limit: usage minus inactive
# file pages. It also counts active file pages such as the Node binary (about 65 MiB),
# which the kernel charges to whichever container on the host touched them first, so on
# one machine it moves by that much between runs for reasons unrelated to the build.
mem() {
  docker exec "ccperf-web-$1" sh -c '
    cur=$(cat /sys/fs/cgroup/memory.current); peak=$(cat /sys/fs/cgroup/memory.peak)
    anon=$(awk "\$1==\"anon\"{print \$2}" /sys/fs/cgroup/memory.stat)
    file=$(awk "\$1==\"file\"{print \$2}" /sys/fs/cgroup/memory.stat)
    inact=$(awk "\$1==\"inactive_file\"{print \$2}" /sys/fs/cgroup/memory.stat)
    kern=$(awk "\$1==\"kernel\"{print \$2}" /sys/fs/cgroup/memory.stat)
    rss=0; procs=0
    for s in /proc/[0-9]*/status; do
      r=$(awk "\$1==\"VmRSS:\"{print \$2}" "$s" 2>/dev/null); [ -n "$r" ] && rss=$((rss + r)) && procs=$((procs + 1))
    done
    echo "{\"heldMiB\":$(((anon + kern) / 1048576)),\"currentMiB\":$((cur / 1048576)),\"peakMiB\":$((peak / 1048576)),\"workingSetMiB\":$(((cur - inact) / 1048576)),\"anonMiB\":$((anon / 1048576)),\"fileMiB\":$((file / 1048576)),\"kernelMiB\":$((kern / 1048576)),\"processRssMiB\":$((rss / 1024)),\"processes\":$procs}"
  '
}

case "${1:-}" in
  env) write_env ;;
  db-up) db_up ;;
  db-reset) db_reset ;;
  proxy) proxy_sync ;;
  web-up) shift; web_up "$@" ;;
  web-down) web_down "$2" ;;
  mem) mem "$2" ;;
  url) echo "http://localhost:$(port_of "$2")" ;;
  url-tls) echo "https://localhost:$(($(port_of "$2") + 100))" ;;
  *) sed -n '2,20p' "$0"; exit 2 ;;
esac
