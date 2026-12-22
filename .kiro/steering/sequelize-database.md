---
inclusion: fileMatch
fileMatchPattern: '{app/src/models/**/*.ts,app/migrations/**/*.cjs,app/seeders/**/*.cjs}'
---

<!-- Mirrors .cursor/rules/sequelize-database.mdc — keep both in sync. Description: Sequelize model, migration, and seed patterns for PostgreSQL -->
# Sequelize Database Patterns

## Model Definition

Models are defined as classes extending `Model` in `app/src/models/`. Paths in code comments below are relative to `app/`:

```typescript
// src/models/MyEntity.ts
import { DataTypes, Model, Optional, Sequelize } from "sequelize";

export interface MyEntityAttributes {
  entityId: string;
  name: string;
  created?: Date;
  lastUpdated?: Date;
}
export type MyEntityCreationAttributes = Optional<
  MyEntityAttributes, "entityId" | "created" | "lastUpdated"
>;

export class MyEntity
  extends Model<MyEntityAttributes, MyEntityCreationAttributes>
  implements MyEntityAttributes
{
  declare entityId: string;
  declare name: string;
  declare created?: Date;
  declare lastUpdated?: Date;

  static initModel(sequelize: Sequelize): typeof MyEntity {
    MyEntity.init(
      {
        entityId: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4, field: "entity_id" },
        name: { type: DataTypes.STRING(255), allowNull: false },
        created: { type: DataTypes.DATE, field: "created" },
        lastUpdated: { type: DataTypes.DATE, field: "last_updated" },
      },
      {
        sequelize, tableName: "MyEntity", schema: "public", timestamps: true,
        createdAt: "created", updatedAt: "lastUpdated",
      },
    );
    return MyEntity;
  }
}
```

## Registering Models

After creating a model, register it in `app/src/models/init-models.ts`:

1. Import the model class and its attribute types
2. Add to `initModels()` function with `_MyEntity.initModel(sequelize)`
3. Define associations if needed (belongsTo, hasMany, etc.)
4. Add the initialized model to the object returned by `initModels()`
5. Re-export the model class and attribute types (the class export also makes it available on `db.models` before initialization)

## Database Access

The application must initialize the database with `await db.initialize()` before querying models; reuse the guarded initialization in the API wrapper (`app/src/util/api.ts`) where applicable. Standalone callers should initialize only when needed (`if (!db.initialized) await db.initialize()`). See `app/src/models/index.ts`.

```typescript
import { db } from "@/models";

// Direct model usage
const inventory = await db.models.Inventory.findByPk(id);
const cities = await db.models.City.findAll({ where: { projectId } });

// With associations
const data = await db.models.Inventory.findByPk(id, {
  include: [{ model: db.models.City, as: "city" }],
});
```

## Migration Template

Migrations are `.cjs` files in `app/migrations/`:

```javascript
// migrations/YYYYMMDDHHMMSS-add-my-entity.cjs
"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("MyEntity", {
      entity_id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      name: { type: Sequelize.STRING(255), allowNull: false },
      created: { type: Sequelize.DATE, defaultValue: Sequelize.fn("NOW") },
      last_updated: { type: Sequelize.DATE, defaultValue: Sequelize.fn("NOW") },
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable("MyEntity");
  },
};
```

## Commands

Run from `app/`. The generation script already supplies `--name`; pass its value after `--`. Keep the generated migration as CommonJS with a `.cjs` extension (the CLI generates `.js`, so rename it because `app/package.json` declares `"type": "module"`).

```bash
npm run db:migrate          # Run pending migrations
npm run db:migrate:undo     # Undo last migration
npm run db:gen-migration -- add-my-entity  # Generate named migration
npm run db:seed             # Run seeders
```

## Key Models (domain)

Core: `Organization`, `Project`, `City`, `User`, `Inventory`
GPC: `Sector`, `SubSector`, `SubCategory`, `Scope`, `ReportingLevel`
Data: `InventoryValue`, `ActivityValue`, `GasValue`, `EmissionsFactor`, `DataSource`
Planning: `ActionPlan`, `HighImpactActionRanking`

The examples map camelCase model attributes to database columns explicitly; keep model fields, migration columns and timestamp settings consistent. Existing models vary, so check the specific model before changing its schema.
