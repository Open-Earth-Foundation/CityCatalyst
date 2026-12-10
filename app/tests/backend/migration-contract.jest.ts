import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const directory = path.resolve("migrations");
const loadMigration = createRequire(path.resolve("package.json"));

describe("Sequelize CLI migration discovery", () => {
  const files = readdirSync(directory).filter((name) => !name.startsWith("."));

  it.each(files)("%s exposes forward and rollback entry points", (name) => {
    expect(path.extname(name)).toBe(".cjs");
    const migration = loadMigration(path.join(directory, name));
    expect(typeof migration.up).toBe("function");
    expect(typeof migration.down).toBe("function");
  });
});
