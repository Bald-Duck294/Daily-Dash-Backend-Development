import express from "express";
import { getLanguages, getBundle } from "../controller/i18nController.js";

const router = express.Router();

// Public / lightweight runtime endpoints
router.get("/languages", getLanguages);
router.get("/bundle", getBundle);

export default router;
