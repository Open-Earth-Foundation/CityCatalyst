/**
 * @swagger
 * /api/v1/pdf-extraction/runs/{runId}:
 *   get:
 *     operationId: getPdfExtractionRun
 *     summary: Get the status of a PDF extraction run
 *     description: Returns the run's status, timings and usage. Once the run completed it also returns resultRef and what the stored result implies (summary, reviewRequired, processingRequired, coverage); those stay null before, and for a run whose content was purged. Access to the run's document is checked on every call. Answers 404 while the PDF extractor is switched off.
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
 *         description: The run's status (RunStatus) in data. Its shape and fields are in the section "Reading a result" of docs/PdfExtractionResultContract.md.
 *       401:
 *         description: Authentication required
 *       403:
 *         description: No access to the run's document, or document_unavailable (the document was withdrawn)
 *       404:
 *         description: run_not_found, or the PDF extractor is switched off
 *       503:
 *         description: result_unavailable (the stored result cannot be read as recorded)
 */
import { NextResponse } from "next/server";
import { getRun } from "@/backend/pdf-extraction/host/service";
import { apiHandler } from "@/util/api";

export const GET = apiHandler(async (_req, { session, params }) =>
  NextResponse.json({ data: await getRun(params.runId, session) }),
);
