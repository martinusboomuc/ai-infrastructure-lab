# Which ports of the VMs answer on the local network. Runs on pve01, which is on that network and is
# not in the rules of ../firewall.tf. Only opens a connection and closes it.
for target in \
  k8s-01:192.168.1.183:"22 80 443 6443 9100 10250 30080 30082 30083 30084 30085 30086" \
  docker-01:192.168.1.115:"22 5000 8080 9100" \
  monitoring-01:192.168.1.136:"22 3000 9090 9091 9100"; do
  IFS=: read -r name address ports <<< "$target"
  for port in $ports; do
    if timeout 2 bash -c "exec 3<>/dev/tcp/$address/$port" 2>/dev/null; then
      echo "$name $port open"
    else
      echo "$name $port closed"
    fi
  done
done
