# Live evaluation and review bundles

The `CNB live benchmark (advisory)` workflow runs only on manual dispatch
(`workflow_dispatch`), with no automatic PR, push, merge or scheduled trigger.
Repeated full producer and judge evaluations on PR updates would consume provider
usage too quickly. Offline tests remain automatic. After changing prompts, models
or the extraction/PDF pipeline, agents should suggest a manual benchmark run before
opening or updating a PR and wait for the user's authorization to spend that usage.
Its checks, `CNB quality report (non-required, markdown)` and
`CNB quality report (non-required, pdf)`, must remain outside the repository's required checks. This file does not configure
branch protection. Failures remain visible and are not hidden with
`continue-on-error`.

Harbor Point's Editing pass includes four suggested-answer cases (up to five chat
turns) and a clicked Option B planner case. The same Editing judge call scores them
with the other edit cases.

The frozen-Markdown and fresh-PDF-conversion paths run as parallel jobs, each
with its own status and review artifact, so a quality failure on one path is not
masked by an unavailable evaluation on the other. Within a path, fixtures run one
at a time under a 3,600-second evaluation deadline. Each job has a 90-minute
limit, allowing setup and artifact publication. Per-branch concurrency does
not cancel an active run. There are no whole-run retries. Set provider spending
limits on the dedicated keys; a timeout alone is not a monetary limit.

Configure `OPENROUTER_API_KEY` for the producer and judge. PDF conversion additionally
requires `MISTRAL_API_KEY`, `CNB_BENCHMARK_AWS_ACCESS_KEY_ID`, `CNB_BENCHMARK_AWS_SECRET_ACCESS_KEY` and
`CNB_BENCHMARK_S3_BUCKET`, with optional variable `CNB_BENCHMARK_AWS_REGION`
(default `us-east-1`). These AWS credentials must permit only temporary benchmark
upload/read/delete in that bucket; do not reuse production-wide credentials.
Manually run only a reviewed trusted revision. Missing provider credentials are
reported as unavailable. Missing PDF credentials still allow the Markdown path to run.
The pinned original PDFs are kept out of git, so the PDF job reports unavailable
in CI; run the PDF path locally after placing each as
`fixtures/<fixture>/source.pdf` (its SHA-256 must match `source.original_pdf` in
that fixture's `golden.json`). The Kraków PDF is the unmodified public annex at
its pinned `url`. The Richfield PDF is truly redacted to match `source.md`, so it
cannot be re-downloaded; get it from the benchmark maintainers.

For the local PDF command, export `MISTRAL_API_KEY`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, `AWS_FILE_UPLOAD_S3_BUCKET_ID` and optionally
`AWS_FILE_UPLOAD_REGION` into the process environment. The workflow maps the
`CNB_BENCHMARK_*` GitHub secrets to these AWS names; the local converter does not
load `app/.env` automatically. Use the same dedicated benchmark storage scope.

Every evaluator run claims its own directory before setup and refuses any existing
directory. Reports checkpoint after each completed stage. Handled setup errors,
timeouts and unexpected stage failures preserve partial reports; a forcibly killed
runner can still lose final uploads. `delivery.json` separates execution,
ground-truth approval, baseline compatibility and publication. `comparison.json`
and `comparison.md` preserve both quality failures and unavailable judgments in a
mixed run. Missing judgments never count as resolved failures. Cost totals retain
their provider-completeness fields; missing usage is not proof of zero spend.

## Approving a baseline

`baseline.json` (Markdown) and `baseline-pdf.json` (fresh PDF) are intentionally
pending. A historical run is not an approved baseline. Product must approve the
chapter requirements, and a reviewer must choose the baseline and comparison
policy. Keep approved run directories durably in `results/runs/<run-id>/`; the
30-day CI artifact retention applies to candidates, not the baseline store.
The scoped `.gitattributes` rule preserves exact saved-run bytes on Windows and
Linux. Keep it when publishing approved runs; scorer fingerprints normalize text
line endings so checkout conventions alone cannot invalidate a comparison.
The Harbor Point fixture and Editing judge prompt changes update the corpus and
judge-policy fingerprints. A comparison requires a freshly reviewed baseline
with matching fingerprints.

An approval PR replaces the corresponding manifest with this shape:

```json
{
  "status": "approved",
  "run_id": "reviewed-run-id",
  "report_sha256": "sha256-of-exact-report-json-bytes",
  "artifact_sha256": "artifact_digest-of-the-complete-run-directory",
  "fingerprints": {
    "corpus": "copy-from-the-reviewed-run-delivery-json",
    "judge_policy": "copy-from-the-reviewed-run-delivery-json"
  },
  "approval": {
    "reviewer": "actual-reviewer",
    "approved_at": "actual-approval-date",
    "reference": "approval-PR-or-review-URL"
  }
}
```

Use `hashlib.sha256(report_path.read_bytes()).hexdigest()` for the report and
`benchmark.cnb.golden_set.baseline.artifact_digest(run_dir)` for the run artifacts.
The artifact digest excludes the run’s top-level `pdf/` directory; original PDF
bytes are pinned separately by the fixture’s `original_pdf_sha256` fingerprint.
The fingerprints cover fixture content, authoritative source and context, judge
model/prompts, stages and input mode. Changed corpus or judge contracts are marked
incompatible; an evaluation never promotes itself. CI reads manifests and approved
artifacts from the trusted `develop` checkout, so a candidate cannot approve its own
baseline through its PR diff. Genuine human approval is a review process; a JSON
field does not establish that review occurred.

The loader also verifies the saved report's run identity and fingerprints, complete
fixture/stage coverage, approved ground truth, available judgments and a non-future
approval date. A completed run with known quality failures can be a reviewed
baseline; an incomplete or unavailable evaluation cannot.

## Local and downloaded review

From `climate-advisor/`, after installing dependencies with `uv sync --locked --group dev`
and configuring the normal Climate Advisor environment (see [README](../../README.md)):

For the PDF path, also install Node and the app dependencies (`npm ci --ignore-scripts`
from `app/`) and place the pinned original PDFs as described above.

```text
uv run python -m benchmark.cnb.scripts.evaluate --label candidate --timeout-seconds 3600
uv run python -m benchmark.cnb.scripts.evaluate --input-path pdf --baseline-manifest benchmark/cnb/baseline-pdf.json
uv run python -m benchmark.cnb.scripts.publish --results-dir output/cnb_golden_set --candidate RUN_ID
```

The evaluator writes `review-bundle.zip` inside its run directory. Download the CI
artifact, extract the entire review bundle, and open `index.html`. No server,
Python installation or provider credentials are needed. The bundle includes the
selected approved baseline when available, the candidate, raw outputs, immutable
fixture/prompt snapshots, matching per-run PDFs and the same comparison data used
by the Markdown summary. The initial view selects this pair. Findings link to
each run's document and stage. Pending or incompatible baselines produce an
explicitly unapproved candidate review, never a claimed regression pass.

Evaluator exit codes: `0` approved passing run; `1` quality failure; `2` existing run ID;
`3` unavailable or incomplete evaluation, approval, comparison or publication.
`publish` returns `0` on successful publication, including an unapproved candidate;
`2` for invalid arguments or an incompatible baseline; and `3` for bundle
publication failure. Publication success does not establish evaluation approval.
The shared results viewer retains existing snapshots. `publish --rebuild` explicitly
rebuilds snapshots with current fixtures and marks them accordingly; never rebuild
approved run artifacts in place.

## Approving judge calibration labels

`calibration/cases.json` holds proposed human labels for the extraction judge.
Approving them is separate from ground-truth and baseline approval:

1. A reviewer checks every proposed label against the original source and
   requirement, and corrects it where needed.
2. From `climate-advisor/`, run
   `uv run python -m benchmark.cnb.scripts.calibrate --output-dir output/calibration-review`.
   Pending cases make no provider calls; the report prints each `case_sha256`.
3. In a reviewed PR, record `approval` on each case with the actual `reviewer`,
   the `reviewed_at` date (`YYYY-MM-DD`) and the matching `case_sha256`.
4. Run the paid job with `OPENROUTER_API_KEY` into a new `--output-dir`; an
   existing report directory is refused.
