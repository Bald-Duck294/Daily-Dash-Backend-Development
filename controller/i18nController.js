import { getActiveLanguages, getRuntimeBundle } from "../services/i18nService.js";
import { serializeBigInt } from "../utils/serializer.js";

const NON_NEG_INT_REGEX = /^\d+$/;
const NAMESPACE_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

const normalizeEtag = (tag) =>
  String(tag)
    .trim()
    .replace(/^W\//i, "")
    .replace(/^"(.*)"$/, "$1");

const isEtagMatch = (ifNoneMatchHeader, currentEtag) => {
  if (!ifNoneMatchHeader || typeof ifNoneMatchHeader !== "string") {
    return false;
  }
  const target = normalizeEtag(currentEtag);
  return ifNoneMatchHeader
    .split(",")
    .map((t) => t.trim())
    .some((t) => t === "*" || normalizeEtag(t) === target);
};

export const getLanguages = async (req, res) => {
  try {
    const data = await getActiveLanguages();
    return res.status(200).json({
      success: true,
      ...data,
    });
  } catch (error) {
    console.error("[i18n] getLanguages error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch supported languages",
    });
  }
};

export const getBundle = async (req, res) => {
  try {
    const rawCompanyId =
      req.query.companyId !== undefined ? String(req.query.companyId).trim() : "0";
    const rawLang =
      req.query.lang !== undefined ? String(req.query.lang).trim() : undefined;
    const rawNs =
      req.query.ns !== undefined ? String(req.query.ns).trim() : "mobile";

    if (!NON_NEG_INT_REGEX.test(rawCompanyId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid companyId. Must be a non-negative integer.",
      });
    }

    if (!NAMESPACE_REGEX.test(rawNs)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid namespace. Must be 1-64 alphanumeric, underscore, or hyphen characters.",
      });
    }

    const { etag, payload } = await getRuntimeBundle({
      companyId: BigInt(rawCompanyId),
      lang: rawLang,
      ns: rawNs,
    });

    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, max-age=60");

    if (isEtagMatch(req.headers["if-none-match"], etag)) {
      return res.status(304).end();
    }

    return res.status(200).json(serializeBigInt(payload));
  } catch (error) {
    console.error("[i18n] getBundle error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch translation bundle",
    });
  }
};
