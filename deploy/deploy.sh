#!/usr/bin/env bash
# Builds the table and puts the new version on your server.
# Run it on your own computer:  ./deploy/deploy.sh you@your-server
set -euo pipefail

server=${1:?"Usage: ./deploy/deploy.sh you@your-server"}
cd "$(dirname "$0")/.."

case $(ssh "$server" uname -m) in
  x86_64)  arch=amd64 ;;
  aarch64) arch=arm64 ;;
  *) echo "I don't know how to build for this server." >&2; exit 1 ;;
esac

npm ci
npm run build
go test .
built=$(mktemp)
trap 'rm -f "$built"' EXIT
GOOS=linux GOARCH=$arch CGO_ENABLED=0 go build -o "$built" .

scp -q "$built" "$server:dnd-table.new"
# Restarting saves the game first. Open browsers reconnect by themselves.
ssh -t "$server" 'sudo install -D -m 755 dnd-table.new /opt/dnd-table/dnd-table \
  && rm dnd-table.new && sudo systemctl restart dnd-table \
  && sleep 1 && systemctl is-active dnd-table'
