/**
 * Builds the CRVA JSON Schema and user prompt for the pdf-extraction pipeline
 * from the adapter v0 constants (A1.2a also asks for the title), plus detail and
 * granularity rules and a field guide.
 *
 *   npx tsx scripts/crva-agentic-extraction/inputs.ts --pipeline-dir <path to pdf-extraction>
 *
 * Output: app/reports/crva-eval/agentic-extraction-inputs/crva-v0.schema.json and crva-user-prompt.md.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CRVA_CAPACITY_CATEGORIES,
  CRVA_FIELD_IDS,
  CRVA_FIELD_LABELS,
  type CrvaFieldId,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import {
  CRVA_VALUE_RULES,
  CRVA_VALUE_SHAPES,
} from "@/backend/ingest/plugins/ccra/extract-crva-fields";
import { APP_DIR } from "../crva-eval/run-adapter";

const STRING = { type: "string" };
const STRING_LIST = { type: "array", items: STRING };

function objectOf(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const NAMED_ITEM = objectOf({ name: STRING, description: STRING });
const CAPACITY_FACTOR = objectOf({
  category: { type: "string", enum: [...CRVA_CAPACITY_CATEGORIES] },
  factor: STRING,
  description: STRING,
});

/**
 * Value shapes this pipeline asks for: the v0 shapes, except A1.2a, which also asks
 * for the title (the gold keeps it; v0's `name` lost it). convert.ts maps A1.2a back.
 */
export const CRVA_AGENTIC_SHAPES: Record<CrvaFieldId, string> = {
  ...CRVA_VALUE_SHAPES,
  "A1.2a": `{"author": string, "title": string, "year": integer or null, "used_for": string or null}. One item per entry of the reference list or data sources.`,
};

/** JSON Schema of one value per field, mirroring CRVA_AGENTIC_SHAPES (pinned by test). */
export const CRVA_ITEM_SCHEMAS: Record<CrvaFieldId, object> = {
  "A1.1": STRING,
  "A1.2a": objectOf({
    author: STRING,
    title: STRING,
    year: { type: ["integer", "null"] },
    used_for: { type: ["string", "null"] },
  }),
  "A2.1a": STRING,
  "A2.1b": NAMED_ITEM,
  "A2.4a": NAMED_ITEM,
  "A2.5a": NAMED_ITEM,
  "B1.2a": NAMED_ITEM,
  "C1.1a": objectOf({ hazard: STRING, group: STRING, description: STRING }),
  "C1.2a": objectOf({ hazard: STRING, sector: STRING, description: STRING }),
  "D1.1a": CAPACITY_FACTOR,
  "D1.2a": CAPACITY_FACTOR,
  "E1.1a": objectOf({
    title: STRING,
    description: STRING,
    hazards: STRING_LIST,
    affected: STRING_LIST,
  }),
};

export function crvaJsonSchema(): Record<string, unknown> {
  const ids = CRVA_FIELD_IDS as CrvaFieldId[];
  const properties = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        type: "array",
        description: `${CRVA_FIELD_LABELS[id]}. Each item: ${CRVA_AGENTIC_SHAPES[id]}`,
        items: CRVA_ITEM_SCHEMAS[id],
      },
    ]),
  );
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties,
    required: ids,
    additionalProperties: false,
  };
}

/** Round 2 lost most Partial rows to values cut down to a name. */
export const CRVA_DETAIL_RULES: string[] = [
  `- A value keeps every number, date, period, threshold, percentage, cause and figure or table reference that its quote supports.`,
  `- Never shorten a value to a name only. Write the name, then what the report says about it.`,
  `- Where the report points to a figure or table, cite its number and title. Describe its contents only when the quoted text supports the description.`,
  `- Copy risk levels, scores and categories the report assigns. Do not assign your own.`,
  `- Return every item of the report's real lists: references, receptors, vulnerable groups, hazards, capacity factors and limits. For long lists, such as the reference list, keep going until the last entry.`,
  // Wave 1: quotes that joined a table's name cell and description cell failed the quote check.
  `- In a table, the quote is the text of one cell. Put the row's name in the value, not in the quote.`,
];

/**
 * Round 2 merged items that the gold keeps apart; wave 1 then over-split them
 * (one item per scenario, caption-only rows, a system split into its units).
 */
export const CRVA_GRANULARITY_RULES: string[] = [
  `- An item is one hazard × group, hazard × sector or hazard × area combination. Do not merge different combinations into one item.`,
  `- Scenarios, time horizons and the levels per scenario go inside that item's text, never as separate items.`,
  `- Keep the grouping the report uses: hazards, groups or sectors the report treats as one (one heading, one section, one table row) are one item.`,
  `- An item is the unit the report presents. A system, plan or programme described through its components is one item, with the components listed in its text.`,
  `- A table row, caption or heading with no content of its own is not an item. A table summarised by the report is one fact, citing the table.`,
  `- One item per reference, receptor, capacity factor or limit. Do not merge list entries.`,
];

export type CrvaExampleCity = "buenos-aires" | "seattle";

/** A worked example of a v1 rule: a report passage and the items the model should return for it. */
export interface CrvaPromptExample {
  city: CrvaExampleCity;
  /** Adapter field id, such as "A2.4a". */
  fieldId: CrvaFieldId;
  /** Page of the passage in the original PDF. */
  page: number;
  /** Copied from the OCR text of that page. */
  passage: string;
  /** Items in the pipeline shape of `fieldId`; empty for a "do not return this" example. */
  expected: unknown[];
  /** Every gold row the passage supports, as "<gold field id>/<item key>" (`A2.4`, not `A2.4a`). */
  goldRows: string[];
}

export interface CrvaPromptRule {
  /** "R1", "R2", ... */
  id: string;
  kind: "do" | "dont";
  rule: string;
  /** The error pattern this rule fixes (id and name from the CC-1290 error list). Not shown to the model. */
  fixes: string;
  examples: CrvaPromptExample[];
}

/**
 * Do's and don'ts of prompt v1 (CC-1290), one per error pattern P1 to P8 of the error doc agreed
 * with the gold owner (R1 fixes P1, and so on; P9 is code, not prompt), with worked examples. Each example lists its gold rows, which `exclude-rows.ts` leaves out
 * when the run is scored, so the examples are never graded.
 */
export const CRVA_V1_RULES: CrvaPromptRule[] = [
  {
    id: "R1",
    kind: "do",
    rule: "Before you write an item, collect what the report says about it in every section, not only in the first passage that names it. Put all of it in one item, with the figures, rates, projections, dates and qualifiers the text gives.",
    fixes: "P1 Item built from one passage; the gold joins several",
    examples: [
      {
        city: "seattle",
        fieldId: "A2.5a",
        page: 51,
        passage:
          "Extreme heat accounts for more deaths annually than any other single weather event-related hazard in the Pacific Northwest (Isaksen et al., 2016; US Department of Homeland Security, 2022). Summertime maximum temperatures in Seattle will continue to increase by 6.3°F by 2050 and 10.5°F by 2100 under RCP8.5 scenario (Raymond & Rogers, 2022) (see Extreme Heat section). King County already experiences an influx of emergency room visits and heat-related mortality during hot days and mortality is expected to increase for everyone in Seattle, (Isaksen et al., 2016). For every 1°F of warming, heat-related mortality in King County is expected to increase an average of 1.83 percent for all age groups. However, older adults will be disproportionately affected, as their heat-related mortality is expected to increase from 2.3 to 22.3 times the average (Isaksen et al., 2014).",
        expected: [
          {
            name: "Older adults",
            description:
              "Heat-related mortality is expected to increase an average of 1.83 percent for every 1°F of warming across all age groups, but older adults will be disproportionately affected: their heat-related mortality is expected to increase from 2.3 to 22.3 times the average.",
          },
        ],
        goldRows: ["A2.5a/Older adults"],
      },
      {
        city: "buenos-aires",
        fieldId: "A2.5a",
        page: 47,
        passage:
          "Los resultados obtenidos se presentan a continuación (Tabla 8 y Figura 18)\n\n|  IVSD | Nº Radios censales | % | Habitantes | % | Hogares | %  |\n| --- | --- | --- | --- | --- | --- | --- |\n|  Muy Alta | 52 | 1% | 54.723 | 2% | 16.254 | 1%  |\n|  Alta | 195 | 5% | 218.990 | 8% | 66.247 | 6%  |",
        expected: [
          {
            name: "Población con vulnerabilidad alta y muy alta (IVSD)",
            description:
              "Según el IVSD revisado, la categoría Muy Alta reúne 52 radios censales (1%), 54.723 habitantes (2%) y 16.254 hogares (1%); la categoría Alta, 195 radios censales (5%), 218.990 habitantes (8%) y 66.247 hogares (6%).",
          },
        ],
        goldRows: ["A2.5a/Población con IVSD alto y muy alto"],
      },
    ],
  },
  {
    id: "R2",
    kind: "do",
    rule: "Take every statement of something that helps the city cope (D1.1a) or that reduces its ability to cope (D1.2a), even when the report does not call it capacity or a limit. Read every sector chapter, not only an adaptive capacity section.",
    fixes:
      "P2 Capacity factors and limits missed when the report has no capacity chapter",
    examples: [
      {
        city: "seattle",
        fieldId: "D1.2a",
        page: 52,
        passage:
          "Approximately 46 percent of Seattle's households do not have access to air conditioning, suggesting that Seattle residents are not as prepared to cope with heatwaves than other cities' residents. While air conditioning and cooling capacity has increased across the city since the 2021 heat dome event, some groups such as renters, low-income households, and people who live in older housing units that may have structural challenges for air conditioning retrofits, do not have equal capacity to install air conditioning.",
        expected: [
          {
            category: "socio_economic",
            factor: "Households without air conditioning",
            description:
              "Approximately 46 percent of households do not have access to air conditioning, so residents are not as prepared to cope with heatwaves; renters, low-income households and people in older housing units do not have equal capacity to install it.",
          },
        ],
        goldRows: [
          "D1.1a/Air conditioning and cooling capacity",
          "D1.2a/Lack of air conditioning",
        ],
      },
      {
        city: "seattle",
        fieldId: "D1.1a",
        page: 62,
        passage:
          "SCL has taken measures to reduce the sensitivity and increase the reliability of their transmission system to landslides, such as building redundancy in transmission line routes and designing a higher energy load capacity for each transmission line to distribute more energy if other lines are damaged from hazards such as landslides. Additionally, the majority of SCL transmission towers are made of steel and concrete, making them less susceptible to damage during a landslide.",
        expected: [
          {
            category: "physical_environmental",
            factor: "Redundant transmission routes and higher loading design",
            description:
              "SCL built redundancy into its transmission line routes and designed a higher energy load capacity for each line, to distribute more energy if other lines are damaged by hazards such as landslides; most SCL transmission towers are steel and concrete, which makes them less susceptible to landslide damage.",
          },
        ],
        goldRows: ["D1.1a/Transmission system redundancy and design"],
      },
    ],
  },
  {
    id: "R3",
    kind: "do",
    rule: "Return one item per source, with its author, name and year. In a table of data sources, a cell or row that names several sources gives several items, each with the indicator and whether the analysis used it. The same holds when a caption, a sentence or a list names two sources. Also return the sources named outside the reference list: appendix tables, source lines of figures and tables, and the methods.",
    fixes: "P3 Data sources in tables and appendices missed or cut short",
    examples: [
      {
        city: "seattle",
        fieldId: "A1.2a",
        page: 118,
        passage:
          "|  Exposure | Sea level rise | Yes – sea level rise is directly tied to climate change | Yes | Yes | Yes | • NOAA Digital Elevation Model (2020) • NOAA Tidal Datums Interactive Sea Level Rise Data Visualizations (2018) • Puget Sound Storm Surge Modeling (2019)  |\n|  Exposure | Extreme precipitation, 2040-2069 and 2070-2099 | Yes – extreme precipitation is directly tied to climate change | Yes | Yes | No – only described in Climate Impacts chapter | University of Washington Climate Impacts Group (2022)  |",
        expected: [
          {
            author: "NOAA",
            title: "NOAA Digital Elevation Model",
            year: 2020,
            used_for:
              "Sea level rise exposure indicator, included in the analysis",
          },
          {
            author: "NOAA",
            title:
              "NOAA Tidal Datums Interactive Sea Level Rise Data Visualizations",
            year: 2018,
            used_for:
              "Sea level rise exposure indicator, included in the analysis",
          },
          {
            author: "Puget Sound Storm Surge Modeling",
            title: "Puget Sound Storm Surge Modeling",
            year: 2019,
            used_for:
              "Sea level rise exposure indicator, included in the analysis",
          },
          {
            author: "University of Washington Climate Impacts Group",
            title: "Extreme precipitation, 2040-2069 and 2070-2099",
            year: 2022,
            used_for:
              "Extreme precipitation exposure indicator, not included in the analysis and only described in the Climate Impacts chapter",
          },
        ],
        goldRows: [
          "A1.2a/Appendix A: Extreme precipitation, 2040-2069 and 2070-2099",
          "A1.2a/Appendix A: Sea level rise",
        ],
      },
      {
        city: "buenos-aires",
        fieldId: "A1.2a",
        page: 180,
        passage:
          "- Ecosistema de Gobierno Abierto BA Data\nhttps://data.buenosaires.gob.ar/\n- Información geoespacial del Instituto Geográfico Nacional (IGN)\nhttp://www.ign.gob.ar/NuestrasActividades/InformacionGeoespacial/CapasSIG\n- Infraestructura de Datos Espaciales Ciudad Autónoma de Buenos Aires\nhttps://idecaba.estadisticaciudad.gob.ar/",
        expected: [
          {
            author: "Ecosistema de Gobierno Abierto BA Data",
            title: "Ecosistema de Gobierno Abierto BA Data",
            year: null,
            used_for: null,
          },
          {
            author: "Instituto Geográfico Nacional (IGN)",
            title:
              "Información geoespacial del Instituto Geográfico Nacional (IGN)",
            year: null,
            used_for: null,
          },
          {
            author:
              "Infraestructura de Datos Espaciales Ciudad Autónoma de Buenos Aires",
            title:
              "Infraestructura de Datos Espaciales Ciudad Autónoma de Buenos Aires",
            year: null,
            used_for: null,
          },
        ],
        goldRows: [
          "A1.2a/Ecosistema de Gobierno Abierto BA Data",
          "A1.2a/Información geoespacial del IGN",
          "A1.2a/Infraestructura de Datos Espaciales CABA",
        ],
      },
    ],
  },
  {
    id: "R4",
    kind: "do",
    rule: "For each hazard and receptor, give the risk level from the table and the report's own sentence about how risk changes with the scenario, the return period or the time horizon.",
    fixes: "P4 Risk results: summary matrix missed, trend sentence dropped",
    examples: [
      {
        city: "buenos-aires",
        fieldId: "E1.1a",
        page: 166,
        passage:
          "En lo que respecta a los centros educativos, localizados por todo CABA, su afección aumenta a medida que incrementa el periodo de retorno, escenario climático y horizonte temporal. Además, su nivel de riesgo varía no solo debido al nivel de amenaza, sino también a su vulnerabilidad, que depende del tipo de centro educativo. En este sentido, los centros de primaria e infantil, caracterizados por su alta vulnerabilidad, que están situados en áreas con un mayor nivel de amenaza, registran el mayor nivel de riesgo (Figura 148 y Figura 149). Este es el caso del centro escolar de primaria localizado en la Dársena Sur, que es el único centro educativo con un nivel de riesgo “Muy Alto” en ambos periodos de retorno y bajo los distintos escenarios y horizontes temporales.",
        expected: [
          {
            title: "Inundaciones costeras sobre centros educativos",
            description:
              "La afección de los centros educativos aumenta a medida que incrementa el periodo de retorno, el escenario climático y el horizonte temporal. Los centros de primaria e infantil, de alta vulnerabilidad y situados en áreas de mayor amenaza, registran el mayor nivel de riesgo; el centro de primaria de la Dársena Sur es el único con nivel “Muy Alto” en ambos periodos de retorno y bajo los distintos escenarios y horizontes.",
            hazards: ["Inundaciones costeras"],
            affected: ["Centros educativos"],
          },
        ],
        goldRows: ["E1.1a/Inundaciones costeras (sudestadas) × Educación"],
      },
    ],
  },
  {
    id: "R5",
    kind: "do",
    rule: "A sentence about an event that already happened (a date, a named event, the past tense) is an observed impact. Take one item per hazard and sector or group, wherever it is in the report.",
    fixes: "P5 Past impacts missed",
    examples: [
      {
        city: "seattle",
        fieldId: "C1.2a",
        page: 75,
        passage:
          "The West Point Treatment Plan has historically been impacted by flooding. In February 2017, high tides and heavy rains induced electrical circuit malfunction that shut down the operating system (Department of Ecology State of Washington, 2017). This led to the release of 235 million gallons of untreated wastewater – including 30 million gallons of raw sewage – into Puget Sound (Willmsen & Mapes, 2017). This event endangered staff at the facility and caused water quality impacts for local beaches and nearshore habitats as much as a year after the event (King County, 2018; Willmsen & Mapes, 2017).",
        expected: [
          {
            hazard: "Coastal flooding and heavy rain",
            sector: "Wastewater",
            description:
              "In February 2017 high tides and heavy rains caused an electrical circuit malfunction that shut down the operating system of the West Point Treatment Plant, releasing 235 million gallons of untreated wastewater, including 30 million gallons of raw sewage, into Puget Sound; water quality impacts on local beaches and nearshore habitats lasted as much as a year.",
          },
        ],
        goldRows: [
          "C1.2a/Wastewater × Coastal flooding and heavy rain (2017 West Point)",
        ],
      },
    ],
  },
  {
    id: "R6",
    kind: "dont",
    rule: "When one passage covers several sectors, groups or hazards, each item keeps only the part about its own sector, group or hazard. Do not copy the text of a neighbouring item into a value.",
    fixes: "P6 One paragraph copied into several items",
    examples: [
      {
        city: "buenos-aires",
        fieldId: "C1.2a",
        page: 71,
        passage:
          "En lo que respecta a las inundaciones fluviales, los elementos expuestos son similares. Destacan los comercios y domicilios del barrio de las Flores, Belgrano, Caballito y Villa Crespo, que se han visto con frecuencia anegados debido al desborde de los arroyos (entubados) de Maldonado y Vega. Ejemplo de ello es la inundación ocurrida en el año 2012, en la cual se registraron 145 mm de lluvia y desbordaron el arroyo Vega afectando a los comercios, calles y viviendas en Belgrano (DesInventar, 2020).",
        expected: [
          {
            hazard: "Inundaciones fluviales",
            sector: "Industria y comercio",
            description:
              "Los comercios de los barrios de las Flores, Belgrano, Caballito y Villa Crespo se han visto con frecuencia anegados por el desborde de los arroyos entubados de Maldonado y Vega. En 2012, con 145 mm de lluvia, el arroyo Vega desbordó y afectó a los comercios en Belgrano.",
          },
          {
            hazard: "Inundaciones fluviales",
            sector: "Hábitat urbano",
            description:
              "Los domicilios de esos barrios se han visto con frecuencia anegados por el desborde de los arroyos entubados de Maldonado y Vega. En 2012, con 145 mm de lluvia, el arroyo Vega desbordó y afectó a las calles y viviendas en Belgrano.",
          },
        ],
        goldRows: [
          "C1.2a/Inundaciones fluviales y pluviales × Hábitat urbano",
          "C1.2a/Inundaciones fluviales y pluviales × Industria y comercio",
        ],
      },
    ],
  },
  {
    id: "R7",
    kind: "dont",
    rule: "Do not return a method indicator, a statistic from the socioeconomic profile or a note about missing data as a vulnerable group, a sector or a limit to adaptive capacity. An indicator of an index is not a vulnerable group. A note that an indicator has no data is about the study's method, not a limit to the city's adaptive capacity. A2.4 describes the sector or system itself, not the city's economy or health profile.",
    fixes: "P7 Value in the wrong field",
    examples: [
      {
        city: "buenos-aires",
        fieldId: "A2.5a",
        page: 47,
        passage:
          "|  Condiciones Habitacionales | Vivienda | Hacinamiento crítico | % Tres o más personas en habitación de la misma vivienda  |\n|   |  Servicios Básicos | Falta de acceso a la red pública de agua potable | % de viviendas sin acceso a red pública de agua.  |\n|   |   |  Falta de acceso a desagües cloacales | % de viviendas con descarga de aguas residuales sanitarias sin conexión a la red pública cloacal  |\n|  Condiciones Económicas | Trabajo | Desocupados | % de población mayor a 18 años desocupada  |\n|   |  Educación | Nivel educativo de los jefes del hogar | % de personas sin secundario completo  |\n\nTabla 7. Indicadores elegidos para construir el IVSD revisado (Elaboración propia)",
        expected: [],
        goldRows: [],
      },
      {
        city: "seattle",
        fieldId: "D1.2a",
        page: 137,
        passage:
          "|  Indicator | Vulnerability Element | Relevance & Considerations  |\n| --- | --- | --- |\n|  People who are houseless | Sensitivity | No high-quality spatial data available  |\n|  Cultural and community centers | Adaptive Capacity | Limited data available  |\n|  Social cohesion | Adaptive Capacity | Limited data available  |",
        expected: [],
        goldRows: [],
      },
    ],
  },
  {
    id: "R8",
    kind: "do",
    rule: "A report may have no section for a field. Then look for its items across the whole report: physical features where hazards are explained, secondary hazards where impacts are described. Return an item for each one the report names, even when it gets one sentence.",
    fixes: "P8 Items scattered through the report missed",
    examples: [
      {
        city: "buenos-aires",
        fieldId: "B1.2a",
        page: 72,
        passage:
          "La aparición de periodos de sequía ha afectado también al área de estudio ocasionando pérdidas indirectas sobre el precio de los alimentos de la ciudad de Buenos Aires (Celis et al., 2008).\n\nEn la provincia de Buenos Aires, se han registrado sequías los años 1879, 1883, 1910, 1917, 1918, 1921, 1925, 1929, 1930, 1936, 1937, 1938, 1939, 1950, 1952, 1954, 1955, 1956, 1959, 1960, 1962, 1963, 1967, 1968, 1970, 1971, 1972, 1974, 1975, 1976, 1977, 1979, 1981, 1983, 1988, 1989, 1995, 1996, 1997, 1998, 1999, 2004, 2005, 2006, 2007 y 2008. Las más graves fueron las que se produjeron en 1974, 1989, 1995, 1996, 1999 y 2008, que afectaron a la disponibilidad hídrica de la provincia y la producción agropecuaria, generando un impacto económico significativo (Scarpati y Capriolo, 2012).",
        expected: [
          {
            name: "Sequías",
            description:
              "Los periodos de sequía han afectado al área de estudio y han causado pérdidas indirectas sobre el precio de los alimentos de la ciudad. En la provincia se han registrado sequías entre 1879 y 2008; las más graves fueron las de 1974, 1989, 1995, 1996, 1999 y 2008, que afectaron a la disponibilidad hídrica y a la producción agropecuaria, con un impacto económico significativo.",
          },
        ],
        goldRows: ["B1.2a/Sequías"],
      },
      {
        city: "seattle",
        fieldId: "A2.1b",
        page: 27,
        passage:
          "Landslides are likely to occur in areas with steep slopes, such as in the Delridge and Interbay areas, especially in winter and spring months when heavy precipitation events typically occur (Strauch et al., 2019).",
        expected: [
          {
            name: "Steep slopes",
            description:
              "Landslides are likely to occur in areas with steep slopes, such as Delridge and Interbay, especially in winter and spring months when heavy precipitation events typically occur.",
          },
        ],
        goldRows: ["A2.1b/Steep slopes (Delridge, Interbay)"],
      },
    ],
  },
];

/** The gold rows used as examples in one city, sorted and without repeats. */
export function exampleGoldRows(
  city: CrvaExampleCity,
  rules: readonly CrvaPromptRule[] = CRVA_V1_RULES,
): string[] {
  const rows = rules.flatMap((rule) =>
    rule.examples.filter((e) => e.city === city).flatMap((e) => e.goldRows),
  );
  return [...new Set(rows)].sort();
}

/** The rules and their examples as the model sees them: no city, gold rows or error pattern. */
export function v1RulesMarkdown(
  rules: readonly CrvaPromptRule[] = CRVA_V1_RULES,
): string {
  return rules
    .map((rule) =>
      [
        `${rule.kind === "do" ? "Do" : "Don't"}: ${rule.rule}`,
        ...rule.examples.map((e) =>
          [
            `Page ${e.page}:`,
            `<passage>${e.passage}</passage>`,
            `Expected ${e.fieldId}: ${JSON.stringify(e.expected)}`,
          ].join("\n"),
        ),
      ].join("\n\n"),
    )
    .join("\n\n");
}

/**
 * v1 answer style (gold owner, 2026-12-03): a value reads without the PDF open, so these
 * detail rules replace the ones that ask for table and figure references.
 */
const V1_DETAIL_REPLACEMENTS: Record<string, string> = {
  "- A value keeps every number": `- A value keeps every number, date, period, threshold, percentage and cause that its quote supports.`,
  "- Where the report points to a figure or table": `- Write each value so a person understands it without the PDF open. Do not cite table, figure or page numbers in a value. Say what a table or figure shows only when the quoted text supports it.`,
};

/** The detail rules for the given options. */
export function detailRules(options: PromptOptions = {}): string[] {
  if (options.v1Rules === false) return CRVA_DETAIL_RULES;
  return CRVA_DETAIL_RULES.map((rule) => {
    const start = Object.keys(V1_DETAIL_REPLACEMENTS).find((key) =>
      rule.startsWith(key),
    );
    return start ? V1_DETAIL_REPLACEMENTS[start] : rule;
  });
}

/** Prompt variants. */
export interface PromptOptions {
  /**
   * Prompt v1 (CC-1290), on unless false: the do's, don'ts and examples, the answer
   * style without table and figure references, and the wider capacity fields. False
   * gives the prompt without them, the baseline of the v1 comparison.
   */
  v1Rules?: boolean;
  /**
   * C1 split (wave 2.7), on unless false: the grouping rule keeps only hazards
   * together, and sectors or groups named together become one item each. Default
   * since BA gold v2 (2026-11-20), which keeps groups named together as separate
   * rows; false gives the wave 2.6 rules.
   */
  c1Split?: boolean;
}

const GROUPING_RULE = CRVA_GRANULARITY_RULES.findIndex((r) =>
  r.startsWith("- Keep the grouping the report uses:"),
);

/** The granularity rules for the given options. */
export function granularityRules(options: PromptOptions = {}): string[] {
  if (options.c1Split === false) return CRVA_GRANULARITY_RULES;
  return CRVA_GRANULARITY_RULES.flatMap((rule, i) =>
    i === GROUPING_RULE
      ? [
          `- Keep the grouping the report uses for hazards: hazards the report treats as one stay one item (one heading, one section).`,
          `- When one passage or table row names several sectors or groups for the same impact, return one item per sector or group, each with the same quote.`,
        ]
      : [rule],
  );
}

const C1_SINGLE: Partial<Record<CrvaFieldId, string>> = {
  "C1.1a": "The group is a single group, never a list.",
  "C1.2a": "The sector is a single sector, never a list.",
};

export interface CrvaFieldGuide {
  definition: string;
  notThis: string;
}

/** What belongs in each field and what does not; round 2 confused C1/D1/E1. */
export const CRVA_FIELD_GUIDE: Record<CrvaFieldId, CrvaFieldGuide> = {
  "A1.1": {
    definition:
      "The area the assessment covers, as the report defines it, with the section that defines it and the number and title of the boundary or location map.",
    notThis:
      "A general description of the city's neighbours or geography (that is A2.1a or A2.1b).",
  },
  "A1.2a": {
    definition:
      "Each entry of the report's reference list, bibliography or data sources: author or institution, full title and year (null when the entry has no date).",
    notThis:
      "The report itself, or a source named only in passing without a reference entry.",
  },
  "A2.1a": {
    definition:
      "The city's location and context: status (capital), region, boundaries, administrative divisions, and the number and title of the location map.",
    notThis:
      "Physical features such as rivers or relief (A2.1b), or the assessment boundary (A1.1).",
  },
  "A2.1b": {
    definition:
      "Physical geography features (rivers, coast, relief, soils) with the figures the report gives and their effect on risk.",
    notThis: "Administrative location (A2.1a) or the hazard itself (B1.2a).",
  },
  "A2.4a": {
    definition:
      "Each sensitive receptor or sector the assessment analyses, with how the report describes or measures it.",
    notThis:
      "Vulnerable population groups (A2.5a) or impacts on the sector (C1.2a).",
  },
  "A2.5a": {
    definition:
      "Each vulnerable group of people, with why the report says it is vulnerable and the numbers it gives (share, people, rate).",
    notThis:
      "A sector or receptor (A2.4a), or an observed impact on the group (C1.1a).",
  },
  "B1.2a": {
    definition:
      "Each hazard the report describes, including secondary hazards it mentions but does not assess in depth, with its definition, thresholds, season or period, and causes as the report states them.",
    notThis: "Impacts of the hazard (C1) or its assessed risk level (E1.1a).",
  },
  "C1.1a": {
    definition:
      "An observed (past) impact of a hazard on a vulnerable group of people (age, gender, income, health), with the event, date and figures.",
    notThis:
      "An impact on a sector, service or the population as a whole (C1.2a), or a projected risk (E1.1a).",
  },
  "C1.2a": {
    definition:
      "An observed (past) impact of a hazard on a sector or receptor (population as a whole, energy, transport, housing, economy), with the event, date and figures.",
    notThis:
      "An impact on a specific vulnerable group (C1.1a), or a projected risk level (E1.1a).",
  },
  "D1.1a": {
    definition:
      "Existing adaptive capacity, as the report's adaptive capacity analysis presents it: institutions, plans, systems, works or resources that help the city respond to hazards.",
    notThis:
      "A weakness or gap (D1.2a), a future measure the report only recommends, or a baseline description of services or infrastructure that the report does not present as adaptive capacity.",
  },
  "D1.2a": {
    definition:
      "Limits to adaptive capacity, as the report's adaptive capacity analysis presents them: what reduces the city's or a group's ability to cope or adapt (social gaps, strained infrastructure, missing data or resources).",
    notThis:
      "Causes of the hazard (rain, wind, sea level, temperature), the hazard's impacts, or a baseline description of the city that the report does not present as a limit to adaptive capacity.",
  },
  "E1.1a": {
    definition:
      "The assessed risk level per hazard × receptor, group or area, from the risk results (tables, maps, text): the level, scenario, time horizon and share of area or elements as the report gives them.",
    notThis:
      "Impact sentences, past events or vulnerability descriptions without an assessed risk level.",
  },
};

/**
 * v1 field guide: location fields no longer ask for map numbers, the capacity fields
 * take statements the report does not call capacity (R2), and A1.2a takes the sources
 * named outside the reference list (R3).
 */
export const CRVA_FIELD_GUIDE_V1: Record<CrvaFieldId, CrvaFieldGuide> = {
  ...CRVA_FIELD_GUIDE,
  "A1.2a": {
    definition:
      "Each source the report uses: an entry of its reference list, bibliography or data sources, or a source named in an appendix table, a source line of a figure or table, or the methods. Give author or institution, full title and year (null when the report gives no date).",
    notThis:
      "The report itself, or an organisation or document the report mentions but does not use as a source of information.",
  },
  "A1.1": {
    ...CRVA_FIELD_GUIDE["A1.1"],
    definition: "The area the assessment covers, as the report defines it.",
  },
  "A2.1a": {
    ...CRVA_FIELD_GUIDE["A2.1a"],
    definition:
      "The city's location and context: status (capital), region, boundaries and administrative divisions.",
  },
  "D1.1a": {
    definition:
      "Existing adaptive capacity: institutions, plans, systems, works, resources or conditions that help the city respond to hazards, whether or not the report calls them capacity.",
    notThis:
      "A weakness or gap (D1.2a), or a future measure the report only recommends.",
  },
  "D1.2a": {
    definition:
      "Limits to adaptive capacity: what reduces the city's or a group's ability to cope or adapt (social gaps, strained infrastructure, missing data or resources), whether or not the report calls it a limit.",
    notThis:
      "Causes of the hazard (rain, wind, sea level, temperature) or the hazard's impacts.",
  },
};

/** The field guide for the given fields (all 12 by default). */
export function fieldGuideMarkdown(
  ids: readonly CrvaFieldId[] = CRVA_FIELD_IDS as CrvaFieldId[],
  options: PromptOptions = {},
  guides: Record<CrvaFieldId, CrvaFieldGuide> = CRVA_FIELD_GUIDE,
): string {
  return ids
    .map((id) => {
      const guide = guides[id];
      return [
        `### ${id} (${CRVA_FIELD_LABELS[id]})`,
        `Belongs: ${guide.definition}${options.c1Split !== false && C1_SINGLE[id] ? ` ${C1_SINGLE[id]}` : ""}`,
        `Does not belong: ${guide.notThis}`,
      ].join("\n");
    })
    .join("\n\n");
}

/**
 * The pipeline's default user prompt plus the v0 value rules (so the v0 quote check is
 * fair), the detail and granularity rules, and the field guide.
 */
export function crvaUserPrompt(
  defaultUserPrompt: string,
  options: PromptOptions = {},
): string {
  const v1 =
    options.v1Rules !== false && CRVA_V1_RULES.length > 0
      ? [`<dos_and_donts version="v1">\n${v1RulesMarkdown()}\n</dos_and_donts>`]
      : [];
  return (
    [
      defaultUserPrompt.trimEnd(),
      `<value_rules>\n${CRVA_VALUE_RULES.join("\n")}\n</value_rules>`,
      `<detail_rules>\n${detailRules(options).join("\n")}\n</detail_rules>`,
      `<granularity_rules>\n${granularityRules(options).join("\n")}\n</granularity_rules>`,
      ...v1,
      `<field_guide>\n${fieldGuideMarkdown(undefined, options, options.v1Rules === false ? CRVA_FIELD_GUIDE : CRVA_FIELD_GUIDE_V1)}\n</field_guide>`,
    ].join("\n\n") + "\n"
  );
}

async function main() {
  const i = process.argv.indexOf("--pipeline-dir");
  const pipelineDir = i >= 0 ? process.argv[i + 1] : undefined;
  if (!pipelineDir) throw new Error("Missing --pipeline-dir");
  const defaultUserPrompt = await readFile(
    path.join(pipelineDir, "extractor", "prompts", "user.md"),
    "utf8",
  );
  const outDir = path.join(
    APP_DIR,
    "reports",
    "crva-eval",
    "agentic-extraction-inputs",
  );
  await mkdir(outDir, { recursive: true });
  await writeFile(
    path.join(outDir, "crva-v0.schema.json"),
    JSON.stringify(crvaJsonSchema(), null, 2),
  );
  await writeFile(
    path.join(outDir, "crva-user-prompt.md"),
    crvaUserPrompt(defaultUserPrompt),
  );
  console.log(`Wrote ${outDir}`);
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exitCode = 1;
  });
}
