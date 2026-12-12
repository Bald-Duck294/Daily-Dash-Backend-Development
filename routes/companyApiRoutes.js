import express from "express";
// import * as companyController from "../controllers/companyController.js";
import * as companyController from "../controller/companyController.js";
import { verifyToken } from "../middlewares/authMiddleware.js";
import { upload, processAndUploadImages } from "../middlewares/imageUpload.js";
const companyRouter = express.Router();

const uploadCompanyLogo = [
  upload.fields([{ name: "logo", maxCount: 1 }]),
  processAndUploadImages([{ fieldName: "logo", folder: "company_logos", maxCount: 1 }]),
];

// Route to get all companies and create a new company
// GET /api/companies
// POST /api/companies
companyRouter
  .route("/")
  .get(companyController.getAllCompanies)
  .post(...uploadCompanyLogo, companyController.createCompany);

companyRouter.get("/count", companyController.getCompaniesCount);
// companyRouter.get(
//   "/onboarding-status",
//   verifyToken,
//   companyController.getOnboardingStatus,
// );
// Route to get, update, and delete a specific company by ID
// GET /api/companies/:id
// POST /api/companies/:id (for update)
// DELETE /api/companies/:id

companyRouter.post("/setup", verifyToken, companyController.setupCompany);
companyRouter.post("/reset", verifyToken, companyController.companyReset);
companyRouter.post("/:id/toggle-stepper", verifyToken, companyController.toggleCompanyStepper);
companyRouter
  .route("/:id")
  .get(companyController.getCompanyById)

  .post(...uploadCompanyLogo, companyController.updateCompany) // Using POST for updates as you requested
  .delete(companyController.deleteCompany);

export default companyRouter;
