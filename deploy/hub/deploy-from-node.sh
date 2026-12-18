#!/bin/sh
# Build the hub and node binaries here and deploy them over ssh to the hub CT as its "deploy"
# user (see proxmox-enable-node-deploy.sh). Needs an ssh host alias "hub" for that user.
#   deploy-from-node.sh          build with `make dist`, upload, update the hub
#   deploy-from-node.sh mint     print a 15 minute hub session cookie
set -eu
cd "$(dirname "$0")/../.."
if [ "${1:-}" = mint ]; then exec ssh -o BatchMode=yes hub sudo /usr/local/sbin/hub-mint; fi
make dist
ssh -o BatchMode=yes hub 'rm -rf ~/incoming/* && mkdir -p ~/incoming'
tar -C dist -cf - switchboard-hub-linux-amd64 downloads | ssh -o BatchMode=yes hub 'tar -x -C ~/incoming'
ssh -o BatchMode=yes hub sudo /usr/local/sbin/hub-deploy
