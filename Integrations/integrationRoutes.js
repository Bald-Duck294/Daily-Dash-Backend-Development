import express from "express";
import { verifySahajApiKey } from "./sahajAuthMiddleware.js";
import {
  getUserContext,
  generateReport,
  downloadReport,
} from "./integrationController.js";

const integrationRouter = express.Router();

integrationRouter.post("/user-context", verifySahajApiKey, getUserContext);
integrationRouter.post("/reports/generate", verifySahajApiKey, generateReport);
integrationRouter.get("/download/:token", downloadReport);

export default integrationRouter;
