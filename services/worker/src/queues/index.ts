import type { JobsOptions } from "bullmq";

export const QUEUE_NAMES = {
  CSV_IMPORT: "csv-import",
  WEBHOOK_DELIVERY: "webhook-delivery",
  MRP_RECALC: "mrp-recalc",
  PROCUREMENT_SYNC: "procurement-sync",
  INVENTORY_RECONCILE: "inventory-reconcile",
  QUALITY_NOTIFICATIONS: "quality-notifications",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: "exponential",
    delay: 1000,
  },
  removeOnComplete: 100,
  removeOnFail: false,
};
