/**
 * @swagger
 * /api/v1/modules:
 *   get:
 *     tags:
 *       - modules
 *     operationId: getModules
 *     summary: List all available modules with localized metadata.
 *     description: "Public endpoint that retrieves every configured module record. No authentication is required. Response is wrapped in '{' data: Module[] '}' including localized fields."
 *     responses:
 *       200:
 *         description: Modules wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                         format: uuid
 *                       stage:
 *                         type: string
 *                       name:
 *                         type: object
 *                         additionalProperties:
 *                           type: string
 *                       description:
 *                         type: object
 *                         additionalProperties:
 *                           type: string
 *                       tagline:
 *                         type: object
 *                         additionalProperties:
 *                           type: string
 *                       type:
 *                         type: string
 *                       author:
 *                         type: string
 *                       url:
 *                         type: string
 *                       created:
 *                         type: string
 *                         format: date-time
 *                       last_updated:
 *                         type: string
 *                         format: date-time
 *       304:
 *         description: Not modified. Sent without a body when the ETag in If-None-Match still matches.
 */
import { db } from "@/models";
import { apiHandler, jsonWithEtag } from "@/util/api";

// Every page load asks for this list, and it rarely changes. The ETag turns
// the repeat requests into empty 304s.
export const GET = apiHandler(async (req) => {
  const modules = await db.models.Module.findAll();
  return jsonWithEtag(req, { data: modules });
});
