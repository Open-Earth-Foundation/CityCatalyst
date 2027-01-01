import * as Sequelize from "sequelize";
import { DataTypes, Model, Optional } from "sequelize";
import type { ExtractionRequest } from "@/backend/pdf-extraction/contracts";

/**
 * One PDF extraction request, saved with its jobs in one transaction. The
 * idempotency key is unique per access scope and requesting module, so a retry
 * finds the first submission instead of queueing a second set of jobs.
 */
export interface PdfExtractionSubmissionAttributes {
  id: string;
  /** "city:<id>", "project:<id>" or "organization:<id>" of the document. */
  scopeKey: string;
  requestingModule: string;
  idempotencyKey: string;
  /** SHA-256 of the request without its idempotency key. */
  inputFingerprint: string;
  /** The validated request: IDs, categories and context, never a URL. */
  request: ExtractionRequest;
  traceId: string;
  createdByUserId?: string | null;
  created?: Date;
  lastUpdated?: Date;
}

export type PdfExtractionSubmissionCreationAttributes = Optional<
  PdfExtractionSubmissionAttributes,
  "id" | "createdByUserId" | "created" | "lastUpdated"
>;

export class PdfExtractionSubmission
  extends Model<
    PdfExtractionSubmissionAttributes,
    PdfExtractionSubmissionCreationAttributes
  >
  implements PdfExtractionSubmissionAttributes
{
  declare id: string;
  declare scopeKey: string;
  declare requestingModule: string;
  declare idempotencyKey: string;
  declare inputFingerprint: string;
  declare request: ExtractionRequest;
  declare traceId: string;
  declare createdByUserId?: string | null;
  declare created?: Date;
  declare lastUpdated?: Date;

  static initModel(
    sequelize: Sequelize.Sequelize,
  ): typeof PdfExtractionSubmission {
    return PdfExtractionSubmission.init(
      {
        id: {
          type: DataTypes.UUID,
          allowNull: false,
          primaryKey: true,
          defaultValue: DataTypes.UUIDV4,
        },
        scopeKey: {
          type: DataTypes.STRING(128),
          allowNull: false,
          field: "scope_key",
        },
        requestingModule: {
          type: DataTypes.STRING(255),
          allowNull: false,
          field: "requesting_module",
        },
        idempotencyKey: {
          type: DataTypes.UUID,
          allowNull: false,
          field: "idempotency_key",
        },
        inputFingerprint: {
          type: DataTypes.STRING(64),
          allowNull: false,
          field: "input_fingerprint",
        },
        request: { type: DataTypes.JSONB, allowNull: false },
        traceId: {
          type: DataTypes.STRING(128),
          allowNull: false,
          field: "trace_id",
        },
        createdByUserId: {
          type: DataTypes.UUID,
          allowNull: true,
          field: "created_by_user_id",
          references: { model: "User", key: "user_id" },
        },
        created: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: "created",
        },
        lastUpdated: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: "last_updated",
        },
      },
      {
        sequelize,
        tableName: "PdfExtractionSubmission",
        schema: "public",
        timestamps: true,
        createdAt: "created",
        updatedAt: "last_updated",
        indexes: [
          {
            name: "PdfExtractionSubmission_idempotency_key",
            unique: true,
            fields: [
              { name: "scope_key" },
              { name: "requesting_module" },
              { name: "idempotency_key" },
            ],
          },
        ],
      },
    );
  }
}
