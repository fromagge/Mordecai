#!/bin/sh
# Prints a 15 minute hub session cookie (for the hub API). Installed to /usr/local/sbin/hub-mint;
# the deploy user runs it through sudo.
/opt/switchboard/switchboard-hub mint-session --config /etc/switchboard/hub.toml --ttl 15m --name diag 2>/dev/null | tail -1
