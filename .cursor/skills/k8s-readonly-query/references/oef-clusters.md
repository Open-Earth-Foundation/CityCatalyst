# OEF Cluster Notes (Readonly Query Skill)

Context names referenced by this repository (local kubeconfig availability is not guaranteed):

- `dev-cluster`
- `prod-cluster`
- `dev-cluster-readonly`
- `prod-cluster-readonly`

Reference cluster ARNs from the user-provided notes (not verified against live AWS/EKS state):

- Dev: `arn:aws:eks:us-east-1:004557241454:cluster/EKSE2753513-2271b64cd48c4f15ab0241929df9572c`
- Prod: `arn:aws:eks:us-east-1:993253388624:cluster/EKSE2753513-964d78ea2abb4c44b3467dd80995983a`

Mandatory operating rules for this skill:

- Do not switch contexts with `kubectl config use-context`.
- Pass the desired context explicitly via `--context`.
- Keep all checks read-only.
- Use only readonly aliases (`dev-cluster-readonly`, `prod-cluster-readonly`) for this workflow.
- If a readonly alias is unavailable, stop instead of falling back to a writable/admin context.

## Verification limits and access setup

Aliases and ARNs do not provision access or prove that a context uses a readonly
identity. See [`k8s/access/README.md`](../../../../k8s/access/README.md) for the
separate identity/access-entry and RBAC setup. The repository-managed definitions,
[`dev RBAC`](../../../../k8s/access/k8s-readonly-audit-dev.yaml) and
[`prod RBAC`](../../../../k8s/access/k8s-readonly-audit-prod.yaml), grant `get`,
`list`, and `watch` for listed resources, without Secret reads or write grants.
Their presence here does not establish that they are applied.

The bundled query script requires a context name ending in `-readonly` and aborts
if any sampled write-permission check returns `yes`. These checks are a guardrail,
not an exhaustive proof of effective permissions. The two readonly aliases above
remain the required choices for this workflow.
