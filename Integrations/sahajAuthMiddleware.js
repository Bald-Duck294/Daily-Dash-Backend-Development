import crypto from "crypto";

/**
 * Verifies the `x-api-key` header against `process.env.SAHAJ_INTEGRATION_API_KEY`
 * using constant-time comparison (`crypto.timingSafeEqual`).
 */
export const verifySahajApiKey = (req, res, next) => {
  const expectedKey = process.env.SAHAJ_INTEGRATION_API_KEY?.trim();
  const providedKey = req.headers["x-api-key"];

  if (!expectedKey || typeof providedKey !== "string" || !providedKey) {
    return res.status(401).json({
      success: false,
      errorCode: "UNAUTHORIZED",
      message: "Invalid API key",
    });
  }

  const expectedBuf = Buffer.from(expectedKey, "utf8");
  const providedBuf = Buffer.from(providedKey.trim(), "utf8");

  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return res.status(401).json({
      success: false,
      errorCode: "UNAUTHORIZED",
      message: "Invalid API key",
    });
  }

  return next();
};
