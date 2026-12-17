---
name: create-migration
description: Create a Sequelize database migration and model for CityCatalyst. Use when the user asks to add a database table, column, index, modify the schema, or create a new model.
---

# Create Database Migration

## Workflow

### Step 1: Generate Migration File

```bash
cd app
npm run db:gen-migration -- add-my-entity
```

The script already supplies `--name`; pass only the name as shown. Sequelize CLI
generates `app/migrations/YYYYMMDDHHMMSS-add-my-entity.js`. Rename that newly
generated file to `.cjs` before editing or running it: `app/package.json` uses
`"type": "module"`, while migrations use CommonJS. Paths below are
repository-relative; run database commands from `app/`.

### Step 2: Write Migration

```javascript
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
      name: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      inventory_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: "Inventory", key: "inventory_id" },
        onDelete: "CASCADE",
      },
      created: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.fn("NOW"),
      },
      last_updated: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.fn("NOW"),
      },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("MyEntity");
  },
};
```

For column additions:

```javascript
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("ExistingTable", "new_column", {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("ExistingTable", "new_column");
  },
};
```

### Step 3: Create Model (if new table)

Create `app/src/models/MyEntity.ts` following existing models such as
`app/src/models/PdfOcrJob.ts`. Match the migration exactly: use `tableName: "MyEntity"`,
map `entityId` to `field: "entity_id"` and `inventoryId` to `field: "inventory_id"`,
and configure timestamps with `timestamps: true, createdAt: "created",
updatedAt: "last_updated"`. Define corresponding attributes and use Sequelize's
`Optional` type for generated/defaulted fields in `MyEntityCreationAttributes`.
`Sequelize.UUIDV4` is a Sequelize-side default; it does not establish a PostgreSQL
UUID default for raw SQL inserts. Supply UUIDs explicitly outside model creation
unless a database default is separately defined.

### Step 4: Register Model

In `app/src/models/init-models.ts`:

1. Import at the top:
```typescript
import type { MyEntityAttributes, MyEntityCreationAttributes } from "./MyEntity";
import { MyEntity as _MyEntity } from "./MyEntity";
```

2. In `initModels()`, initialize a local model:
```typescript
const MyEntity = _MyEntity.initModel(sequelize);
```

3. Add associations if needed:
```typescript
MyEntity.belongsTo(Inventory, { as: "inventory", foreignKey: "inventoryId" });
Inventory.hasMany(MyEntity, { as: "myEntities", foreignKey: "inventoryId" });
```

4. Add `_MyEntity as MyEntity` to the model exports and the attribute types to
the type exports. Add `MyEntity` to the object returned by `initModels()`:
`app/src/models/index.ts` uses that object as `db.models` after initialization.

### Step 5: Run Migration

Configure a disposable local PostgreSQL database with `DATABASE_HOST`,
`DATABASE_NAME`, `DATABASE_USER`, and `DATABASE_PASSWORD` in `app/.env`. The CLI
loads `app/config/config.cjs` through `app/.sequelizerc`; it does not use the
application's Sequelize connection options.

From `app/`:

```bash
npm run db:migrate
```

### Step 6: Verify

On the disposable database, confirm the new migration is the last applied
migration (`db:migrate:undo` rolls back only the last one), then verify rollback
and reapplication:

```bash
npm run db:migrate:undo
npm run db:migrate
```

## Checklist

- [ ] Migration file is `.cjs` (CommonJS)
- [ ] `up` and `down` are both implemented (reversible)
- [ ] UUIDs use `Sequelize.UUIDV4` as default
- [ ] Foreign keys have `references` and `onDelete`
- [ ] Model defines `Attributes` and `CreationAttributes` types with correct optional fields
- [ ] Model field names and timestamps match migration columns
- [ ] Model initialized, exported, and included in the return value of `initModels()`
- [ ] Associations defined bidirectionally
