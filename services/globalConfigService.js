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
  I18N_LANGUAGES: "i18n_languages",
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

const DEFAULT_I18N_LANGUAGES_VALUE = {
  default_language: "en",
  languages: [
    {
      code: "en",
      name: "English",
      native_name: "English",
      direction: "ltr",
      is_active: true,
    },
    {
      code: "hi",
      name: "Hindi",
      native_name: "हिन्दी",
      direction: "ltr",
      is_active: true,
    },
    {
      code: "mr",
      name: "Marathi",
      native_name: "मराठी",
      direction: "ltr",
      is_active: true,
    },
  ],
};

export async function seedI18nLanguagesIfMissing() {
  const existing = await prisma.global_configs.findUnique({
    where: { config_key: GLOBAL_CONFIG_KEYS.I18N_LANGUAGES },
  });

  if (existing) {
    return {
      status: "ALREADY_EXISTS",
      row: {
        ...existing,
        id: existing.id.toString(),
        updated_by: existing.updated_by
          ? existing.updated_by.toString()
          : null,
      },
    };
  }

  const created = await prisma.global_configs.create({
    data: {
      config_key: GLOBAL_CONFIG_KEYS.I18N_LANGUAGES,
      category: "i18n",
      description:
        "Global supported languages and default language configuration",
      value: DEFAULT_I18N_LANGUAGES_VALUE,
      updated_by: null,
    },
  });

  return {
    status: "CREATED",
    row: {
      ...created,
      id: created.id.toString(),
      updated_by: created.updated_by ? created.updated_by.toString() : null,
    },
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

  const [notifRow, featRow, langSeedResult] = await Promise.all([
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
    seedI18nLanguagesIfMissing(),
  ]);

  return { notifRow, featRow, langRow: langSeedResult.row };
}
