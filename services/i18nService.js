import prisma from "../config/prismaClient.mjs";
import redisClient from "../config/redis.js";
import {
  GLOBAL_CONFIG_KEYS,
  getGlobalConfig,
  upsertGlobalConfig,
} from "./globalConfigService.js";

const BUNDLE_TTL_SECONDS = 3600;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const FALLBACK_LANGUAGES_CONFIG = {
  default_language: "en",
  languages: [
    {
      code: "en",
      name: "English",
      native_name: "English",
      direction: "ltr",
      is_active: true,
    },
  ],
};

const isPlainObject = (val) =>
  Boolean(val) &&
  typeof val === "object" &&
  !Array.isArray(val) &&
  !(val instanceof Date);

/**
 * Recursively merge plain objects while overwriting arrays/primitives.
 * Guards against prototype pollution keys.
 */
export function deepMerge(...sources) {
  const target = {};

  for (const source of sources) {
    if (!isPlainObject(source)) continue;

    for (const key of Object.keys(source)) {
      if (FORBIDDEN_KEYS.has(key)) continue;

      const srcVal = source[key];
      const dstVal = target[key];

      if (isPlainObject(srcVal) && isPlainObject(dstVal)) {
        target[key] = deepMerge(dstVal, srcVal);
      } else if (isPlainObject(srcVal)) {
        target[key] = deepMerge(srcVal);
      } else if (Array.isArray(srcVal)) {
        target[key] = [...srcVal];
      } else {
        target[key] = srcVal;
      }
    }
  }

  return target;
}

async function safeRedisGet(key) {
  if (!redisClient?.isReady) return null;
  try {
    return await redisClient.get(key);
  } catch (err) {
    console.warn(`[i18n] Redis GET failed for ${key}:`, err.message);
    return null;
  }
}

async function safeRedisSetEx(key, ttlSeconds, value) {
  if (!redisClient?.isReady) return false;
  try {
    await redisClient.setEx(key, ttlSeconds, value);
    return true;
  } catch (err) {
    console.warn(`[i18n] Redis SETEX failed for ${key}:`, err.message);
    return false;
  }
}

export async function safeRedisIncr(key) {
  if (!redisClient?.isReady) return null;
  try {
    return await redisClient.incr(key);
  } catch (err) {
    console.warn(`[i18n] Redis INCR failed for ${key}:`, err.message);
    return null;
  }
}

/**
 * Load active languages from global_configs (`i18n_languages`), falling back safely to English.
 */
export async function getActiveLanguages() {
  const config = await getGlobalConfig(GLOBAL_CONFIG_KEYS.I18N_LANGUAGES);
  const rawValue = config?.value;

  const rawLanguages = Array.isArray(rawValue?.languages)
    ? rawValue.languages
    : FALLBACK_LANGUAGES_CONFIG.languages;

  const activeLanguages = rawLanguages.filter((l) => l && l.is_active === true);
  const languages =
    activeLanguages.length > 0
      ? activeLanguages
      : FALLBACK_LANGUAGES_CONFIG.languages;

  const defaultLang =
    typeof rawValue?.default_language === "string" &&
    languages.some((l) => l.code === rawValue.default_language)
      ? rawValue.default_language
      : languages[0].code;

  return {
    default_language: defaultLang,
    languages,
  };
}

/**
 * Resolve merged runtime translation bundle with Redis cache + ETag support.
 */
export async function getRuntimeBundle({
  companyId = 0n,
  lang,
  ns = "mobile",
}) {
  const companyBigInt = typeof companyId === "bigint" ? companyId : BigInt(companyId);
  const { default_language, languages } = await getActiveLanguages();

  const requestedLang = typeof lang === "string" ? lang.trim() : "";
  const matchedLang = requestedLang
    ? languages.find((l) => l.code === requestedLang)
    : null;

  const fallbackApplied = !matchedLang;
  const resolvedLang = matchedLang ? matchedLang.code : default_language;
  const resolvedLangObj =
    matchedLang || languages.find((l) => l.code === resolvedLang);
  const dir = resolvedLangObj?.direction || "ltr";

  const gVer = (await safeRedisGet("i18n:ver:global")) || "1";
  const cVer =
    companyBigInt > 0n
      ? (await safeRedisGet(`i18n:ver:company:${companyBigInt.toString()}`)) ||
        "0"
      : "0";

  const companyStr = companyBigInt.toString();
  const cacheKey = `i18n:bundle:v${gVer}_${cVer}:${companyStr}:${resolvedLang}:${ns}`;
  const etag = `"v${gVer}-${cVer}-${companyStr}-${resolvedLang}-${ns}"`;

  const cachedRaw = await safeRedisGet(cacheKey);
  if (cachedRaw) {
    try {
      const payload = JSON.parse(cachedRaw);
      return { etag, payload };
    } catch (err) {
      console.warn(`[i18n] Failed to parse cached bundle ${cacheKey}:`, err.message);
    }
  }

  const orConditions = [
    { language_code: "en", company_id: 0n, namespace: ns },
  ];
  if (resolvedLang !== "en") {
    orConditions.push({
      language_code: resolvedLang,
      company_id: 0n,
      namespace: ns,
    });
  }
  if (companyBigInt > 0n) {
    orConditions.push({
      language_code: resolvedLang,
      company_id: companyBigInt,
      namespace: ns,
    });
  }

  const rows = await prisma.translation_bundles.findMany({
    where: { OR: orConditions },
    select: {
      language_code: true,
      company_id: true,
      translations_json: true,
      version: true,
    },
  });

  const enRow = rows.find(
    (r) => r.language_code === "en" && r.company_id === 0n,
  );
  const globalLangRow =
    resolvedLang === "en"
      ? null
      : rows.find(
          (r) => r.language_code === resolvedLang && r.company_id === 0n,
        );
  const companyOverrideRow =
    companyBigInt > 0n
      ? rows.find(
          (r) =>
            r.language_code === resolvedLang &&
            r.company_id === companyBigInt,
        )
      : null;

  const enBase = isPlainObject(enRow?.translations_json)
    ? enRow.translations_json
    : {};
  const globalLang = isPlainObject(globalLangRow?.translations_json)
    ? globalLangRow.translations_json
    : {};
  const companyOverride = isPlainObject(companyOverrideRow?.translations_json)
    ? companyOverrideRow.translations_json
    : {};

  const translations_json = deepMerge({}, enBase, globalLang, companyOverride);

  const enVer = enRow?.version ?? 0;
  const langVer =
    resolvedLang === "en" ? enVer : (globalLangRow?.version ?? 0);
  const compVer = companyOverrideRow?.version ?? 0;
  const version = `v${enVer}-${langVer}-${compVer}`;

  const payload = {
    lang: resolvedLang,
    dir,
    version,
    fallbackApplied,
    translations_json,
  };

  await safeRedisSetEx(cacheKey, BUNDLE_TTL_SECONDS, JSON.stringify(payload));

  return { etag, payload };
}

const LANG_CODE_REGEX = /^[a-zA-Z0-9_-]{1,16}$/;
const NAMESPACE_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

const createBadRequestError = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
};

const countLeafKeys = (obj) => {
  if (!isPlainObject(obj)) return 0;
  let count = 0;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const val = obj[key];
    if (isPlainObject(val)) {
      count += countLeafKeys(val);
    } else {
      count += 1;
    }
  }
  return count;
};

/**
 * Pure recursive diff returning a sparse plain object with ONLY keys differing from baseObj.
 * Empty nested objects `{}` are pruned.
 */
export function diffAgainstBase(targetObj, baseObj = {}) {
  if (!isPlainObject(targetObj)) return {};
  const safeBase = isPlainObject(baseObj) ? baseObj : {};
  const diff = {};

  for (const key of Object.keys(targetObj)) {
    if (FORBIDDEN_KEYS.has(key)) continue;

    const tVal = targetObj[key];
    const hasBaseKey = Object.prototype.hasOwnProperty.call(safeBase, key);
    const bVal = hasBaseKey ? safeBase[key] : undefined;

    if (isPlainObject(tVal)) {
      const nested = diffAgainstBase(tVal, isPlainObject(bVal) ? bVal : {});
      if (Object.keys(nested).length > 0) {
        diff[key] = nested;
      }
    } else if (Array.isArray(tVal)) {
      if (!Array.isArray(bVal) || JSON.stringify(tVal) !== JSON.stringify(bVal)) {
        diff[key] = [...tVal];
      }
    } else if (!hasBaseKey || tVal !== bVal) {
      diff[key] = tVal;
    }
  }

  return diff;
}

/**
 * Increment Redis version counter for global (companyId === 0n) or company scope.
 */
export async function bumpI18nVersion(companyId = 0n) {
  const cid = typeof companyId === "bigint" ? companyId : BigInt(companyId ?? 0);
  if (cid === 0n) {
    return safeRedisIncr("i18n:ver:global");
  }
  return safeRedisIncr(`i18n:ver:company:${cid.toString()}`);
}

/**
 * Return full i18n_languages config (including inactive languages) for Admin UI.
 */
export async function getAllLanguagesAdmin() {
  const config = await getGlobalConfig(GLOBAL_CONFIG_KEYS.I18N_LANGUAGES);
  const rawValue = config?.value;
  if (
    rawValue &&
    typeof rawValue === "object" &&
    Array.isArray(rawValue.languages)
  ) {
    return {
      default_language: rawValue.default_language || "en",
      languages: rawValue.languages,
    };
  }
  return FALLBACK_LANGUAGES_CONFIG;
}

/**
 * Validate and update global supported languages config, then bump global i18n version.
 */
export async function updateLanguagesAdmin({
  default_language,
  languages,
  updatedBy = null,
}) {
  if (!Array.isArray(languages) || languages.length === 0) {
    throw createBadRequestError("languages must be a non-empty array.");
  }

  const seenCodes = new Set();
  const sanitizedLanguages = languages.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw createBadRequestError(`languages[${idx}] must be an object.`);
    }
    const code = typeof item.code === "string" ? item.code.trim() : "";
    if (!LANG_CODE_REGEX.test(code)) {
      throw createBadRequestError(
        `languages[${idx}].code must be 1-16 alphanumeric, underscore, or hyphen characters.`,
      );
    }
    if (seenCodes.has(code)) {
      throw createBadRequestError(`Duplicate language code: ${code}`);
    }
    seenCodes.add(code);

    const name = typeof item.name === "string" ? item.name.trim() : "";
    const native_name =
      typeof item.native_name === "string" ? item.native_name.trim() : "";
    if (!name || !native_name) {
      throw createBadRequestError(
        `languages[${idx}] must include non-empty name and native_name.`,
      );
    }

    if (item.direction !== "ltr" && item.direction !== "rtl") {
      throw createBadRequestError(
        `languages[${idx}].direction must be "ltr" or "rtl".`,
      );
    }

    if (typeof item.is_active !== "boolean") {
      throw createBadRequestError(
        `languages[${idx}].is_active must be a boolean.`,
      );
    }

    return {
      code,
      name,
      native_name,
      direction: item.direction,
      is_active: item.is_active,
    };
  });

  const defaultLang =
    typeof default_language === "string" ? default_language.trim() : "";
  const defaultEntry = sanitizedLanguages.find((l) => l.code === defaultLang);
  if (!defaultEntry || !defaultEntry.is_active) {
    throw createBadRequestError(
      "default_language must match an active language in languages.",
    );
  }

  const nextValue = {
    default_language: defaultLang,
    languages: sanitizedLanguages,
  };

  await upsertGlobalConfig({
    configKey: GLOBAL_CONFIG_KEYS.I18N_LANGUAGES,
    category: "i18n",
    description:
      "Global supported languages and default language configuration",
    value: nextValue,
    updatedBy,
  });

  await bumpI18nVersion(0n);

  return nextValue;
}

/**
 * Upload/merge/replace a translation bundle. Company overrides (companyId > 0n) are stored sparsely.
 */
export async function uploadTranslationBundle({
  languageCode,
  namespace = "mobile",
  companyId = 0n,
  mode = "merge",
  translationsJson,
  updatedBy = null,
}) {
  const langCode = typeof languageCode === "string" ? languageCode.trim() : "";
  if (!langCode || !LANG_CODE_REGEX.test(langCode)) {
    throw createBadRequestError("Invalid languageCode.");
  }

  const langConfig = await getAllLanguagesAdmin();
  if (!langConfig.languages.some((l) => l.code === langCode)) {
    throw createBadRequestError(
      `Language "${langCode}" is not configured in i18n_languages.`,
    );
  }

  const ns = typeof namespace === "string" ? namespace.trim() : "mobile";
  if (!NAMESPACE_REGEX.test(ns)) {
    throw createBadRequestError(
      "Invalid namespace. Must be 1-64 alphanumeric, underscore, or hyphen characters.",
    );
  }

  if (mode !== "merge" && mode !== "replace") {
    throw createBadRequestError('mode must be "merge" or "replace".');
  }

  if (!isPlainObject(translationsJson)) {
    throw createBadRequestError("translationsJson must be a plain JSON object.");
  }

  const companyBigInt =
    typeof companyId === "bigint" ? companyId : BigInt(companyId ?? 0);

  const existing = await prisma.translation_bundles.findUnique({
    where: {
      language_code_company_id_namespace: {
        language_code: langCode,
        company_id: companyBigInt,
        namespace: ns,
      },
    },
  });

  const nextJson =
    mode === "merge"
      ? deepMerge(
          {},
          isPlainObject(existing?.translations_json)
            ? existing.translations_json
            : {},
          translationsJson,
        )
      : deepMerge({}, translationsJson);

  let finalJson = nextJson;
  if (companyBigInt > 0n) {
    const baseOr = [{ language_code: "en", company_id: 0n, namespace: ns }];
    if (langCode !== "en") {
      baseOr.push({ language_code: langCode, company_id: 0n, namespace: ns });
    }
    const baseRows = await prisma.translation_bundles.findMany({
      where: { OR: baseOr },
      select: { language_code: true, translations_json: true },
    });

    const enGlobalRow = baseRows.find((r) => r.language_code === "en");
    const langGlobalRow =
      langCode === "en"
        ? null
        : baseRows.find((r) => r.language_code === langCode);

    const enGlobal = isPlainObject(enGlobalRow?.translations_json)
      ? enGlobalRow.translations_json
      : {};
    const langGlobal = isPlainObject(langGlobalRow?.translations_json)
      ? langGlobalRow.translations_json
      : {};

    const globalBase = deepMerge({}, enGlobal, langGlobal);
    finalJson = diffAgainstBase(nextJson, globalBase);
  }

  const updatedByBigInt = updatedBy ? BigInt(updatedBy) : null;

  const saved = await prisma.translation_bundles.upsert({
    where: {
      language_code_company_id_namespace: {
        language_code: langCode,
        company_id: companyBigInt,
        namespace: ns,
      },
    },
    create: {
      language_code: langCode,
      company_id: companyBigInt,
      namespace: ns,
      translations_json: finalJson,
      version: 1,
      updated_by: updatedByBigInt,
    },
    update: {
      translations_json: finalJson,
      version: { increment: 1 },
      updated_by: updatedByBigInt,
    },
  });

  await bumpI18nVersion(companyBigInt);

  return {
    id: saved.id,
    language_code: saved.language_code,
    company_id: saved.company_id.toString(),
    namespace: saved.namespace,
    version: saved.version,
    updated_by: saved.updated_by ? saved.updated_by.toString() : null,
    updated_at: saved.updated_at,
    key_count: countLeafKeys(finalJson),
  };
}

/**
 * Export merged or raw translation bundle JSON.
 */
export async function exportTranslationBundle({
  companyId = 0n,
  lang,
  ns = "mobile",
  type = "merged",
}) {
  const langCode = typeof lang === "string" ? lang.trim() : "";
  if (!langCode || !LANG_CODE_REGEX.test(langCode)) {
    throw createBadRequestError("Invalid or missing lang parameter.");
  }

  const namespace = typeof ns === "string" ? ns.trim() : "mobile";
  if (!NAMESPACE_REGEX.test(namespace)) {
    throw createBadRequestError(
      "Invalid namespace. Must be 1-64 alphanumeric, underscore, or hyphen characters.",
    );
  }

  if (type !== "merged" && type !== "raw") {
    throw createBadRequestError('type must be "merged" or "raw".');
  }

  const companyBigInt =
    typeof companyId === "bigint" ? companyId : BigInt(companyId ?? 0);

  if (type === "merged") {
    const { payload } = await getRuntimeBundle({
      companyId: companyBigInt,
      lang: langCode,
      ns: namespace,
    });
    return payload.translations_json || {};
  }

  const rawRow = await prisma.translation_bundles.findUnique({
    where: {
      language_code_company_id_namespace: {
        language_code: langCode,
        company_id: companyBigInt,
        namespace: namespace,
      },
    },
    select: { translations_json: true },
  });

  return isPlainObject(rawRow?.translations_json)
    ? rawRow.translations_json
    : {};
}
