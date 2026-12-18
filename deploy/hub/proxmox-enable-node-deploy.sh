#!/bin/sh
# Run on the Proxmox host as root, once. Lets one node SSH into the hub CT as the unprivileged
# "deploy" user with passwordless sudo in that CT. Needs hub-deploy.sh and
# hub-mint.sh next to it.
#   ./proxmox-enable-node-deploy.sh --vmid 108 --node-ip 192.168.10.114 --pubkey-file node.pub
set -eu
die() { echo "error: $*" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
vmid= ip= pub=
while [ $# -gt 0 ]; do
  case $1 in
    --vmid) vmid=${2:?}; shift 2 ;;
    --node-ip) ip=${2:?}; shift 2 ;;
    --pubkey-file) pub=${2:?}; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done
[ "$(id -u)" -eq 0 ] || die "run as root"
case $vmid in ''|*[!0-9]*) die "--vmid N required" ;; esac
[ -n "$ip" ] && [ -f "$pub" ] || die "--node-ip and --pubkey-file required"
grep -q '^ssh-ed25519 ' "$pub" || die "pubkey must be ssh-ed25519"
fw=/etc/pve/firewall/$vmid.fw
[ -f "$fw" ] || die "no firewall file $fw"

pct exec "$vmid" -- sh -c 'apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server sudo >/dev/null'
pct exec "$vmid" -- sh -c 'id deploy >/dev/null 2>&1 || useradd -m -s /bin/bash deploy; passwd -l deploy >/dev/null; install -d -o deploy -g deploy -m 700 /home/deploy/.ssh /home/deploy/incoming'
pct push "$vmid" "$pub" /home/deploy/.ssh/authorized_keys --perms 0600 --user deploy --group deploy
pct push "$vmid" "$here/hub-deploy.sh" /usr/local/sbin/hub-deploy --perms 0750
pct push "$vmid" "$here/hub-mint.sh" /usr/local/sbin/hub-mint --perms 0750
pct exec "$vmid" -- sh -c 'printf "deploy ALL=(ALL) NOPASSWD: ALL\n" > /etc/sudoers.d/deploy; chmod 440 /etc/sudoers.d/deploy; visudo -c -q'
pct exec "$vmid" -- sh -c 'printf "PasswordAuthentication no\nPermitRootLogin no\nAllowUsers deploy\n" > /etc/ssh/sshd_config.d/deploy.conf; systemctl enable --now ssh >/dev/null 2>&1; systemctl restart ssh'
grep -q "dport 22 -source $ip" "$fw" || sed -i "/^\[RULES\]/a IN ACCEPT -p tcp -dport 22 -source $ip -log nolog # node deploy" "$fw"
echo "done: ssh deploy@<hub CT> from $ip"
