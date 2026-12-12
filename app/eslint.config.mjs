import { defineConfig, globalIgnores } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import i18next from "eslint-plugin-i18next";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import reactCompiler from "eslint-plugin-react-compiler";

// Package boundaries for the modular monolith.
// Each package may import only the packages listed here, and only through
// "@/modules/<package>" or, for server-only code, "@/modules/<package>/server". Severity is "warn" until CC-1184 has moved code into
// src/modules/; its last ticket switches it to "error".
const MODULE_DEPS = {
  shared: [],
  "ui-kit": ["shared"],
  identity: ["ui-kit", "shared"],
  events: ["identity", "ui-kit", "shared"],
  tenancy: ["identity", "events", "ui-kit", "shared"],
  registry: ["identity", "tenancy", "ui-kit", "shared"],
  records: ["identity", "tenancy", "ui-kit", "shared"],
  ghgi: [
    "identity",
    "tenancy",
    "registry",
    "records",
    "events",
    "ui-kit",
    "shared",
  ],
  ingestion: [
    "ghgi",
    "identity",
    "tenancy",
    "registry",
    "records",
    "events",
    "ui-kit",
    "shared",
  ],
  plan: [
    "ghgi",
    "ingestion",
    "identity",
    "tenancy",
    "registry",
    "records",
    "events",
    "ui-kit",
    "shared",
  ],
  shell: [
    "plan",
    "ghgi",
    "ingestion",
    "identity",
    "tenancy",
    "registry",
    "records",
    "events",
    "ui-kit",
    "shared",
  ],
};
const MODULE_BOUNDARY_SEVERITY = "warn";
const noDeepModuleImport = {
  regex: "^@/modules/[^/]+/(?!server$).+",
  message:
    'Import a package only through its front door, "@/modules/<package>" or "@/modules/<package>/server". Inside a package, use relative imports.',
};
const moduleBoundaries = [
  {
    files: ["src/**/*.{ts,tsx,js,jsx}"],
    rules: {
      "no-restricted-imports": [
        MODULE_BOUNDARY_SEVERITY,
        { patterns: [noDeepModuleImport] },
      ],
    },
  },
  ...Object.entries(MODULE_DEPS).map(([pkg, allowed]) => {
    const forbidden = Object.keys(MODULE_DEPS).filter(
      (other) => other !== pkg && !allowed.includes(other),
    );
    const patterns = [noDeepModuleImport];
    if (forbidden.length > 0) {
      patterns.push({
        regex: `^@/modules/(${forbidden.join("|")})(/server)?$`,
        message: `The "${pkg}" package may not import this package. Allowed: ${allowed.join(", ") || "none"}.`,
      });
    }
    return {
      files: [`src/modules/${pkg}/**/*.{ts,tsx,js,jsx}`],
      rules: {
        "no-restricted-imports": [MODULE_BOUNDARY_SEVERITY, { patterns }],
      },
    };
  }),
];

// Project conventions. Each concern is its own copy of a core rule under the
// "conventions" plugin: flat config replaces (does not merge) a rule's options
// when two config objects set it for the same file, and the module-boundary
// rule above has to stay at its own severity, so sharing
// no-restricted-imports / no-restricted-syntax would silently drop one of them.
// Existing violations are recorded in eslint-suppressions.json.
const conventionRules = Object.fromEntries(
  [
    ["i18n-client-import", "no-restricted-imports"],
    ["ui-wrapper-import", "no-restricted-imports"],
    ["s3-presigner-import", "no-restricted-imports"],
    ["webhook-delivery-import", "no-restricted-imports"],
    ["webhook-signature-import", "no-restricted-imports"],
    ["feature-flag-access", "no-restricted-syntax"],
    ["no-console", "no-restricted-syntax"],
    ["api-route", "no-restricted-syntax"],
    ["no-raw-hex-color", "no-restricted-syntax"],
  ].map(([name, core]) => [name, builtinRules.get(core)]),
);

const SRC = "src/**/*.{ts,tsx,js,jsx}";

// Wrappers in src/components/ui that nearly all call sites already use, with
// the @chakra-ui/react names they replace.
const UI_WRAPPERS = {
  accordion: [
    "AccordionItem",
    "AccordionItemContent",
    "AccordionItemTrigger",
    "AccordionRoot",
  ],
  avatar: ["Avatar", "AvatarGroup"],
  breadcrumb: [
    "BreadcrumbCurrentLink",
    "BreadcrumbEllipsis",
    "BreadcrumbLink",
    "BreadcrumbRoot",
  ],
  dialog: [
    "DialogActionTrigger",
    "DialogBackdrop",
    "DialogBody",
    "DialogCloseTrigger",
    "DialogContent",
    "DialogDescription",
    "DialogFooter",
    "DialogHeader",
    "DialogRoot",
    "DialogTitle",
    "DialogTrigger",
  ],
  drawer: [
    "DrawerActionTrigger",
    "DrawerBackdrop",
    "DrawerBody",
    "DrawerCloseTrigger",
    "DrawerContent",
    "DrawerDescription",
    "DrawerFooter",
    "DrawerHeader",
    "DrawerRoot",
    "DrawerTitle",
    "DrawerTrigger",
  ],
  "file-upload": [
    "FileUploadClearTrigger",
    "FileUploadDropzone",
    "FileUploadLabel",
    "FileUploadList",
    "FileUploadRoot",
    "FileUploadTrigger",
  ],
  menu: [
    "MenuArrow",
    "MenuCheckboxItem",
    "MenuContent",
    "MenuContextTrigger",
    "MenuItem",
    "MenuItemCommand",
    "MenuItemGroup",
    "MenuItemText",
    "MenuRadioItem",
    "MenuRadioItemGroup",
    "MenuRoot",
    "MenuSeparator",
    "MenuTrigger",
    "MenuTriggerItem",
  ],
  "native-select": ["NativeSelectField", "NativeSelectRoot"],
  "number-input": [
    "NumberInputLabel",
    "NumberInputRoot",
    "NumberInputScrubber",
  ],
  "progress-circle": ["ProgressCircleRoot", "ProgressCircleValueText"],
  select: [
    "SelectContent",
    "SelectItem",
    "SelectItemGroup",
    "SelectItemText",
    "SelectLabel",
    "SelectRoot",
    "SelectTrigger",
    "SelectValueText",
  ],
  slider: ["Slider"],
  switch: ["Switch"],
  toaster: ["Toaster"],
  tooltip: ["Tooltip"],
};

// These Chakra exports are namespaces. Check their members individually so
// callers can still use parts that the project does not wrap.
const CHAKRA_NAMESPACES = new Set(["Avatar", "Slider", "Switch", "Tooltip"]);
const COMPOUND_UI_WRAPPERS = new Map(
  Object.entries(UI_WRAPPERS).map(([wrapper, names]) => [
    wrapper.replace(/(^|-)([a-z])/g, (_, _separator, letter) =>
      letter.toUpperCase(),
    ),
    { wrapper, names: new Set(names) },
  ]),
);
COMPOUND_UI_WRAPPERS.set("RadioGroup", {
  wrapper: "radio",
  names: new Set(["RadioGroupRoot"]),
});

conventionRules["ui-wrapper-compound"] = {
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "@chakra-ui/react") return;
        const bindings = context.sourceCode.getDeclaredVariables(node);
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") continue;
          const family = specifier.imported.name ?? specifier.imported.value;
          const equivalent = COMPOUND_UI_WRAPPERS.get(family);
          if (!equivalent) continue;

          const binding = bindings.find(
            ({ name }) => name === specifier.local.name,
          );
          for (const { identifier } of binding?.references ?? []) {
            const member = identifier.parent;
            if (
              !["JSXMemberExpression", "MemberExpression"].includes(
                member.type,
              ) ||
              member.object !== identifier ||
              (member.computed && member.property.type !== "Literal") ||
              member.parent.type === "JSXClosingElement"
            ) {
              continue;
            }
            const part = member.property.name ?? member.property.value;
            if (!equivalent.names.has(family + part)) continue;
            const replacement =
              family === "RadioGroup" ? family : family + part;
            context.report({
              node: member,
              message: `Import ${replacement} from "@/components/ui/${equivalent.wrapper}", the project wrapper.`,
            });
          }
        }
      },
    };
  },
};

const HEX_COLOR =
  "/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/";
const COLOR_PROPS =
  "/^(color|bg|background|bgColor|backgroundColor|border[A-Z][A-Za-z]*Color|borderColor|borderBlockColor|borderInlineColor|outlineColor|ringColor|focusRingColor|accentColor|caretColor|textDecorationColor|fill|stroke|stopColor|floodColor|lightingColor|scrollbarColor|columnRuleColor|textShadowColor|WebkitTextFillColor|WebkitTextStrokeColor)$/";
const COLOR_VALUE = `:matches(Literal[value=${HEX_COLOR}], TemplateLiteral:has(TemplateElement[value.raw=${HEX_COLOR}]))`;
const HEX_COLOR_MESSAGE =
  'Do not hard-code hex colours in JSX props. Use a Chakra semantic token (e.g. color="content.primary", defined in src/lib/theme/recipes/app-theme.ts), or add one there.';
const FEATURE_FLAG_KEYS = "/^(NEXT_PUBLIC_FEATURE_FLAGS|qa_feature_flags)$/";
const FEATURE_FLAG_MESSAGE =
  'Do not read feature flags directly. Use hasFeatureFlag(FeatureFlags.X) (client) or hasServerFeatureFlag(FeatureFlags.X) (server) from "@/modules/shared".';

const conventions = [
  { plugins: { conventions: { rules: conventionRules } } },
  {
    files: [SRC],
    ignores: ["src/i18n/**", "src/modules/shared/i18n/**"],
    rules: {
      "conventions/i18n-client-import": [
        "error",
        {
          paths: [
            {
              name: "react-i18next",
              importNames: ["useTranslation"],
              message:
                'Import useTranslation from "@/i18n/client"; it binds the app\'s i18next instance and language detection.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [SRC],
    ignores: ["src/components/ui/**"],
    rules: {
      "conventions/ui-wrapper-compound": "error",
      "conventions/ui-wrapper-import": [
        "error",
        {
          paths: Object.entries(UI_WRAPPERS).flatMap(([wrapper, names]) => {
            const importNames = names.filter(
              (name) => !CHAKRA_NAMESPACES.has(name),
            );
            return importNames.length
              ? [
                  {
                    name: "@chakra-ui/react",
                    importNames,
                    message: `Import this component from "@/components/ui/${wrapper}", the project wrapper, not from "@chakra-ui/react".`,
                  },
                ]
              : [];
          }),
        },
      ],
    },
  },
  {
    files: [SRC],
    ignores: ["src/backend/InventoryFileStorageService.ts"],
    rules: {
      "conventions/s3-presigner-import": [
        "error",
        {
          paths: [
            {
              name: "@aws-sdk/s3-request-presigner",
              message:
                "Do not presign S3 URLs here. Add a method to src/backend/InventoryFileStorageService.ts and call that.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [SRC],
    ignores: [
      "src/backend/webhooks/**",
      "src/app/api/v1/cron/process-webhook-deliveries/route.ts",
    ],
    rules: {
      "conventions/webhook-delivery-import": [
        "error",
        {
          patterns: [
            {
              regex: "(^|/)WebhookDeliveryService$",
              message:
                'Webhook delivery runs only from the process-webhook-deliveries cron. To send a webhook, call WebhookService.emitForCity() from "@/backend/webhooks/WebhookService".',
            },
          ],
        },
      ],
    },
  },
  {
    files: [SRC],
    ignores: ["src/backend/webhooks/**"],
    rules: {
      "conventions/webhook-signature-import": [
        "error",
        {
          patterns: [
            {
              regex: "(^|/)webhook-signature$",
              message:
                "Webhook payloads are signed only inside src/backend/webhooks. Put signing or verification logic there instead of importing webhook-signature.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [SRC],
    ignores: [
      "src/modules/shared/feature-flags.ts",
      "src/modules/shared/runtime-env/**",
    ],
    rules: {
      "conventions/feature-flag-access": [
        "error",
        {
          selector: `Literal[value=${FEATURE_FLAG_KEYS}]`,
          message: FEATURE_FLAG_MESSAGE,
        },
        {
          selector: `TemplateElement[value.raw=${FEATURE_FLAG_KEYS}]`,
          message: FEATURE_FLAG_MESSAGE,
        },
        {
          selector: "Identifier[name='NEXT_PUBLIC_FEATURE_FLAGS']",
          message: FEATURE_FLAG_MESSAGE,
        },
      ],
    },
  },
  {
    files: [SRC],
    // feature-flags.ts prints QA overrides to the browser devtools console on purpose.
    ignores: ["src/modules/shared/feature-flags.ts"],
    rules: {
      "conventions/no-console": [
        "error",
        {
          selector: "CallExpression[callee.object.name='console']",
          message:
            'Use logger from "@/modules/shared" (e.g. logger.error({ err }, "message")) instead of console.',
        },
      ],
    },
  },
  {
    files: ["src/app/api/**/route.{js,jsx,ts,tsx}"],
    rules: {
      "conventions/api-route": [
        "error",
        {
          selector: "ThrowStatement > NewExpression[callee.name='Error']",
          message:
            'Throw an http-errors error (e.g. throw new createHttpError.BadRequest("...")) so apiHandler returns the right status instead of a 500.',
        },
        {
          selector:
            "CallExpression:matches([callee.name='getServerSession'], [callee.property.name='getServerSession'])",
          message:
            "Do not call getServerSession in a route. Use the session apiHandler passes to the handler: apiHandler(async (req, { session }) => ...).",
        },
      ],
    },
  },
  {
    files: ["src/**/*.{jsx,tsx}"],
    // Emails are rendered for mail clients, which cannot resolve Chakra tokens.
    ignores: ["src/lib/theme/**", "src/lib/emails/**"],
    rules: {
      "conventions/no-raw-hex-color": [
        "error",
        {
          selector: `JSXAttribute[name.name=${COLOR_PROPS}] Literal[value=${HEX_COLOR}]`,
          message: HEX_COLOR_MESSAGE,
        },
        {
          selector: `JSXAttribute[name.name=${COLOR_PROPS}] TemplateElement[value.raw=${HEX_COLOR}]`,
          message: HEX_COLOR_MESSAGE,
        },
        {
          selector: `JSXAttribute[name.name=/^(style|css|svgAttributes|_[a-z][A-Za-z0-9]*)$/] Property:matches([key.name=${COLOR_PROPS}], [key.value=${COLOR_PROPS}]) > ${COLOR_VALUE}`,
          message: HEX_COLOR_MESSAGE,
        },
        {
          selector: `JSXAttribute AssignmentExpression[left.object.property.name='style'][left.property.name=${COLOR_PROPS}] > ${COLOR_VALUE}`,
          message: HEX_COLOR_MESSAGE,
        },
      ],
    },
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  reactCompiler.configs.recommended,
  i18next.configs["flat/recommended"],
  globalIgnores([
    "node_modules/**",
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "next-env.d.ts",
  ]),
  {
    // Pin the React version instead of "detect" (eslint-config-next's default):
    // eslint-plugin-react's auto-detection calls context.getFilename(), which
    // doesn't exist on ESLint 9's flat-config context object and throws.
    settings: {
      react: {
        version: "19.2.8",
      },
    },
  },
  {
    rules: {
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  ...moduleBoundaries,
  ...conventions,
  {
    // .cjs files are explicitly CommonJS — require() is the only valid
    // syntax there, ESM import statements aren't legal in this extension.
    files: ["**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
]);

export default eslintConfig;
