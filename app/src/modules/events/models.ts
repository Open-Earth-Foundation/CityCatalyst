// Sequelize models owned by the `events` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { WebhookSubscription as _WebhookSubscription } from "@/models/WebhookSubscription";
import { WebhookDelivery as _WebhookDelivery } from "@/models/WebhookDelivery";

export function initEventsModels(sequelize: Sequelize) {
  const WebhookSubscription = _WebhookSubscription.initModel(sequelize);
  const WebhookDelivery = _WebhookDelivery.initModel(sequelize);
  return { WebhookSubscription, WebhookDelivery };
}

export type EventsModels = ReturnType<typeof initEventsModels>;

/** Associations whose models all belong to `events` or to packages it may import. */
export function associateEventsModels(models: EventsModels): void {
  const { WebhookDelivery, WebhookSubscription } = models;
  WebhookDelivery.belongsTo(WebhookSubscription, {
    as: "subscription",
    foreignKey: "subscriptionId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  WebhookSubscription.hasMany(WebhookDelivery, {
    as: "deliveries",
    foreignKey: "subscriptionId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
}
