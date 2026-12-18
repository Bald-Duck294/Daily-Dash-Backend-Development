import prisma from "../config/prismaClient.mjs";
import {
  NOTIFICATION_CATALOG,
  getDefaultCompanyCategories,
  getDefaultRuleConfigs,
} from "./notificationService.js";
import { SYSTEM_MODULES_CATALOG } from "./featureManagementService.js";

export const GLOBAL_CONFIG_KEYS = {
  NOTIFICATION_DEFAULT_TEMPLATE: "notification_default_template",
  FEATURE_DEFAULT_TEMPLATE: "feature_default_template",
};

export const ROLE_ID_MAPPING = {
  super_admin: 1,
  admin: 2,
  supervisor: 3,
  cleaner: 5,
  facility_admin: 8,
};

export async function getGlobalConfig(configKey) {
  if (!prisma.global_configs) return null;
  const row = await prisma.global_configs.findUnique({
    where: { config_key: configKey },
  });
  return row
    ? {
        ...row,
        id: row.id.toString(),
        updated_by: row.updated_by ? row.updated_by.toString() : null,
      }
    : null;
}

export async function upsertGlobalConfig({
  configKey,
  category = "system",
  description = null,
  value,
  updatedBy = null,
}) {
  const row = await prisma.global_configs.upsert({
    where: { config_key: configKey },
    update: {
      category,
      ...(description !== null ? { description } : {}),
      value,
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
    create: {
      config_key: configKey,
      category,
      description,
      value,
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
  });
  return {
    ...row,
    id: row.id.toString(),
    updated_by: row.updated_by ? row.updated_by.toString() : null,
  };
}

export async function seedDefaultGlobalConfigs() {
  const notificationTemplate = {
    version: 1,
    role_mapping: ROLE_ID_MAPPING,
    catalog: NOTIFICATION_CATALOG,
    default_enabled_categories: getDefaultCompanyCategories(),
    default_rule_configs: getDefaultRuleConfigs(),
  };

  const featureTemplate = {
    version: 1,
    catalog: SYSTEM_MODULES_CATALOG,
  };

  const [notifRow, featRow] = await Promise.all([
    upsertGlobalConfig({
      configKey: GLOBAL_CONFIG_KEYS.NOTIFICATION_DEFAULT_TEMPLATE,
      category: "notifications",
      description:
        "Global default notification catalog, role mapping, and redirect templates",
      value: notificationTemplate,
    }),
    upsertGlobalConfig({
      configKey: GLOBAL_CONFIG_KEYS.FEATURE_DEFAULT_TEMPLATE,
      category: "features",
      description:
        "Global default modules and behavioral features template for companies",
      value: featureTemplate,
    }),
  ]);

  return { notifRow, featRow };
}
