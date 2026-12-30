import prisma from "../config/prismaClient.mjs";

const CACHE_TTL_MS = 60 * 1000; // 60-second in-memory TTL cache
const featureCache = new Map(); // companyId (string) -> { data, expiresAt }

export const SYSTEM_MODULES_CATALOG = [
  // Core
  { key: "dashboard", name: "Dashboard", description: "Main analytics dashboard", kind: "module", category: "core", default_active: true, sort_order: 10 },
  { key: "locations", name: "Washrooms / Locations", description: "Washroom inventory, QR codes, and facility details", kind: "module", category: "core", default_active: true, sort_order: 20 },
  { key: "location_types", name: "Location Hierarchy", description: "Zones, types, and location architecture map", kind: "module", category: "core", default_active: true, sort_order: 30 },
  { key: "users", name: "User Management", description: "Manage staff, supervisors, and facility users", kind: "module", category: "core", default_active: true, sort_order: 40 },
  { key: "role_management", name: "Role Management", description: "Configure roles and CRUD permissions", kind: "module", category: "core", default_active: true, sort_order: 50 },

  // Operations
  { key: "cleaner_assignment", name: "Cleaner Assignment", description: "Washroom cleaner & supervisor mapping", kind: "module", category: "operations", default_active: true, sort_order: 60 },
  { key: "facility_companies", name: "Facility Companies", description: "Contractor companies & washroom ownership", kind: "module", category: "operations", default_active: true, sort_order: 70 },
  { key: "cleaning_requests", name: "Cleaning Requests", description: "Citizen tickets & supervisor cleaning tasks", kind: "module", category: "operations", default_active: false, sort_order: 80 },
  { key: "attendance", name: "Attendance", description: "Cleaner attendance matrix & on-duty tracking", kind: "module", category: "operations", default_active: true, sort_order: 90 },
  { key: "cleaner_reviews", name: "Cleaner Activity", description: "Cleaner cleaning logs, photos, and AI scores", kind: "module", category: "operations", default_active: true, sort_order: 100 },
  { key: "user_reviews", name: "User Reviews", description: "Citizen QR feedback and issue reports", kind: "module", category: "operations", default_active: true, sort_order: 110 },
  { key: "iot_devices", name: "IoT Devices", description: "Manage IoT odor, climate, and PIR sensors, assignments, and live telemetry", kind: "module", category: "operations", default_active: false, sort_order: 115 },

  // SLA & Billing
  { key: "sla_threshold", name: "SLA Thresholds", description: "Company & washroom hygiene threshold settings", kind: "module", category: "sla", default_active: false, sort_order: 120 },
  { key: "sla_escalation", name: "SLA Escalation Logs", description: "Real-time SLA breach & escalation monitor", kind: "module", category: "sla", default_active: false, sort_order: 130 },
  { key: "sla_penalty", name: "SLA Billing & Penalty", description: "Contractual shadow bills, deductions, and disputes", kind: "module", category: "sla", default_active: false, sort_order: 140 },

  // Analytics
  { key: "reports", name: "Reports", description: "Exportable PDF/Excel analytics reports", kind: "module", category: "analytics", default_active: true, sort_order: 150 },
  { key: "score_management", name: "Score Management", description: "AI hygiene scoring calibration & overrides", kind: "module", category: "analytics", default_active: true, sort_order: 160 },

  // Behavioral Features (Non-page capabilities & parameters)
  {
    key: "auto_dispatch",
    name: "Auto-Dispatch Cleaners",
    description: "Automatically assign a cleaner when pending cleaning requests reach the configured threshold",
    kind: "feature",
    category: "operations",
    default_active: false,
    default_config: { threshold: 3 },
    sort_order: 200,
  },
  {
    key: "qr_photo_verification",
    name: "QR Photo Verification",
    description: "Require cleaners to scan fixture QR codes before capturing cleaning photos",
    kind: "feature",
    category: "operations",
    default_active: false,
    default_config: { countdown_seconds: 3 },
    sort_order: 210,
  },
];

// Normalize legacy keys to canonical catalog keys
export const FEATURE_KEY_ALIASES = {
  cleaning_request: "cleaning_requests",
  sla_rules: "sla_penalty",
  service_req_threshold: "auto_dispatch",
  service_req_thredshold: "auto_dispatch",
  cleaning_request_threshold: "auto_dispatch",
};

export function normalizeFeatureKey(key) {
  const trimmed = String(key || "").trim();
  return FEATURE_KEY_ALIASES[trimmed] || trimmed;
}

let initPromise = null;

/**
 * Ensures `modules` catalog is seeded and runs a one-time idempotent backfill
 * from legacy `configurations` and `companies` QR columns if `company_modules` is empty.
 */
export async function ensureCatalogAndBackfill() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    await Promise.all(
      SYSTEM_MODULES_CATALOG.map((item) =>
        prisma.modules.upsert({
          where: { key: item.key },
          update: {
            name: item.name,
            description: item.description,
            kind: item.kind,
            category: item.category,
            default_active: item.default_active,
            default_config: item.default_config ?? undefined,
            sort_order: item.sort_order,
          },
          create: {
            key: item.key,
            name: item.name,
            description: item.description,
            kind: item.kind,
            category: item.category,
            default_active: item.default_active,
            default_config: item.default_config ?? undefined,
            sort_order: item.sort_order,
            is_system: true,
          },
        }),
      ),
    );

    const existingCompanyModuleCount = await prisma.company_modules.count();
    if (existingCompanyModuleCount === 0) {
      const catalogRows = await prisma.modules.findMany();
      const moduleByKey = new Map(catalogRows.map((m) => [m.key, m]));

      // 1. Backfill from legacy configurations table
      const legacyKeys = [
        "cleaner_assignment",
        "cleaning_request",
        "cleaning_requests",
        "sla_rules",
        "sla_penalty",
        "service_req_threshold",
        "service_req_thredshold",
        "cleaning_request_threshold",
      ];
      const legacyConfigs = await prisma.configurations.findMany({
        where: { name: { in: legacyKeys }, company_id: { not: null } },
      });

      for (const cfg of legacyConfigs) {
        const canonicalKey = normalizeFeatureKey(cfg.name);
        const mod = moduleByKey.get(canonicalKey);
        if (!mod || !cfg.company_id) continue;

        let configJson = null;
        if (canonicalKey === "auto_dispatch") {
          const desc =
            cfg.description && typeof cfg.description === "object"
              ? cfg.description
              : {};
          const threshold = Math.max(1, parseInt(desc.threshold ?? desc.value ?? 3, 10) || 3);
          configJson = { threshold };
        }

        await prisma.company_modules.upsert({
          where: {
            company_id_module_id: {
              company_id: cfg.company_id,
              module_id: mod.id,
            },
          },
          update: {
            is_active: Boolean(cfg.is_active),
            ...(configJson ? { config: configJson } : {}),
          },
          create: {
            company_id: cfg.company_id,
            module_id: mod.id,
            is_active: Boolean(cfg.is_active),
            config: configJson,
          },
        });
      }

      // 2. Backfill QR verification settings from companies table
      const qrMod = moduleByKey.get("qr_photo_verification");
      if (qrMod) {
        const companiesWithQr = await prisma.companies.findMany({
          where: {
            deleted_at: null,
            OR: [
              { qr_photo_verification_enabled: true },
              { qr_photo_countdown_seconds: { not: 3 } },
            ],
          },
          select: {
            id: true,
            qr_photo_verification_enabled: true,
            qr_photo_countdown_seconds: true,
          },
        });

        for (const comp of companiesWithQr) {
          await prisma.company_modules.upsert({
            where: {
              company_id_module_id: {
                company_id: comp.id,
                module_id: qrMod.id,
              },
            },
            update: {
              is_active: Boolean(comp.qr_photo_verification_enabled),
              config: { countdown_seconds: comp.qr_photo_countdown_seconds ?? 3 },
            },
            create: {
              company_id: comp.id,
              module_id: qrMod.id,
              is_active: Boolean(comp.qr_photo_verification_enabled),
              config: { countdown_seconds: comp.qr_photo_countdown_seconds ?? 3 },
            },
          });
        }
      }
    }
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

export function invalidateFeatureCache(companyId = null) {
  if (companyId !== null && companyId !== undefined) {
    featureCache.delete(String(companyId));
  } else {
    featureCache.clear();
  }
}

function buildResolvedPayload(companyIdStr, catalogRows, overridesMap) {
  const modulesMap = {};
  const featuresMap = {};
  const items = [];

  for (const mod of catalogRows) {
    const override = overridesMap.get(mod.id);
    const isActive =
      override !== undefined ? Boolean(override.is_active) : Boolean(mod.default_active);
    const mergedConfig =
      mod.default_config || override?.config
        ? {
            ...(mod.default_config && typeof mod.default_config === "object"
              ? mod.default_config
              : {}),
            ...(override?.config && typeof override.config === "object"
              ? override.config
              : {}),
          }
        : null;

    if (mod.kind === "feature") {
      featuresMap[mod.key] = {
        enabled: isActive,
        config: mergedConfig,
      };
    } else {
      modulesMap[mod.key] = isActive;
    }

    items.push({
      id: mod.id,
      key: mod.key,
      name: mod.name,
      description: mod.description,
      kind: mod.kind,
      category: mod.category,
      is_active: isActive,
      config: mergedConfig,
      updated_at: override?.updated_at || null,
    });
  }

  // Backward-compatible flat `features` keys for existing consumers
  const autoDispatch = featuresMap.auto_dispatch || {
    enabled: false,
    config: { threshold: 3 },
  };
  const legacyFlatFeatures = {
    ...modulesMap,
    cleaner_assignment: Boolean(modulesMap.cleaner_assignment ?? true),
    cleaning_request: Boolean(modulesMap.cleaning_requests),
    sla_rules: Boolean(modulesMap.sla_penalty),
    service_req_threshold: Boolean(autoDispatch.enabled),
    service_req_threshold_value: Number(autoDispatch.config?.threshold ?? 3),
    auto_dispatch: autoDispatch,
    qr_photo_verification: featuresMap.qr_photo_verification || {
      enabled: false,
      config: { countdown_seconds: 3 },
    },
  };

  return {
    company_id: companyIdStr,
    modules: modulesMap,
    features: legacyFlatFeatures,
    feature_details: featuresMap,
    items,
  };
}

export async function getResolvedCompanyFeatures(companyId) {
  const companyIdStr = String(companyId);

  const cached = featureCache.get(companyIdStr);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  let [catalogRows, companyOverrides] = await Promise.all([
    prisma.modules.findMany({ orderBy: [{ sort_order: "asc" }, { id: "asc" }] }),
    prisma.company_modules.findMany({
      where: { company_id: BigInt(companyId) },
    }),
  ]);

  // Only run catalog sync/backfill if modules table is missing catalog entries
  if (catalogRows.length < SYSTEM_MODULES_CATALOG.length) {
    await ensureCatalogAndBackfill();
    [catalogRows, companyOverrides] = await Promise.all([
      prisma.modules.findMany({ orderBy: [{ sort_order: "asc" }, { id: "asc" }] }),
      prisma.company_modules.findMany({
        where: { company_id: BigInt(companyId) },
      }),
    ]);
  }

  const overridesMap = new Map(companyOverrides.map((o) => [o.module_id, o]));
  const resolved = buildResolvedPayload(companyIdStr, catalogRows, overridesMap);

  featureCache.set(companyIdStr, {
    data: resolved,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return resolved;
}

export async function getAllResolvedCompaniesFeatures() {
  await ensureCatalogAndBackfill();

  const [companies, catalogRows, allOverrides] = await Promise.all([
    prisma.companies.findMany({
      where: { deleted_at: null, status: true },
      select: { id: true, name: true, contact_email: true, created_at: true, status: true },
      orderBy: { name: "asc" },
    }),
    prisma.modules.findMany({ orderBy: [{ sort_order: "asc" }, { id: "asc" }] }),
    prisma.company_modules.findMany(),
  ]);

  const overridesByCompany = new Map();
  for (const row of allOverrides) {
    const cId = row.company_id.toString();
    if (!overridesByCompany.has(cId)) {
      overridesByCompany.set(cId, new Map());
    }
    overridesByCompany.get(cId).set(row.module_id, row);
  }

  const companiesData = companies.map((comp) => {
    const cIdStr = comp.id.toString();
    const resolved = buildResolvedPayload(
      cIdStr,
      catalogRows,
      overridesByCompany.get(cIdStr) || new Map(),
    );
    return {
      company_id: cIdStr,
      company_name: comp.name || `Company #${cIdStr}`,
      contact_email: comp.contact_email || null,
      modules: resolved.modules,
      features: resolved.features,
      feature_details: resolved.feature_details,
      items: resolved.items,
    };
  });

  return {
    catalog: catalogRows,
    companies: companiesData,
  };
}

export async function isFeatureEnabled(companyId, rawKey) {
  if (!companyId) return true;
  const key = normalizeFeatureKey(rawKey);
  const resolved = await getResolvedCompanyFeatures(companyId);
  if (key in resolved.modules) {
    return Boolean(resolved.modules[key]);
  }
  if (key in resolved.feature_details) {
    return Boolean(resolved.feature_details[key]?.enabled);
  }
  return true;
}

export async function setCompanyFeatureState({
  companyId,
  featureKey,
  isActive,
  config = undefined,
  updatedBy = null,
}) {
  await ensureCatalogAndBackfill();
  const canonicalKey = normalizeFeatureKey(featureKey);

  const mod = await prisma.modules.findUnique({ where: { key: canonicalKey } });
  if (!mod) {
    const err = new Error(`Unsupported feature_key: ${featureKey}`);
    err.statusCode = 400;
    throw err;
  }

  const companyIdBigInt = BigInt(companyId);
  const activeBool = Boolean(isActive);

  let nextConfig = undefined;
  if (config !== undefined && config !== null && typeof config === "object") {
    const existing = await prisma.company_modules.findUnique({
      where: {
        company_id_module_id: {
          company_id: companyIdBigInt,
          module_id: mod.id,
        },
      },
    });
    nextConfig = {
      ...(mod.default_config && typeof mod.default_config === "object"
        ? mod.default_config
        : {}),
      ...(existing?.config && typeof existing.config === "object" ? existing.config : {}),
      ...config,
    };
  } else if (mod.default_config) {
    nextConfig = mod.default_config;
  }

  const upserted = await prisma.company_modules.upsert({
    where: {
      company_id_module_id: {
        company_id: companyIdBigInt,
        module_id: mod.id,
      },
    },
    update: {
      is_active: activeBool,
      ...(nextConfig !== undefined ? { config: nextConfig } : {}),
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
    create: {
      company_id: companyIdBigInt,
      module_id: mod.id,
      is_active: activeBool,
      config: nextConfig ?? null,
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
  });

  // Sync legacy columns/tables during rollout so older consumers stay consistent
  if (canonicalKey === "qr_photo_verification") {
    const countdown = Number(nextConfig?.countdown_seconds ?? 3);
    await prisma.companies.update({
      where: { id: companyIdBigInt },
      data: {
        qr_photo_verification_enabled: activeBool,
        qr_photo_countdown_seconds: Math.max(1, countdown),
      },
    });
  }

  invalidateFeatureCache(companyId);

  return {
    module: mod,
    company_module: upserted,
  };
}
