#!/usr/bin/env bash
# CC-1423: remove one stale rule from the shared dev Ingress. Requires kubectl,
# jq and the dev kubeconfig contexts below. No Services or Deployments change.
#
# From the repository root, preview the JSON Patch with read-only access:
#   bash k8s/remove-stale-climate-advisor-dev-host.sh
# Apply from an operator account with Ingress patch and web pod exec access:
#   bash k8s/remove-stale-climate-advisor-dev-host.sh --apply
set -euo pipefail

apply=false
context=dev-cluster-readonly
if [[ $# == 1 && $1 == --apply ]]; then
  apply=true
  context=dev-cluster
elif [[ $# == 1 && $1 == --help ]]; then
  echo "Usage: $0 [--apply]"
  echo "Preview the stale dev host removal. Use --apply to patch the shared Ingress."
  exit 0
elif [[ $# != 0 ]]; then
  echo "Usage: $0 [--apply]" >&2
  exit 2
fi

kube=(kubectl --context "$context" --namespace default)
host=climate-advisor.openearth.dev

check_internal_readiness() {
  "${kube[@]}" exec deployment/cc-web-deploy -c cc-web -- node --input-type=module -e '
    const base = process.env.CA_BASE_URL;
    if (base !== "http://climate-advisor-service-dev") throw Error("Unexpected CA_BASE_URL");
    const response = await fetch(base + "/ready", {
      redirect: "error", signal: AbortSignal.timeout(5000)
    });
    console.log(response.url, response.status);
    if (response.status !== 200) process.exit(1);
  '
}

find_host_rules() {
  "${kube[@]}" get ingress -o json | jq -ce --arg host "$host" '
    [.items[] as $ingress | ($ingress.spec.rules // []) | to_entries[]
     | select(.value.host == $host)
     | {name: $ingress.metadata.name, index: .key, rule: .value}]'
}

matches=$(find_host_rules)
if [[ "$matches" == "[]" ]]; then
  echo "No rule for $host. Nothing to remove."
  exit 0
fi

# Refuse duplicate hosts, additional paths or a repaired backend.
patch=$(jq -ce '
  if length != 1 then error("Multiple matching rules") else .[0] end
  | .rule.http.paths as $paths
  | if ($paths | length) != 1
      or ($paths[0].path != "/" and $paths[0].path != "/*")
      or $paths[0].backend.service != {name: "climate-advisor-dev", port: {number: 80}}
    then error("Unexpected path or backend") else . end
  | "/spec/rules/\(.index)" as $path
  | [{op: "test", path: $path, value: .rule}, {op: "remove", path: $path}]
' <<< "$matches")
name=$(jq -er '.[0].name' <<< "$matches")
existing=$("${kube[@]}" get service climate-advisor-dev --ignore-not-found -o name)
if [[ -n "$existing" ]]; then
  echo "The old backend Service now exists. Review the route." >&2
  exit 1
fi

echo "Proposed patch for $context default/ingress/$name"
jq . <<< "$patch"
if [[ "$apply" != true ]]; then exit 0; fi

check_internal_readiness

# The atomic test prevents deleting a different rule after a concurrent edit.
"${kube[@]}" patch ingress "$name" --type=json --patch "$patch"
remaining=$(find_host_rules)
if [[ "$remaining" != "[]" ]]; then
  echo "The rule for $host is still present." >&2
  exit 1
fi
check_internal_readiness
