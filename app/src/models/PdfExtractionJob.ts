import * as Sequelize from "sequelize";
import { DataTypes, Model, Optional } from "sequelize";
import type {
  FailureCode,
  JobStatus,
  MethodCheckpoint,
  UsageRecord,
} from "@/backend/pdf-extraction/contracts";

export const PDF_EXTRACTION_JOB_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
] as const satisfies readonly JobStatus[];

/** As PdfOcrJob's delivery status; `pending` once the run completed. */
export const PDF_EXTRACTION_NOTIFICATION_STATUSES = [
  "pending",
  "delivering",
  "delivered",
  "failed",
] as const;
export type PdfExtractionNotificationStatus =
  (typeof PDF_EXTRACTION_NOTIFICATION_STATUSES)[number];

/**
 * One run of one adapter on one document version; its ID is the run ID. The
 * checked result is a JSON object in S3: the job holds its key and SHA-256,
 * never the result, a summary or a URL. The lease, heartbeat and checkpoint
 * columns stay unused until the worker (PR 3).
 */
export interface PdfExtractionJobAttributes {
  id: string;
  submissionId: string;
  documentId: string;
  documentVersion: number;
  contentHash: string;
  categories: string[];
  adapterId: string;
  adapterVersion: string;
  methodId: string;
  methodVersion: string;
  /** What the run is pinned to: resource hashes, rule versions, code revision. */
  pinnedConfig: Record<string, unknown>;
  status: JobStatus;
  attemptCount: number;
  runAfter?: Date | null;
  leaseOwner?: string | null;
  leaseExpiresAt?: Date | null;
  heartbeatAt?: Date | null;
  checkpoint?: MethodCheckpoint | null;
  queuedAt: Date;
  startedAt?: Date | null;
  completedAt?: Date | null;
  errorCode?: FailureCode | null;
  errorMessage?: string | null;
  /** Set once, when the run completes; the result object's S3 key. */
  resultKey?: string | null;
  resultSha256?: string | null;
  usage?: UsageRecord | null;
  notificationStatus?: PdfExtractionNotificationStatus | null;
  notificationPayload?: { runId: string; resultRef: string } | null;
  contentPurgedAt?: Date | null;
  created?: Date;
  lastUpdated?: Date;
}

export type PdfExtractionJobCreationAttributes = Optional<
  PdfExtractionJobAttributes,
  | "id"
  | "status"
  | "attemptCount"
  | "runAfter"
  | "leaseOwner"
  | "leaseExpiresAt"
  | "heartbeatAt"
  | "checkpoint"
  | "queuedAt"
  | "startedAt"
  | "completedAt"
  | "errorCode"
  | "errorMessage"
  | "resultKey"
  | "resultSha256"
  | "usage"
  | "notificationStatus"
  | "notificationPayload"
  | "contentPurgedAt"
  | "created"
  | "lastUpdated"
>;

export class PdfExtractionJob
  extends Model<PdfExtractionJobAttributes, PdfExtractionJobCreationAttributes>
  implements PdfExtractionJobAttributes
{
  declare id: string;
  declare submissionId: string;
  declare documentId: string;
  declare documentVersion: number;
  declare contentHash: string;
  declare categories: string[];
  declare adapterId: string;
  declare adapterVersion: string;
  declare methodId: string;
  declare methodVersion: string;
  declare pinnedConfig: Record<string, unknown>;
  declare status: JobStatus;
  declare attemptCount: number;
  declare runAfter?: Date | null;
  declare leaseOwner?: string | null;
  declare leaseExpiresAt?: Date | null;
  declare heartbeatAt?: Date | null;
  declare checkpoint?: MethodCheckpoint | null;
  declare queuedAt: Date;
  declare startedAt?: Date | null;
  declare completedAt?: Date | null;
  declare errorCode?: FailureCode | null;
  declare errorMessage?: string | null;
  declare resultKey?: string | null;
  declare resultSha256?: string | null;
  declare usage?: UsageRecord | null;
  declare notificationStatus?: PdfExtractionNotificationStatus | null;
  declare notificationPayload?: { runId: string; resultRef: string } | null;
  declare contentPurgedAt?: Date | null;
  declare created?: Date;
  declare lastUpdated?: Date;

  static initModel(sequelize: Sequelize.Sequelize): typeof PdfExtractionJob {
    return PdfExtractionJob.init(
      {
        id: {
          type: DataTypes.UUID,
          allowNull: false,
          primaryKey: true,
          defaultValue: DataTypes.UUIDV4,
        },
        submissionId: {
          type: DataTypes.UUID,
          allowNull: false,
          field: "submission_id",
          references: { model: "PdfExtractionSubmission", key: "id" },
        },
        documentId: {
          type: DataTypes.UUID,
          allowNull: false,
          field: "document_id",
          references: { model: "IngestDocument", key: "id" },
        },
        documentVersion: {
          type: DataTypes.INTEGER,
          allowNull: false,
          field: "document_version",
        },
        contentHash: {
          type: DataTypes.STRING(64),
          allowNull: false,
          field: "content_hash",
        },
        categories: {
          type: DataTypes.ARRAY(DataTypes.TEXT),
          allowNull: false,
        },
        adapterId: {
          type: DataTypes.STRING(128),
          allowNull: false,
          field: "adapter_id",
        },
        adapterVersion: {
          type: DataTypes.STRING(64),
          allowNull: false,
          field: "adapter_version",
        },
        methodId: {
          type: DataTypes.STRING(128),
          allowNull: false,
          field: "method_id",
        },
        methodVersion: {
          type: DataTypes.STRING(64),
          allowNull: false,
          field: "method_version",
        },
        pinnedConfig: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: "pinned_config",
        },
        status: {
          type: DataTypes.STRING(32),
          allowNull: false,
          defaultValue: "queued",
          validate: { isIn: [PDF_EXTRACTION_JOB_STATUSES] },
        },
        attemptCount: {
          type: DataTypes.INTEGER,
          allowNull: false,
          defaultValue: 0,
          field: "attempt_count",
        },
        runAfter: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "run_after",
        },
        leaseOwner: {
          type: DataTypes.STRING(255),
          allowNull: true,
          field: "lease_owner",
        },
        leaseExpiresAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "lease_expires_at",
        },
        heartbeatAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "heartbeat_at",
        },
        checkpoint: { type: DataTypes.JSONB, allowNull: true },
        queuedAt: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: "queued_at",
        },
        startedAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "started_at",
        },
        completedAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "completed_at",
        },
        errorCode: {
          type: DataTypes.STRING(128),
          allowNull: true,
          field: "error_code",
        },
        errorMessage: {
          type: DataTypes.TEXT,
          allowNull: true,
          field: "error_message",
        },
        resultKey: {
          type: DataTypes.STRING(1024),
          allowNull: true,
          field: "result_key",
        },
        resultSha256: {
          type: DataTypes.STRING(64),
          allowNull: true,
          field: "result_sha256",
        },
        usage: { type: DataTypes.JSONB, allowNull: true },
        notificationStatus: {
          type: DataTypes.STRING(32),
          allowNull: true,
          field: "notification_status",
          validate: { isIn: [PDF_EXTRACTION_NOTIFICATION_STATUSES] },
        },
        notificationPayload: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: "notification_payload",
        },
        contentPurgedAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: "content_purged_at",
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
        tableName: "PdfExtractionJob",
        schema: "public",
        timestamps: true,
        createdAt: "created",
        updatedAt: "last_updated",
        indexes: [
          {
            name: "idx_pdf_extraction_job_due",
            fields: [{ name: "status" }, { name: "run_after" }],
          },
          {
            name: "idx_pdf_extraction_job_document",
            fields: [{ name: "document_id" }],
          },
          {
            name: "idx_pdf_extraction_job_submission",
            fields: [{ name: "submission_id" }],
          },
        ],
      },
    );
  }
}
