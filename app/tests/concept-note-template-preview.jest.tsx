/** @jest-environment jsdom */

import { expect, it } from "@jest/globals";
import {
  mockTranslation,
  setupDomShims,
  setupTestRoot,
} from "./helpers/concept-note-ui";

mockTranslation((key: string) => key);
const { ApplicationTemplatePreview } =
  await import("@/components/ConceptNoteWorkspace/funding-details");

setupDomShims();
const view = setupTestRoot();

it("renders template chapters when the API omits required fields", async () => {
  const template = {
    id: "template",
    name: "Climate investment",
    output_format: null,
    chapter_schema: [{ chapter_ref: "budget", title: "Budget" }],
  };

  await view.render(
    <ApplicationTemplatePreview
      template={template as typeof template & { required_fields: string[] }}
      lng="en"
    />,
  );
  expect(view.container.textContent).toContain("Climate investment");
  expect(view.container.textContent).toContain("Budget");
  expect(view.container.textContent).not.toContain("funding-required-fields");

  await view.render(
    <ApplicationTemplatePreview
      template={{ ...template, required_fields: ["estimated_cost"] }}
      lng="en"
    />,
  );
  expect(view.container.textContent).toContain("Estimated cost");
});
