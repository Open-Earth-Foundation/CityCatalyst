/**
 * @swagger
 * /api/v1/pdf-extraction/runs:
 *   post:
 *     operationId: submitPdfExtraction
 *     summary: Queue an extraction of values from a stored PDF
 *     description: Checks the request and the caller's access to the document (and to the destination, when ingestItemId is given), then queues one run per adapter the requested categories resolve to. A retry with the same idempotency key and inputs returns the same runs with their current statuses. Answers 404 while the PDF extractor is switched off.
 *     tags:
 *       - pdf-extraction
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [contractVersion, requestingModule, idempotencyKey, source, requestedCategories, scope]
 *             properties:
 *               contractVersion:
 *                 type: string
 *                 enum: ["1"]
 *               requestingModule:
 *                 type: string
 *                 maxLength: 255
 *                 example: ghgi
 *               ingestItemId:
 *                 type: string
 *                 description: The ingest item the values are for; the caller must have access to it.
 *               idempotencyKey:
 *                 type: string
 *                 format: uuid
 *               source:
 *                 type: object
 *                 required: [documentId, version]
 *                 properties:
 *                   documentId:
 *                     type: string
 *                     format: uuid
 *                   version:
 *                     type: integer
 *                     minimum: 1
 *                     description: Only version 1 exists; another is unknown_document_version.
 *               requestedCategories:
 *                 type: array
 *                 minItems: 1
 *                 items:
 *                   type: string
 *                 example: [inventory_emissions]
 *               documentType:
 *                 type: string
 *                 example: inventory_report
 *               scope:
 *                 type: object
 *                 required: [mode]
 *                 properties:
 *                   mode:
 *                     type: string
 *                     enum: [full_document]
 *               context:
 *                 type: object
 *                 description: Checked against the context schema of each adapter the categories resolve to.
 *     responses:
 *       202:
 *         description: The runs, one per adapter, in data.jobs with their run IDs and statuses. How to follow a run and read its result is in the section "Reading a result" of docs/PdfExtractionResultContract.md.
 *       400:
 *         description: invalid_request (also for a body that is not JSON), invalid_context, unknown_document_version, unknown_destination or no_adapter_for_category
 *       401:
 *         description: Authentication required
 *       403:
 *         description: No access to the document or the destination
 *       404:
 *         description: The PDF extractor is switched off, or the document does not exist
 *       409:
 *         description: document_unavailable (withdrawn, superseded, purged, not a PDF, or a concept-note attachment that is not a city document) or idempotency_key_reused (the key was used with other inputs)
 */
import { type NextRequest, NextResponse } from "next/server";
import { submitExtraction } from "@/backend/pdf-extraction/host/service";
import { apiHandler } from "@/util/api";

/**
 * The body as JSON. One that is not JSON is undefined, which the service
 * refuses as an invalid request after its flag and session checks, so the
 * body is never answered before them.
 */
async function jsonBody(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

export const POST = apiHandler(async (req, { session }) => {
  const accepted = await submitExtraction(await jsonBody(req), session);
  return NextResponse.json({ data: accepted }, { status: 202 });
});
