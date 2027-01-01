/**
 * @swagger
 * /api/v1/pdf-extraction/runs/{runId}/result:
 *   get:
 *     operationId: getPdfExtractionRunResult
 *     summary: Get the checked result of a completed PDF extraction run
 *     description: Returns the checked result of a completed run, with the observations, their evidence and verification, coverage, issues and summary. The stored result is read only when its SHA-256 matches the one recorded for the run. Access to the run's document is checked on every call. Answers 404 while the PDF extractor is switched off.
 *     tags:
 *       - pdf-extraction
 *     parameters:
 *       - in: path
 *         name: runId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: The checked result (ResultView) in data. Its shape, what each observation field says and a suggested rule for which values to use are in the section "Reading a result" of docs/PdfExtractionResultContract.md.
 *       401:
 *         description: Authentication required
 *       403:
 *         description: No access to the run's document, or document_unavailable (the document was withdrawn)
 *       404:
 *         description: run_not_found, or the PDF extractor is switched off
 *       409:
 *         description: run_not_completed (the run is queued, running or failed)
 *       410:
 *         description: result_purged (the run's content was purged)
 *       503:
 *         description: result_unavailable (the stored result cannot be read as recorded)
 */
import { NextResponse } from "next/server";
import { getRunResult } from "@/backend/pdf-extraction/host/service";
import { apiHandler } from "@/util/api";

export const GET = apiHandler(async (_req, { session, params }) =>
  NextResponse.json({ data: await getRunResult(params.runId, session) }),
);
