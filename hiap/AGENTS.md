# hiap: domain notes

- Task state lives in process memory: a restart loses in-flight tasks, and replicas do not share them.
- Without the S3 vector stores, prioritization still works, explanations lose national-strategy context, and the plan creators degrade or fail.
- Default tests mock upstream services. A test that calls a live upstream carries the `external` marker so CI skips it.
- `app/cap_off_app` only refreshes data for the legacy cap-off frontend; the API does not use it.
