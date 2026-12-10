# OEF Cluster Notes

Expected local kubeconfig aliases referenced by the repository (repository files do not establish their presence or target mapping):

- `dev-cluster`
- `prod-cluster`
- `dev-cluster-readonly`
- `prod-cluster-readonly`

Reference cluster ARNs from the user-provided notes (unverified operational references; repository code/config does not establish that these remain current):

- Dev: `arn:aws:eks:us-east-1:004557241454:cluster/EKSE2753513-2271b64cd48c4f15ab0241929df9572c`
- Prod: `arn:aws:eks:us-east-1:993253388624:cluster/EKSE2753513-964d78ea2abb4c44b3467dd80995983a`

Mandatory operating rules for this skill:

- Do not switch contexts with `kubectl config use-context`.
- Pass the desired context explicitly via `--context`.
- Keep all checks read-only.
- Use only readonly aliases (`dev-cluster-readonly`, `prod-cluster-readonly`) for this workflow.
- If a readonly alias is unavailable, stop instead of falling back to a writable/admin context.

## Repository verification boundary

The bundled audit script, `../scripts/k8s_health_audit.py`, requires a context name ending in `-readonly`, passes `--context` explicitly, and refuses to continue when a sampled write-permission check returns `yes`. The suffix and sampled checks do not prove the alias maps to the intended AWS account/cluster or rule out every possible write permission. Keep the readonly-only policy above even though the script accepts other names with that suffix.

The repository-managed access definitions are `k8s/access/k8s-readonly-audit-dev.yaml` and `k8s/access/k8s-readonly-audit-prod.yaml` (paths from the repository root). They grant `get`, `list`, and `watch` on specified resources through the `k8s-readonly-audit` group; they do not create local kubeconfig aliases or establish that RBAC has been applied to a live cluster. See `k8s/access/README.md` for the separate access-setup workflow. Its admin-context apply commands are outside this readonly audit workflow.
