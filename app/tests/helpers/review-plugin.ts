import { TestIngestPlugin } from "@/backend/ingest/plugins/TestIngestPlugin";

export class ReviewPlugin extends TestIngestPlugin {
  commitCount = 0;
  approvalPolicy(): "review" {
    return "review";
  }
  async commit(
    ctx: Parameters<TestIngestPlugin["commit"]>[0],
    adapted: unknown,
  ) {
    this.commitCount += 1;
    return super.commit(ctx, adapted);
  }
}
