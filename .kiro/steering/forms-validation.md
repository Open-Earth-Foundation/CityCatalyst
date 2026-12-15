---
inclusion: fileMatch
fileMatchPattern: '{app/src/components/**/*.tsx,app/src/hooks/**/*.ts,app/src/hooks/**/*.tsx,app/src/util/validation.ts}'
---

<!-- Mirrors .cursor/rules/forms-validation.mdc — keep both in sync. Description: react-hook-form and Zod validation patterns for forms -->
# Forms & Validation

## Client-Side Forms (react-hook-form)

```tsx
"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import FormInput from "@/components/form-input";
import { Button } from "@/components/ui/button";

// Illustrative messages: translate user-facing strings with i18next in production.
const schema = z.object({
  name: z.string().min(1, "Required"),
});
type FormData = z.infer<typeof schema>;

export function MyForm() {
  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  });

  const onSubmit = (data: FormData) => { /* ... */ };

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <FormInput label="Name" register={register} id="name" error={errors.name} />
      <Button type="submit">Save</Button>
    </form>
  );
}
```

## Form Input Components

Use `app/src/components/form-input.tsx` for text inputs; it accepts `id` and a single field `error`, plus `label` and `register`.

`app/src/components/form-select-input.tsx` is an admin/contributor role selector, not a generic select. It additionally requires `onInputChange` and `t`; its current implementation does not render the supplied `error`.

```tsx
import FormInput from "@/components/form-input";
import FormSelectInput from "@/components/form-select-input";
```

## Server-Side Validation (Zod)

Shared API request schemas live in `app/src/util/validation.ts`; route-local schemas also exist, for example in `app/src/app/api/v1/user/tokens/route.ts`. Reuse shared schemas where applicable. This partial city-schema example omits the optional geographic fields defined in the source:

```typescript
import { z } from "zod";

export const createCityRequest = z.object({
  locode: z.string().min(4),
  name: z.string().min(1),
  projectId: z.string().uuid().optional(),
});
export type CreateCityRequest = z.infer<typeof createCityRequest>;
```

For routes wrapped with `apiHandler` from `@/util/api`, thrown Zod errors reach `errorHandler` and return HTTP 400 as `{ error: { message: "Invalid request", issues: err.issues } }`. Call `.parse()` / `.parseAsync()` to throw, or explicitly handle a failed `.safeParse()` result; declaring a schema alone does not validate a request.

## Activity Forms (Complex Pattern)

Complex dynamic forms use `app/src/hooks/activity-value-form/use-activity-form.ts` — a large custom hook wrapping `useForm` with methodology-specific logic. It uses `useForm<Inputs>()` without a Zod resolver. Also inspect `app/src/hooks/activity-value-form/use-activity-validation.tsx` and `app/src/util/form-schema/` when extending activity forms.

## Conventions

- Always co-locate the Zod schema with its `type` inference: `type X = z.infer<typeof xSchema>`
- Put shared server schemas in `app/src/util/validation.ts`; keep feature-specific schemas near their consumers when appropriate.
- Client schemas can live in the component file or a nearby `schema.ts`
- Use `zodResolver` when connecting Zod schemas with react-hook-form; existing forms also use react-hook-form validation rules directly.
- Translate labels, validation messages, and button text with i18next. For numeric schemas, convert HTML input strings to numbers (for example, `register("year", { valueAsNumber: true })` with a native number input) before validating with `z.number()`.
