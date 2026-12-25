# The VMs admit the VPN and each other, and nothing else from the local network
# (docs/decisions/0021-vm-firewall-on-proxmox.md). Traffic that arrives through Tailscale is inside
# WireGuard when it crosses this firewall, so it only needs the one UDP port.
#
# These rules do nothing until the firewall is on for the whole host, which is done once, by hand
# (README.md, "Firewall").

locals {
  # The addresses the VMs have on the local network, the same ones monitoring/prometheus.yml uses.
  lan = {
    k8s-01        = "192.168.1.183"
    docker-01     = "192.168.1.115"
    monitoring-01 = "192.168.1.136"
  }

  # What each VM serves to another: from which one, on which TCP ports, and what for.
  internal = {
    k8s-01 = [
      { from = "monitoring-01", ports = "9100,30080,30082,30083", why = "Prometheus: node, cluster, Argo CD, Azure" },
    ]
    docker-01 = [
      { from = "monitoring-01", ports = "9100,8080,9187", why = "Prometheus: node, cAdvisor, PostgreSQL" },
      { from = "k8s-01", ports = "5000", why = "MLflow, for Nexus and the BankML jobs" },
    ]
    monitoring-01 = [
      { from = "k8s-01", ports = "3000,9090,9091", why = "Grafana and Prometheus for Nexus, Pushgateway for the jobs" },
      { from = "docker-01", ports = "9091", why = "Pushgateway, for the MLflow backup" },
    ]
  }
}

resource "proxmox_virtual_environment_firewall_rules" "vm" {
  for_each = proxmox_virtual_environment_vm.this

  node_name = each.value.node_name
  vm_id     = each.value.vm_id

  rule {
    type    = "in"
    action  = "ACCEPT"
    proto   = "udp"
    dport   = "41641"
    comment = "Tailscale"
  }

  dynamic "rule" {
    for_each = local.internal[each.key]
    content {
      type    = "in"
      action  = "ACCEPT"
      proto   = "tcp"
      source  = local.lan[rule.value.from]
      dport   = rule.value.ports
      comment = rule.value.why
    }
  }
}

resource "proxmox_virtual_environment_firewall_options" "vm" {
  for_each = proxmox_virtual_environment_vm.this

  # After the rules, so that a VM never drops traffic before it knows what to admit.
  depends_on = [proxmox_virtual_environment_firewall_rules.vm]

  node_name = each.value.node_name
  vm_id     = each.value.vm_id

  enabled       = true
  input_policy  = "DROP"
  output_policy = "ACCEPT"
  dhcp          = true
  ndp           = true
  radv          = false
}
