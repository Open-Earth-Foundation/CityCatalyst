class LLMError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export const llmModuleMock = (
  complete: unknown,
  badRequest = "BAD_REQUEST",
) => ({
  createLLMClient: () => ({ complete }),
  LLMError,
  LLMErrorCode: { BAD_REQUEST: badRequest },
});

const SCOPE_ROWS = [
  { scopeId: "scope-1-id", scopeName: "1" },
  { scopeId: "scope-2-id", scopeName: "2" },
  { scopeId: "scope-3-id", scopeName: "3" },
];

export const scopeModelsMock = (scopes: object[] = SCOPE_ROWS) => ({
  db: { models: { Scope: { findAll: async () => scopes } } },
});
