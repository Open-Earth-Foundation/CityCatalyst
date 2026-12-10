import { readdirSync } from "node:fs";
import path from "node:path";
import { Model, Sequelize } from "sequelize";
import { initModels } from "@/models/init-models";

it("initializes and exposes the model classes used by the app", async () => {
  const sequelize = new Sequelize({ dialect: "postgres", logging: false });
  try {
    const registered = new Set<unknown>(Object.values(initModels(sequelize)));
    const initialized = new Set<unknown>(sequelize.modelManager.models);
    const modelsDir = path.resolve("src/models");
    const missing: string[] = [];
    for (const file of readdirSync(modelsDir)) {
      if (
        !file.endsWith(".ts") ||
        ["index.ts", "init-models.ts"].includes(file)
      )
        continue;
      const modelModule = await import(path.join(modelsDir, file));
      for (const [name, model] of Object.entries(modelModule)) {
        if (typeof model !== "function" || !(model.prototype instanceof Model))
          continue;
        // DataSourceI18n is the registered replacement for the older DataSource class.
        if (file === "DataSource.ts" && name === "DataSource") continue;
        if (!registered.has(model) || !initialized.has(model)) {
          missing.push(`${file}#${name}`);
        }
      }
    }
    expect(missing).toEqual([]);
  } finally {
    await sequelize.close();
  }
});
