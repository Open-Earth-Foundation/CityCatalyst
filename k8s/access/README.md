# Kubernetes Access Manifests

This folder contains Kubernetes RBAC manifests used for cluster access setup rather than application deployment.

## Purpose

The manifests define the Kubernetes permission layer for team read-only EKS inspection. The intended dev identity setup is:

- IAM role: `EKSReadOnlyInspectRoleDev`
- EKS access entry group: `k8s-readonly-audit`
- Kubernetes RBAC manifest: `k8s-readonly-audit-dev.yaml`

The prod manifest defines the same permissions, with the intended identity setup:

- IAM role: `EKSReadOnlyInspectRoleProd`
- Kubernetes RBAC manifest: `k8s-readonly-audit-prod.yaml`

This setup has two required parts:

1. AWS/EKS identity setup:
   - create the IAM read-only inspection role
   - create the EKS access entry for that role
   - map that access entry to the Kubernetes group `k8s-readonly-audit`
2. In-cluster Kubernetes RBAC setup:
   - apply the manifest for the target cluster (`k8s-readonly-audit-dev.yaml` or `k8s-readonly-audit-prod.yaml`)
   - this creates the `ClusterRole` and `ClusterRoleBinding`
   - this is the part that actually grants the mapped role read-only Kubernetes permissions inside the cluster

The IAM role alone is not enough. It controls who can authenticate into EKS. The RBAC manifest controls what that identity can read once Kubernetes accepts it.

This README is the repo-local reference for the Kubernetes RBAC manifests.
For the separately maintained onboarding guide covering IAM roles, EKS access entries, AWS CLI profiles, and kubeconfig, see the Notion page (its contents are not verified by these manifests):

- `EKS Read-Only Inspection Context Setup`: https://app.notion.com/p/360eb557728b81efa62ff467c633c17b

The access flow is:

1. AWS IAM role authenticates to EKS.
2. The EKS access entry maps that role to the Kubernetes group `k8s-readonly-audit`.
3. The `ClusterRoleBinding` in `k8s-readonly-audit-dev.yaml` binds that group to the `k8s-readonly-audit` `ClusterRole`.
4. That `ClusterRole` grants the actual read-only Kubernetes permissions used for health inspection.

## Why this exists

This is meant for safe cluster inspection workflows such as:

- listing pods, deployments, jobs, services, and ingress
- reading service accounts, configmaps, PVCs, and PVs when they are relevant to diagnosis
- reading warning events
- reading pod logs
- checking node and workload health

The goal is not just passive listing. This RBAC shape is intended to support a deeper read-only incident workflow where an audit agent can follow likely root-cause trails across workload specs, service accounts, autoscaling objects, storage references, and recent warning history without ever mutating cluster state.

In other words, this manifest is the in-cluster permission layer for the intended read-only IAM role. Without this RBAC, the role may be able to reach the cluster but still not be authorized to read the Kubernetes resources needed for inspection.

It intentionally does not include Secret reads. Secret names may still appear indirectly in workload specs or events, but the read-only audit role should not fetch Secret objects or Secret data directly.

It is not meant for writes such as:

- `kubectl apply`
- `kubectl delete`
- `kubectl patch`
- `kubectl scale`
- `kubectl exec`

## Apply

Run these PowerShell commands from the repository root. This administrative setup step mutates cluster RBAC and is separate from read-only inspection. The context names are local kubeconfig aliases; these manifests do not create or verify them. Use a verified admin-capable context for the intended cluster. The inspection skills require separate aliases, `dev-cluster-readonly` and `prod-cluster-readonly`.

Apply the dev RBAC manifest with an admin-capable context:

```powershell
kubectl --context dev-cluster apply -f .\k8s\access\k8s-readonly-audit-dev.yaml
```

Apply the prod RBAC manifest with an admin-capable context:

```powershell
kubectl --context prod-cluster apply -f .\k8s\access\k8s-readonly-audit-prod.yaml
```

## Notes

- These manifests do not provision IAM roles, EKS access entries, or kubeconfig contexts, and their presence does not establish that either cluster has this configuration applied.
- Both manifests bind the same group to the same cluster-wide role, granting only `get`, `list`, and `watch` on explicitly listed resources. They do not grant metrics API access or arbitrary resource reads.
- An identity may receive additional privileges through other bindings or EKS access policies; verify effective permissions separately.
- This folder is separate from the existing workload manifests under `k8s/`, `k8s/test/`, and `k8s/prod/`.
- Keep these files in version control so cluster access changes are documented and repeatable.
- Keep both dev and prod RBAC manifests here rather than keeping the setup only in live cluster state.
- Use the Notion page for onboarding and operational setup steps; use this README for the repo-managed RBAC manifests and apply commands.
