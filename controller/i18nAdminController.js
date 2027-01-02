import {
  getAllLanguagesAdmin,
  updateLanguagesAdmin,
  uploadTranslationBundle,
  exportTranslationBundle,
} from "../services/i18nService.js";
import { serializeBigInt } from "../utils/serializer.js";

const NON_NEG_INT_REGEX = /^\d+$/;

const resolveScopedCompanyId = (req, requestedCompanyId) => {
  const roleId = Number(req.user?.role_id);

  if (roleId === 2) {
    const rawUserCompany = req.user?.company_id;
    if (
      rawUserCompany === undefined ||
      rawUserCompany === null ||
      !NON_NEG_INT_REGEX.test(String(rawUserCompany).trim())
    ) {
      const err = new Error("Forbidden: company context missing from token.");
      err.statusCode = 403;
      throw err;
    }
    const userCompanyBigInt = BigInt(String(rawUserCompany).trim());
    if (userCompanyBigInt <= 0n) {
      const err = new Error("Forbidden: invalid company context.");
      err.statusCode = 403;
      throw err;
    }
    return userCompanyBigInt;
  }

  const raw =
    requestedCompanyId !== undefined && requestedCompanyId !== null
      ? String(requestedCompanyId).trim()
      : "0";

  if (!NON_NEG_INT_REGEX.test(raw)) {
    const err = new Error("Invalid company_id. Must be a non-negative integer.");
    err.statusCode = 400;
    throw err;
  }

  return BigInt(raw);
};

export const getAdminLanguages = async (req, res) => {
  try {
    const data = await getAllLanguagesAdmin();
    return res.status(200).json({
      success: true,
      ...data,
    });
  } catch (error) {
    console.error("[i18n-admin] getAdminLanguages error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to fetch admin languages",
    });
  }
};

export const updateAdminLanguages = async (req, res) => {
  try {
    const { default_language, languages } = req.body || {};
    const data = await updateLanguagesAdmin({
      default_language,
      languages,
      updatedBy: req.user?.id,
    });
    return res.status(200).json({
      success: true,
      message: "Languages configuration updated successfully.",
      ...data,
    });
  } catch (error) {
    console.error("[i18n-admin] updateAdminLanguages error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to update languages configuration",
    });
  }
};

export const uploadBundle = async (req, res) => {
  try {
    const {
      language_code,
      languageCode,
      namespace = "mobile",
      company_id,
      companyId,
      mode = "merge",
      translations_json,
      translationsJson,
    } = req.body || {};

    const targetCompanyId = resolveScopedCompanyId(
      req,
      company_id !== undefined ? company_id : companyId,
    );

    const metadata = await uploadTranslationBundle({
      languageCode: language_code ?? languageCode,
      namespace,
      companyId: targetCompanyId,
      mode,
      translationsJson:
        translations_json !== undefined ? translations_json : translationsJson,
      updatedBy: req.user?.id,
    });

    return res.status(200).json({
      success: true,
      message: "Translation bundle uploaded successfully.",
      data: serializeBigInt(metadata),
    });
  } catch (error) {
    console.error("[i18n-admin] uploadBundle error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to upload translation bundle",
    });
  }
};

export const exportBundle = async (req, res) => {
  try {
    const {
      company_id,
      companyId,
      lang,
      ns = "mobile",
      type = "merged",
    } = req.query || {};

    const targetCompanyId = resolveScopedCompanyId(
      req,
      company_id !== undefined ? company_id : companyId,
    );

    const bundleJson = await exportTranslationBundle({
      companyId: targetCompanyId,
      lang,
      ns,
      type,
    });

    const filename = `i18n-${ns}-${lang}-company-${targetCompanyId.toString()}-${type}.json`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    return res.status(200).json(serializeBigInt(bundleJson));
  } catch (error) {
    console.error("[i18n-admin] exportBundle error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to export translation bundle",
    });
  }
};
