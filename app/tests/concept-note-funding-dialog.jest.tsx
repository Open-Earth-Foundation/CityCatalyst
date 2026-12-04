/** @jest-environment jsdom */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import translations from "@/i18n/locales/en/concept-notes.json";
import { cases } from "./helpers/cases";
import type {
  ConceptNoteApplicationContext,
  ConceptNoteFunder,
  ConceptNoteFundingOpportunity,
} from "@/util/types";
import type { FunderImportFlow } from "@/components/ConceptNoteWorkspace/use-funder-import";

const opportunity: ConceptNoteFundingOpportunity = {
  id: "programme-internal-id",
  name: "Green Cities Programme",
  applicant_type: null,
  category: null,
  sector: "Transport",
  region_scope: "Europe",
  finance_route: null,
  instrument_type: null,
  min_award: null,
  max_award: null,
  currency: "EUR",
  status: null,
  summary: "Low-carbon mobility",
  hazards: [],
  interventions: [],
  known_gaps: [],
  template: {
    id: "template-internal-id",
    name: "Hidden template keyword",
    output_format: "docx",
    chapter_schema: [],
    required_fields: [],
  },
};
let funders: ConceptNoteFunder[];
let catalogueFailed = false;

let rejection: unknown;
const save = jest.fn(() => ({
  unwrap: async () => {
    throw rejection;
  },
}));
const onClose = jest.fn();
const createFunder = jest.fn();
const refetch = jest.fn<() => { unwrap: () => Promise<unknown> }>();
jest.unstable_mockModule("@/services/api", () => ({
  api: {
    useGetConceptNoteFundingCatalogueQuery: () => ({
      data: {
        funders,
      },
      isLoading: false,
      isError: catalogueFailed,
      refetch,
    }),
    useUpdateConceptNoteFundingSelectionMutation: () => [
      save,
      { isLoading: false },
    ],
    useCreateConceptNoteFunderMutation: () => [
      createFunder,
      { isLoading: false },
    ],
  },
}));
jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({
    t: (key: string) => translations[key as keyof typeof translations] ?? key,
  }),
}));

let FundingSelectionDialog: typeof import("@/components/ConceptNoteWorkspace/funding-selection-dialog").FundingSelectionDialog;
let FundingOpportunityDetails: typeof import("@/components/ConceptNoteWorkspace/funding-details").FundingOpportunityDetails;
let root: Root;
let container: HTMLDivElement;
const originalResizeObserver = globalThis.ResizeObserver;
const originalStructuredClone = globalThis.structuredClone;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // Chakra clones JSON-compatible recipes; jsdom does not provide structuredClone.
  globalThis.structuredClone = (value) =>
    value === undefined ? value : JSON.parse(JSON.stringify(value));
  globalThis.ResizeObserver = class {
    disconnect() {}
    observe() {}
    unobserve() {}
  };
  ({ FundingSelectionDialog } =
    await import("@/components/ConceptNoteWorkspace/funding-selection-dialog"));
  ({ FundingOpportunityDetails } =
    await import("@/components/ConceptNoteWorkspace/funding-details"));
});
afterAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  globalThis.ResizeObserver = originalResizeObserver;
  globalThis.structuredClone = originalStructuredClone;
});
function setUp() {
  catalogueFailed = false;
  funders = [
    {
      id: "new-funder",
      name: "New funder",
      country: "Poland",
      region: "Europe",
      funder_type: null,
      profile: { internal: "profile-only-keyword" },
      opportunities: [opportunity],
    },
  ];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  jest.clearAllMocks();
  refetch.mockReturnValue({ unwrap: async () => undefined });
}
async function tearDown() {
  await act(async () => root.unmount());
  container.remove();
}
beforeEach(setUp);
afterEach(tearDown);
async function resetCase() {
  await tearDown();
  setUp();
}

const applicationContext: ConceptNoteApplicationContext = {
  run_id: "run",
  city_id: "city",
  funder: null,
  opportunity: null,
  template: null,
  included_sources: {
    city: true,
    project: false,
    ghgi: false,
    ccra: false,
    hiap: false,
  },
};

async function renderDialog(
  context = applicationContext,
  templateImport?: FunderImportFlow,
) {
  await act(async () => {
    root.render(
      <ChakraProvider value={defaultSystem}>
        <FundingSelectionDialog
          applicationContext={context}
          hasDraft={false}
          busy={false}
          lng="en"
          runId="run"
          onClose={onClose}
          templateImport={templateImport}
        />
      </ChakraProvider>,
    );
  });
}

it(
  "shows template import state in its panel",
  () =>
    cases(
      {
        "uses template reading copy in the rail and panel": async () => {
          const flow: FunderImportFlow = {
            kind: "template",
            phase: "reading",
            funderImport: null,
            filename: "form.pdf",
            error: null,
            busy: false,
            uploadFile: async () => {},
            retry: async () => {},
            discard: async () => {},
            chooseAnotherFile: () => {},
          };
          await renderDialog(applicationContext, flow);
          await click("Use your own template");
          const panel = document.querySelector(
            '[data-testid="own-template-panel"]',
          )!;
          expect(panel.textContent).toContain("Reading template chapters");
          expect(document.body.textContent).not.toContain(
            "Reading funder details",
          );
        },
        "allows explicitly discarding a ready template from its panel":
          async () => {
            const discard = jest
              .fn<() => Promise<void>>()
              .mockResolvedValue(undefined);
            const flow: FunderImportFlow = {
              kind: "template",
              phase: "ready",
              funderImport: null,
              filename: "form.pdf",
              error: null,
              busy: false,
              uploadFile: async () => {},
              retry: async () => {},
              discard,
              chooseAnotherFile: () => {},
            };
            await renderDialog(applicationContext, flow);
            await click("Use your own template");
            const panel = document.querySelector(
              '[data-testid="own-template-panel"]',
            )!;
            const discardButton = [...panel.querySelectorAll("button")].find(
              (item) =>
                item.textContent?.includes(translations["funder-discard"]),
            )!;
            await act(async () => discardButton.click());
            expect(discard).toHaveBeenCalledTimes(1);
          },
      },
      { reset: resetCase },
    ),
  30_000,
);

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(label),
  )!;

async function click(label: string) {
  await act(async () => button(label).click());
}

async function type(label: string, value: string) {
  const labelNode = [...document.querySelectorAll("label")].find((item) =>
    item.textContent?.startsWith(label),
  )!;
  const input = document.getElementById(labelNode.htmlFor)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it(
  "searches only visible funding fields",
  () =>
    cases(
      (
        [
          ["NEW funder", true],
          ["poland", true],
          ["europe", true],
          ["green cities", true],
          ["transport", true],
          ["poland mobility", true],
          ["new-funder", false],
          ["programme-internal-id", false],
          ["hidden template keyword", false],
          ["profile-only-keyword", false],
          ["region_scope", false],
        ] as const
      ).map(
        ([query, matches]) =>
          [
            `searches visible funding fields for ${query}`,
            async () => {
              await renderDialog();
              const input =
                document.querySelector<HTMLInputElement>("#funding-search")!;
              await act(async () => {
                Object.getOwnPropertyDescriptor(
                  HTMLInputElement.prototype,
                  "value",
                )!.set!.call(input, query);
                input.dispatchEvent(new Event("input", { bubbles: true }));
              });
              const funderButton = [
                ...document.querySelectorAll("nav button"),
              ].find((button) => button.textContent?.includes("New funder"));
              expect(Boolean(funderButton)).toBe(matches);
            },
          ] as const,
      ),
      { reset: resetCase },
    ),
  165_000,
);

it(
  "renders awards without invalid numeric formatting",
  () =>
    cases(
      (
        [
          ["123456.78", "123,457"],
          ["0", "0"],
          ["Negotiable", "Negotiable"],
          ["Infinity", "Infinity"],
          [null, translations["not-available"]],
          ["  ", translations["not-available"]],
        ] as const
      ).map(
        ([value, expected]) =>
          [
            `renders award ${value} without invalid numeric formatting`,
            async () => {
              await act(async () => {
                root.render(
                  <ChakraProvider value={defaultSystem}>
                    <FundingOpportunityDetails
                      opportunity={{
                        ...opportunity,
                        min_award: value,
                        max_award: "2000000",
                      }}
                      lng="en"
                    />
                  </ChakraProvider>,
                );
              });
              const label = [...container.querySelectorAll("dt")].find(
                (item) => item.textContent === translations["funding-award"],
              );
              expect(label?.nextElementSibling?.textContent).toBe(
                `${expected} – 2,000,000 EUR`,
              );
            },
          ] as const,
      ),
      { reset: resetCase },
    ),
  90_000,
);

it(
  "keeps the dialog open with the appropriate funding conflict message",
  () =>
    cases(
      (
        [
          [
            { code: "funding_template_incompatible" },
            "funding-template-incompatible",
          ],
          ["Funding selection changed", "funding-save-conflict"],
        ] as const
      ).map(
        ([detail, key]) =>
          [
            `keeps the dialog open with the appropriate funding conflict message for ${JSON.stringify(detail)}`,
            async () => {
              rejection = { status: 409, data: { detail } };
              await renderDialog();
              await click("New funder");
              await click(translations["funding-save"]);
              expect(save).toHaveBeenCalledTimes(1);
              expect(
                document.querySelector('[role="alert"]')?.textContent,
              ).toBe(translations[key]);
              expect(onClose).not.toHaveBeenCalled();
            },
          ] as const,
      ),
      { reset: resetCase },
    ),
  30_000,
);

describe("own template", () => {
  const ownTemplate = {
    id: "own-template-id",
    name: "City concept note",
    output_format: "DOCX",
    chapter_schema: [
      { chapter_ref: "summary", title: "Summary", required: true },
    ],
    required_fields: [],
  };
  const mockSavedSelection = () => {
    save.mockImplementation(() => ({ unwrap: async () => ({}) }));
  };
  beforeEach(mockSavedSelection);
  async function resetOwnTemplateCase() {
    await resetCase();
    mockSavedSelection();
  }

  it(
    "uses and replaces an own template",
    () =>
      cases(
        {
          "uses a template defined by hand without a funder": async () => {
            await renderDialog();
            await click(translations["template-own-entry"]);
            await type(
              translations["funder-field-template-name"],
              "City concept note",
            );
            await type("Chapter", "Summary");
            await click(translations["template-use-submit"]);

            // The chosen template is previewed and becomes the pending selection.
            expect(
              document.querySelector('[data-testid="own-template-details"]')
                ?.textContent,
            ).toContain(translations["template-by-hand"]);
            await click(translations["funding-save-and-draft"]);
            expect(save).toHaveBeenCalledWith({
              runId: "run",
              selection: expect.objectContaining({
                funder_id: null,
                selected_funding_opportunity_id: null,
                custom_template: {
                  template: expect.objectContaining({
                    template_name: "City concept note",
                    chapter_schema: [
                      expect.objectContaining({
                        chapter_ref: "",
                        title: "Summary",
                      }),
                    ],
                  }),
                  import_id: null,
                },
                expected_custom_template_id: null,
              }),
            });
          },
          "shows a saved own template and replaces it with a funder":
            async () => {
              await renderDialog({
                ...applicationContext,
                template: ownTemplate,
                template_source: { kind: "document", filename: "form.pdf" },
              });
              expect(
                document.querySelector('[data-testid="own-template-details"]')
                  ?.textContent,
              ).toContain(translations["template-from-file"]);
              // Nothing changed yet, so there is nothing to save.
              const saveButton = () =>
                document.querySelector<HTMLButtonElement>(
                  '[data-testid="concept-note-funding-save"]',
                )!;
              expect(saveButton().disabled).toBe(true);

              await click("New funder");
              await act(async () => saveButton().click());
              expect(save).toHaveBeenCalledWith({
                runId: "run",
                selection: expect.objectContaining({
                  funder_id: "new-funder",
                  custom_template: null,
                  expected_custom_template_id: "own-template-id",
                }),
              });
            },
        },
        { reset: resetOwnTemplateCase },
      ),
    30_000,
  );
});

async function openFilledForm() {
  await renderDialog();
  await click(translations["funder-add-entry"]);
  for (const [label, value] of [
    [translations["funder-field-name"], "Delayed funder"],
    [translations["funder-field-programme-name"], "Programme"],
    [translations["funder-field-template-name"], "Template"],
    ["Chapter", "Summary"],
  ]) {
    await type(label, value);
  }
  return button;
}

function addCatalogueRow() {
  funders = [
    ...funders.filter((f) => f.id !== "delayed"),
    {
      ...funders[0]!,
      id: "delayed",
      name: "Delayed funder",
      opportunities: [{ ...opportunity, id: "delayed-programme" }],
    },
  ];
  return { funder_id: "delayed", funding_opportunity_id: "delayed-programme" };
}

it(
  "keeps funder creation single and busy until the catalogue refreshes",
  () =>
    cases(
      {
        "blocks cancel, closing and selection changes while creation is pending":
          async () => {
            const pending =
              Promise.withResolvers<ReturnType<typeof addCatalogueRow>>();
            createFunder.mockImplementation(() => ({
              unwrap: () => pending.promise,
            }));
            const button = await openFilledForm();
            await click(translations["funder-add-submit"]);
            expect(button(translations["funder-add-submit"]).disabled).toBe(
              true,
            );
            expect(button(translations["funder-back"]).disabled).toBe(true);
            expect(button("New funder").disabled).toBe(true);
            expect(
              document.querySelector<HTMLButtonElement>(
                'button[aria-label="Close"]',
              )?.disabled,
            ).toBe(true);
            await act(async () => {
              button(translations["funder-back"]).click();
              button("New funder").click();
              document.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
              );
            });
            expect(onClose).not.toHaveBeenCalled();
            await act(async () => pending.resolve(addCatalogueRow()));
            expect(
              document.querySelector('nav button[aria-pressed="true"]')
                ?.textContent,
            ).toContain("Delayed funder");
          },
        "keeps controls busy through refresh and sends one create request":
          async () => {
            const pending = Promise.withResolvers<void>();
            refetch.mockReturnValue({ unwrap: () => pending.promise });
            createFunder.mockImplementation(() => ({
              unwrap: async () => addCatalogueRow(),
            }));
            const button = await openFilledForm();
            await click(translations["funder-add-submit"]);
            expect(
              document.querySelector('[data-testid="add-funder-form"]'),
            ).toBeNull();
            expect(button(translations["funder-add-entry"]).disabled).toBe(
              true,
            );
            expect(button(translations.cancel).disabled).toBe(true);
            await click(translations["funder-add-entry"]);
            expect(createFunder).toHaveBeenCalledTimes(1);
            await act(async () => pending.resolve());
            expect(button(translations["funder-add-entry"]).disabled).toBe(
              false,
            );
          },
        "retries a failed catalogue refresh without repeating a successful create":
          async () => {
            refetch.mockReturnValueOnce({
              unwrap: async () => {
                catalogueFailed = true;
                throw { status: 503 };
              },
            });
            createFunder.mockImplementation(() => ({
              unwrap: async () => ({
                funder_id: "delayed",
                funding_opportunity_id: "delayed-programme",
              }),
            }));
            await openFilledForm();
            await click(translations["funder-add-submit"]);
            expect(createFunder).toHaveBeenCalledTimes(1);
            expect(
              document.querySelector('[data-testid="add-funder-form"]'),
            ).toBeNull();
            expect(document.body.textContent).toContain(
              translations["funder-added-refresh-error"],
            );

            refetch.mockImplementationOnce(() => {
              catalogueFailed = false;
              addCatalogueRow();
              return { unwrap: async () => undefined };
            });
            await click(translations["try-again"]);
            expect(document.body.textContent).not.toContain(
              translations["funder-added-refresh-error"],
            );
            expect(
              document.querySelector('nav button[aria-pressed="true"]')
                ?.textContent,
            ).toContain("Delayed funder");
            expect(refetch).toHaveBeenCalledTimes(2);
            expect(createFunder).toHaveBeenCalledTimes(1);
          },
      },
      { reset: resetCase },
    ),
  45_000,
);
