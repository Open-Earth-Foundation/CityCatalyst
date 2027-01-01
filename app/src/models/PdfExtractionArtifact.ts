import * as Sequelize from "sequelize";
import { DataTypes, Model, Optional } from "sequelize";
import { STAGES, type Stage } from "@/backend/pdf-extraction/contracts";

export const PDF_EXTRACTION_ARTIFACT_OUTCOMES = ["ok", "failed"] as const;
export type PdfExtractionArtifactOutcome =
  (typeof PDF_EXTRACTION_ARTIFACT_OUTCOMES)[number];

/**
 * One object a stage of a run stored, or a page's text. The content is a JSON
 * object in S3; the row holds its key, SHA-256 and size, and a row decides
 * that the object exists. A failed stage may have stored no object, so its
 * key, hash and size are null.
 */
export interface PdfExtractionArtifactAttributes {
  id: string;
  jobId: string;
  attempt: number;
  stage: Stage;
  /** The page text's source artifact ID ("p3-ocr"); null for a stage artifact. */
  sourceArtifactId?: string | null;
  storageKey?: string | null;
  contentSha256?: string | null;
  byteSize?: number | null;
  inputArtifactIds: string[];
  outcome: PdfExtractionArtifactOutcome;
  errorCode?: string | null;
  startedAt?: Date | null;
  durationMs?: number | null;
  created?: Date;
  lastUpdated?: Date;
}

export type PdfExtractionArtifactCreationAttributes = Optional<
  PdfExtractionArtifactAttributes,
  | "id"
  | "sourceArtifactId"
  | "storageKey"
  | "contentSha256"
  | "byteSize"
  | "errorCode"
  | "startedAt"
  | "durationMs"
  | "created"
  | "lastUpdated"
>;

export class PdfExtractionArtifact
  extends Model<
    PdfExtractionArtifactAttributes,
    PdfExtractionArtifactCreationAttributes
  >
  implements PdfExtractionArtifactAttributes
{
  declare id: string;
  declare jobId: string;
  declare attempt: number;
  declare stage: Stage;
  declare sourceArtifactId?: string | null;
  declare storageKey?: string | null;
  declare contentSha256?: string | null;
  declare byteSize?: number | null;
  declare inputArtifactIds: string[];
  declare outcome: PdfExtractionArtifactOutcome;
  declare errorCode?: string | null;
  declare startedAt?: Date | null;
  declare durationMs?: number | null;
  declare created?: Date;
  declare lastUpdated?: Date;

  static initModel(
    sequelize: Sequelize.Sequelize,
  ): typeof PdfExtractionArtifact {
    return PdfExtractionArtifact.init(
      {
        id: {
          type: DataTypes.UUID,
          allowNull: false,
          primaryKey: true,
          defaultValue: DataTypes.UUIDV4,
        },
        jobId: {
          type: DataTypes.UUID,
          allowNull: false,
          field: "job_id",
          references: { model: "PdfExtractionJob", key: "id" },
        },
        attempt: { type: DataTypes.INTEGER, allowNull: false },
        stage: {
          type: DataTypes.STRING(32),
          allowNull: false,
          validate: { isIn: [STAGES] },
        },
        sourceArtifactId: {
          type: DataTypes.STRING(128),
          allowNull: true,
          field: "source_artifact_id",
        },
        storageKey: {
          type: DataTypes.STRING(1024),
          allowNull: true,
          field: "storage_key",
        },
        contentSha256: {
          type: DataTypes.STRING(64),
          allowNull: true,
          field: "content_sha256",
        },
        byteSize: {
          type: DataTypes.INTEGER,
          allowNull: true,
          field: "byte_size",
        },
        inputArtifactIds: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: "input_artifact_ids",
        },
        outcome: {
          type: DataTypes.STRING(32),
          allowNull: false,
          validate: { isIn: [PDF_EXTRACTION_ARTIFACT_OUTCOMES] },
        },
        errorCode: {
          type: DataTypes.STRING(128),
          allowNull: true,
          field: "error_code",
        },
        startedAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "started_at",
        },
        durationMs: {
          type: DataTypes.INTEGER,
          allowNull: true,
          field: "duration_ms",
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
        tableName: "PdfExtractionArtifact",
        schema: "public",
        timestamps: true,
        createdAt: "created",
        updatedAt: "last_updated",
        indexes: [
          {
            name: "idx_pdf_extraction_artifact_job_stage",
            fields: [{ name: "job_id" }, { name: "stage" }],
          },
        ],
      },
    );
  }
}
