import type { DocumentWorkspace } from "@/util/document-workspace";

export const emptyWorkspace: DocumentWorkspace = {
  revision: 0,
  setup: null,
  points: [],
  needs: [],
  overview: {
    required_total: 0,
    required_covered: 0,
    optional_total: 0,
    optional_covered: 0,
    waiting_count: 0,
    next_steps: [],
  },
  export_eligibility: {
    working: true,
    final: false,
    blockers: ["Document setup is required"],
    workspace_revision: 0,
  },
};
