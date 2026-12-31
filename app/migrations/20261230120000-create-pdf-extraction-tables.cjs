"use strict";

/**
 * CC-1413 PR 2: what a PDF extraction run produces. A submission holds the
 * request and its idempotency key, a job is one run of one adapter on one
 * document, and an artifact records one object a stage stored. The objects
 * themselves (stage artifacts, page text, the checked result) are JSON in S3;
 * these tables hold their keys and SHA-256, and decide what exists.
 *
 * The lease, heartbeat and checkpoint columns stay unused until the worker
 * (PR 3); they are created now so PR 3 does not alter the table.
 *
 * Up and down each run in one transaction, so a failure leaves no table,
 * constraint or index half made.
 */

const JOB_STATUSES = ["queued", "running", "completed", "failed"];
const NOTIFICATION_STATUSES = ["pending", "delivering", "delivered", "failed"];
const STAGES = [
  "request",
  "source",
  "extraction",
  "parsing",
  "verification",
  "conversion",
  "result",
];
const ARTIFACT_OUTCOMES = ["ok", "failed"];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // A fresh copy per table: createTable normalizes the definitions it gets.
    const timestamps = () => ({
      created: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.fn("NOW"),
      },
      last_updated: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.fn("NOW"),
      },
    });

    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "PdfExtractionSubmission",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
            defaultValue: Sequelize.UUIDV4,
          },
          scope_key: { type: Sequelize.STRING(128), allowNull: false },
          requesting_module: { type: Sequelize.STRING(255), allowNull: false },
          idempotency_key: { type: Sequelize.UUID, allowNull: false },
          input_fingerprint: { type: Sequelize.STRING(64), allowNull: false },
          request: { type: Sequelize.JSONB, allowNull: false },
          trace_id: { type: Sequelize.STRING(128), allowNull: false },
          created_by_user_id: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "User", key: "user_id" },
            onUpdate: "CASCADE",
            onDelete: "SET NULL",
          },
          ...timestamps(),
        },
        { transaction },
      );
      await queryInterface.addConstraint("PdfExtractionSubmission", {
        fields: ["scope_key", "requesting_module", "idempotency_key"],
        type: "unique",
        name: "PdfExtractionSubmission_idempotency_key",
        transaction,
      });

      await queryInterface.createTable(
        "PdfExtractionJob",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
            defaultValue: Sequelize.UUIDV4,
          },
          submission_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "PdfExtractionSubmission", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "CASCADE",
          },
          // RESTRICT: a document is withdrawn, not deleted, and deleting one
          // that has runs would leave their S3 objects behind.
          document_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "IngestDocument", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "RESTRICT",
          },
          document_version: { type: Sequelize.INTEGER, allowNull: false },
          content_hash: { type: Sequelize.STRING(64), allowNull: false },
          categories: {
            type: Sequelize.ARRAY(Sequelize.TEXT),
            allowNull: false,
          },
          adapter_id: { type: Sequelize.STRING(128), allowNull: false },
          adapter_version: { type: Sequelize.STRING(64), allowNull: false },
          method_id: { type: Sequelize.STRING(128), allowNull: false },
          method_version: { type: Sequelize.STRING(64), allowNull: false },
          pinned_config: { type: Sequelize.JSONB, allowNull: false },
          status: {
            type: Sequelize.STRING(32),
            allowNull: false,
            defaultValue: "queued",
          },
          attempt_count: {
            type: Sequelize.INTEGER,
            allowNull: false,
            defaultValue: 0,
          },
          run_after: { type: Sequelize.DATE, allowNull: true },
          lease_owner: { type: Sequelize.STRING(255), allowNull: true },
          lease_expires_at: { type: Sequelize.DATE, allowNull: true },
          heartbeat_at: { type: Sequelize.DATE, allowNull: true },
          checkpoint: { type: Sequelize.JSONB, allowNull: true },
          queued_at: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.fn("NOW"),
          },
          started_at: { type: Sequelize.DATE, allowNull: true },
          completed_at: { type: Sequelize.DATE, allowNull: true },
          error_code: { type: Sequelize.STRING(128), allowNull: true },
          error_message: { type: Sequelize.TEXT, allowNull: true },
          result_key: { type: Sequelize.STRING(1024), allowNull: true },
          result_sha256: { type: Sequelize.STRING(64), allowNull: true },
          usage: { type: Sequelize.JSONB, allowNull: true },
          notification_status: { type: Sequelize.STRING(32), allowNull: true },
          notification_payload: { type: Sequelize.JSONB, allowNull: true },
          content_purged_at: { type: Sequelize.DATE, allowNull: true },
          ...timestamps(),
        },
        { transaction },
      );
      await queryInterface.addConstraint("PdfExtractionJob", {
        fields: ["status"],
        type: "check",
        where: { status: { [Sequelize.Op.in]: JOB_STATUSES } },
        name: "PdfExtractionJob_status_check",
        transaction,
      });
      await queryInterface.addConstraint("PdfExtractionJob", {
        fields: ["notification_status"],
        type: "check",
        where: {
          [Sequelize.Op.or]: [
            { notification_status: null },
            {
              notification_status: { [Sequelize.Op.in]: NOTIFICATION_STATUSES },
            },
          ],
        },
        name: "PdfExtractionJob_notification_status_check",
        transaction,
      });
      await queryInterface.addIndex(
        "PdfExtractionJob",
        ["status", "run_after"],
        {
          name: "idx_pdf_extraction_job_due",
          transaction,
        },
      );
      await queryInterface.addIndex("PdfExtractionJob", ["document_id"], {
        name: "idx_pdf_extraction_job_document",
        transaction,
      });
      await queryInterface.addIndex("PdfExtractionJob", ["submission_id"], {
        name: "idx_pdf_extraction_job_submission",
        transaction,
      });

      await queryInterface.createTable(
        "PdfExtractionArtifact",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
            defaultValue: Sequelize.UUIDV4,
          },
          job_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "PdfExtractionJob", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "CASCADE",
          },
          attempt: { type: Sequelize.INTEGER, allowNull: false },
          stage: { type: Sequelize.STRING(32), allowNull: false },
          // The page text's artifact ID ("p3-ocr"); null for a stage artifact.
          source_artifact_id: { type: Sequelize.STRING(128), allowNull: true },
          // Null when a failed stage stored no object.
          storage_key: { type: Sequelize.STRING(1024), allowNull: true },
          content_sha256: { type: Sequelize.STRING(64), allowNull: true },
          byte_size: { type: Sequelize.INTEGER, allowNull: true },
          input_artifact_ids: { type: Sequelize.JSONB, allowNull: false },
          outcome: { type: Sequelize.STRING(32), allowNull: false },
          error_code: { type: Sequelize.STRING(128), allowNull: true },
          started_at: { type: Sequelize.DATE, allowNull: true },
          duration_ms: { type: Sequelize.INTEGER, allowNull: true },
          ...timestamps(),
        },
        { transaction },
      );
      await queryInterface.addConstraint("PdfExtractionArtifact", {
        fields: ["stage"],
        type: "check",
        where: { stage: { [Sequelize.Op.in]: STAGES } },
        name: "PdfExtractionArtifact_stage_check",
        transaction,
      });
      await queryInterface.addConstraint("PdfExtractionArtifact", {
        fields: ["outcome"],
        type: "check",
        where: { outcome: { [Sequelize.Op.in]: ARTIFACT_OUTCOMES } },
        name: "PdfExtractionArtifact_outcome_check",
        transaction,
      });
      await queryInterface.addIndex(
        "PdfExtractionArtifact",
        ["job_id", "stage"],
        { name: "idx_pdf_extraction_artifact_job_stage", transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("PdfExtractionArtifact", { transaction });
      await queryInterface.dropTable("PdfExtractionJob", { transaction });
      await queryInterface.dropTable("PdfExtractionSubmission", {
        transaction,
      });
    });
  },
};
