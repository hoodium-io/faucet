#!/usr/bin/env bash
# ==============================================================================
# Local Redis for the faucet — start / stop / status / shell
# ==============================================================================
# The backend refuses to start without Redis (its startup preflight exits with
# "redis : UNREACHABLE"), but a local dev machine should NOT keep a container
# running 24/7 — it holds memory for a service you only need while testing.
#
# Two modes, pick by how you want the lifetime tied:
#
#   ./scripts/local-redis.sh shell   # RECOMMENDED locally: runs in the FOREGROUND.
#                                    # Closing the terminal (or Ctrl-C) STOPS Redis.
#   ./scripts/local-redis.sh start   # Detached: keeps running after the shell exits.
#                                    # Use `stop` when you are done.
#
# `shell` is the right choice for a machine you develop on: the container lives
# exactly as long as the terminal session that started it. `start`/`stop` exist for
# when you want it in the background (e.g. running the backend from another terminal).
#
#   ./scripts/local-redis.sh stop    # stop, frees memory immediately
#   ./scripts/local-redis.sh status  # is it up, and is the data dir there?
#   ./scripts/local-redis.sh reset   # stop + delete container AND data (fresh cooldowns)
#
# Either way the container has `--restart no`, so it never survives a reboot.
#
# Production does NOT use this script: docker-compose.yml runs Redis with a named
# volume and a restart policy, which is the right model for a long-lived server.
set -euo pipefail

NAME="faucet-redis"
VOLUME="faucet-redis-data"
PORT="6379"

info() { printf '  %s\n' "$1"; }
fail() { printf '\033[1;31mERROR:\033[0m %s\n' "$1" >&2; exit 1; }

# This script drives Docker; it deliberately does not install it. Check first so a
# fresh machine gets an actionable message instead of "docker: command not found".
require_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    fail "docker is not installed.

  Install it, then re-run:
    # Debian / Ubuntu
    sudo apt-get update && sudo apt-get install -y docker.io
    sudo systemctl enable --now docker
    sudo usermod -aG docker \"\$USER\" && newgrp docker

  Verify: docker --version"
  fi

  if ! docker info >/dev/null 2>&1; then
    fail "docker is installed but the daemon is not reachable.

  Start it, or fix permissions:
    sudo systemctl start docker
    sudo usermod -aG docker \"\$USER\"   # then log out and back in"
  fi
}

exists() { docker inspect "$NAME" >/dev/null 2>&1; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" = "true" ]; }

cmd_start() {
  if running; then
    info "$NAME is already running on :$PORT"
    return 0
  fi

  if exists; then
    docker start "$NAME" >/dev/null
    info "started existing container $NAME"
  else
    docker run -d --name "$NAME" \
      --restart no \
      -p "$PORT:6379" \
      -v "$VOLUME:/data" \
      redis:7-alpine redis-server --appendonly yes >/dev/null
    info "created and started $NAME on :$PORT (appendonly yes, named volume $VOLUME)"
  fi

  # Wait for it to actually answer, so the caller is not racing the socket.
  for _ in $(seq 1 20); do
    if docker exec "$NAME" redis-cli ping 2>/dev/null | grep -q PONG; then
      info "redis is up (PONG)"
      return 0
    fi
    sleep 0.25
  done

  fail "$NAME started but did not answer PING — check 'docker logs $NAME'"
}

# Runs Redis in the FOREGROUND for the lifetime of this terminal.
#
# `start` uses `docker run -d`, which detaches the container from the shell and
# hands it to the Docker daemon — so it keeps running after you close the terminal.
# That is not what you want on a dev machine you only use while testing.
#
# This mode makes the terminal own the container's lifetime:
#   - the container is started normally (so `docker exec`, ports, volume all work)
#   - this shell then blocks, holding the terminal open
#   - on EXIT / INT (Ctrl-C) / TERM / HUP (terminal closed) the container is stopped
#
# The trap is what ties the two together. A HUP is what the shell receives when its
# terminal window closes, so closing the terminal stops Redis too.
cmd_shell() {
  cmd_start

  # Stop Redis when this shell goes away. TERM/INT/HUP each run the handler once;
  # the handler then clears the traps so the EXIT that follows does not run it a
  # second time (which produced a doubled "terminal closing" message).
  cleanup() {
    trap - EXIT INT TERM HUP
    printf '\n'
    info "terminal closing — stopping $NAME"
    docker stop "$NAME" >/dev/null 2>&1 || true
    info "stopped (cooldowns kept in volume $VOLUME)"
  }
  trap cleanup EXIT INT TERM HUP

  printf '\n'
  info "Redis is running and attached to THIS terminal."
  info "Close the terminal or press Ctrl-C to stop it."
  info "From another terminal, the backend can use redis://127.0.0.1:$PORT"
  printf '\n'

  # Block for as long as the container lives. If Redis exits on its own, this
  # returns and the EXIT trap cleans up as well.
  while running; do
    sleep 2
  done
}

cmd_stop() {
  if ! exists; then
    info "no container named $NAME — nothing to stop"
    return 0
  fi
  if running; then
    docker stop "$NAME" >/dev/null
    info "stopped $NAME (memory freed; data kept in volume $VOLUME)"
  else
    info "$NAME is already stopped"
  fi
}

cmd_status() {
  if ! exists; then
    info "container $NAME does not exist — run: ./scripts/local-redis.sh start"
    return 0
  fi

  local state policy
  # `docker inspect` can briefly report the pre-transition state right after
  # start/stop, which made `status` claim "running" immediately after a stop.
  # Poll until the daemon agrees with itself (bounded).
  for _ in $(seq 1 20); do
    state="$(docker inspect -f '{{.State.Status}}' "$NAME")"
    sleep 0.15
    local again
    again="$(docker inspect -f '{{.State.Status}}' "$NAME")"
    [ "$state" = "$again" ] && break
  done

  policy="$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$NAME")"
  info "state          : $state"
  info "restart policy : $policy (must stay 'no' locally — else it runs forever)"

  if [ "$state" = "running" ]; then
    info "ping           : $(docker exec "$NAME" redis-cli ping 2>&1)"
    info "appendonly     : $(docker exec "$NAME" redis-cli CONFIG GET appendonly | tail -1)"
    info "cooldown keys  : $(docker exec "$NAME" redis-cli --scan --pattern 'faucet:*' 2>/dev/null | wc -l)"
  fi
}

cmd_reset() {
  if exists; then docker rm -f "$NAME" >/dev/null; info "removed container $NAME"; fi
  if docker volume inspect "$VOLUME" >/dev/null 2>&1; then
    docker volume rm "$VOLUME" >/dev/null
    info "removed volume $VOLUME (all cooldowns cleared)"
  fi
  info "reset complete — next 'start' begins from empty"
}

case "${1:-}" in
  shell)  require_docker; cmd_shell ;;
  start)  require_docker; cmd_start ;;
  stop)   require_docker; cmd_stop ;;
  status) require_docker; cmd_status ;;
  reset)  require_docker; cmd_reset ;;
  *)
    sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
