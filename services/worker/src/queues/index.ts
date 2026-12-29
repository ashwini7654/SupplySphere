export const QUEUE_NAMES = {
  PROCUREMENT_SYNC: "procurement-sync",
  INVENTORY_RECONCILE: "inventory-reconcile",
  MRP_PLANNING: "mrp-planning",
  QUALITY_NOTIFICATIONS: "quality-notifications",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
