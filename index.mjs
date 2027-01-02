import express from "express";
import cors from "cors";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
// import { verifyToken } from "./utils/jwt.js";

import { verifyToken } from "./middlewares/authMiddleware.js";
import getLocationRoutes from "./routes/LocationRoutes.js";
import location_types_router from "./routes/locationTypes.js";
import configRouter from "./routes/configRoutes.js";
import clean_review_Router from "./routes/CleanerReviewRoutes.js";
// import reviewRoutes from "./routes/reviewRoutes.js";
import reviewRoutes from "./routes/reviewRoutes.js";
import loginRoute from "./routes/loginApi.js";
import clen_assign_router from "./routes/clen_assignRoutes.js";
import userRouter from "./routes/userRoutes.js";
import companyRouter from "./routes/companyApiRoutes.js";
import roleRouter from "./routes/roleRoutes.js";
import registered_users_router from "./routes/registerUserApi.js";
import dotenv from "dotenv";
import reportRouter from "./routes/reportsRoutes.js";
import facility_company_router from "./routes/facilityCompanyRoutes.js";
import shift_router from "./routes/shiftRoutes.js";
import fcmRoutes from "./routes/fcmRoutes.js";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import serviceReqRouter from "./routes/serviceRequestRoute.js";
import shiftAssign_router from "./routes/shiftAssignRoutes.js";
import dropdownlist_router from "./routes/dropdownlist.route.js";
import getPhotoRoutes from "./routes/photoRoute.js";
import iotRoutes from "./routes/iotRoutes.js";
import { botServiceAuth } from "./middlewares/botServiceAuth.js";
import getattendanceRoute from "./routes/attendanceRoute.js";
import systemLimitsRouter from "./routes/systemLimitsRoutes.js";
import workspaceRouter from "./routes/workspaceRoutes.js";
import ai_insights_Router from "./routes/aiInsightRoute.js";
import slaConfigRoutes from "./routes/slaConfigRoutes.js";
import slaPenaltyRoutes from "./routes/slaPenaltyRoutes.js";
import userReviewQrRoutes from "./routes/userReviewQrRoutes.js";
import slaLogsRoutes from "./routes/slaLogsRoutes.js";
import slaCronRoutes from "./routes/slaCronRoutes.js";
import facilitySlaRoutes from "./routes/facilitySlaRoutes.js";
import reviewManagementRoutes from "./routes/reviewManagementRoutes.js";
import featureManagementRoutes from "./routes/featureManagementRoutes.js";
import cleaningRequestRoutes from "./routes/cleaningRequestRoutes.js";
import integrationRoutes from "./Integrations/integrationRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import i18nRoutes from "./routes/i18nRoutes.js";
import i18nAdminRoutes from "./routes/i18nAdminRoutes.js";
import { startSlaEscalationWorker } from "./workers/slaEscalationWorker.js";
import { startWashroomReportCronWorker } from "./workers/washroomReportCronWorker.js";
import { startSlaPenaltyWorker } from "./workers/slaPenaltyWorker.js";
dotenv.config();

// ✅ NAYA FIREBASE INITIALIZATION LOGIC (.env se read karega)
const serviceAccount = {
  type: process.env.FIREBASE_TYPE,
  project_id: process.env.FIREBASE_PROJECT_ID,
  private_key_id: process.env.FIREBASE_PRIVATE_KEY_ID,
  // This replace is super important to fix newline characters from .env
  private_key: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  client_email: process.env.FIREBASE_CLIENT_EMAIL,
  client_id: process.env.FIREBASE_CLIENT_ID,
  auth_uri: process.env.FIREBASE_AUTH_URI,
  token_uri: process.env.FIREBASE_TOKEN_URI,
  auth_provider_x509_cert_url: process.env.FIREBASE_AUTH_PROVIDER_CERT_URL,
  client_x509_cert_url: process.env.FIREBASE_CLIENT_CERT_URL,
  universe_domain: process.env.FIREBASE_UNIVERSE_DOMAIN,
};

// Check explicitly if we have the variables before initializing
if (getApps().length === 0 && process.env.FIREBASE_PROJECT_ID) {
  initializeApp({
    credential: cert(serviceAccount),
  });
}

const app = express();
app.use(express.json());

// ✅ Correct CORS setup (put before routes)
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:8100", // Ionic dev
  "http://localhost:8101", // Ionic dev
  "http://localhost:8102", // Ionic dev
  "capacitor://localhost", // Capacitor native
  "ionic://localhost", // Ionic native
  "https://localhost", // Ionic native
  "http://localhost", // Ionic native
  "https://safai-index-frontend.onrender.com", // your frontend (change if needed)
  "https://safai-index.vercel.app",
  "https://saaf-ai.vercel.app",
  "https://safaiindex.vercel.app",
  "https://safai-form.vercel.app",
  "https://safai-index-livid.vercel.app",
  "https://daily-dash-alpha.vercel.app", // Added new frontend domain
];

// app.use(
//   cors({
//     origin: "*",
//     methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
//     allowedHeaders: ["Content-Type", "Authorization"],
//     credentials: true,
//   }),
// );
const corsOptions = {
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      // Fallback: reflect the origin anyway to prevent strict blocking while migrating
      callback(null, true);
    }
  },
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "x-bot-key"],
  credentials: true,
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// Bot key auth middleware (falls back to normal JWT when x-bot-key is absent)
app.use(botServiceAuth);

// Routes
app.use("/api/iot", iotRoutes);

app.use("/api/auth", loginRoute);
app.use("/api/fcm", fcmRoutes);
app.use("/api/reports", reportRouter);
app.use("/api/facility-companies", facility_company_router);
app.use("/api/service-req", serviceReqRouter);
app.use("/api/dropdown-list", dropdownlist_router);

// app.use("/api", verifyToken);

app.use("/api/locations", getLocationRoutes);
// app.use("/api", getLocationRoutes);
app.use("/api/location-types", location_types_router);
app.use("/api/configurations", configRouter);
app.use("/api/reviews", reviewRoutes);
app.use("/api/qr-reviews", userReviewQrRoutes);
app.use("/api/assignments", clen_assign_router);
app.use("/api/cleaner-reviews", clean_review_Router);
app.use("/api/users", userRouter);
app.use("/api/companies", companyRouter);
app.use("/api/roles", roleRouter);
app.use("/api/shifts", shift_router);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/shifts-assign", shiftAssign_router);
app.use("/api/photo", getPhotoRoutes);
app.use("/api/attendance", getattendanceRoute);
app.use("/api/limits", systemLimitsRouter);
app.use("/api/workspace", workspaceRouter);
app.use("/uploads", express.static("uploads"));
app.use("/api/ai-insights", ai_insights_Router);
app.use("/api/sla-config", slaConfigRoutes);
app.use("/api/sla-penalty", slaPenaltyRoutes);
app.use("/api/sla-logs", slaLogsRoutes);
app.use("/api/sla-cron", slaCronRoutes);
app.use("/api/facility-sla", facilitySlaRoutes);
app.use("/api/review-management", reviewManagementRoutes);
app.use("/api/feature-management", featureManagementRoutes);
app.use("/api/cleaning-requests", cleaningRequestRoutes);
app.use("/api/cleaning_requests", cleaningRequestRoutes);
app.use("/api/integrations/sahaj", integrationRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/i18n", i18nRoutes);
app.use("/api/admin/i18n", i18nAdminRoutes);
// app.use("/api", registered_users_router);

app.use((err, req, res, next) => {
  // Set CORS headers even for errors
  res.header("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.header("Access-Control-Allow-Credentials", "true");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With",
  );

  console.error("Error:", err);
  res.status(err.status || 500).json({
    error: err.message || "Internal Server Error",
  });
});

app.get("/", (req, res) => {
  res.send("Hi there, Your server has successfully started");
});

// 2. The Push Notification Endpoint
app.post("/api/send-push", async (req, res) => {
  // fcmToken is the token you get from your frontend hook
  const { fcmToken, title, body, type, taskId, reviewId } = req.body;

  if (!fcmToken) {
    return res.status(400).json({ error: "fcmToken is required" });
  }

  // 🚨 THIS IS THE MAGIC 🚨
  // Notice there is NO "notification" object here.
  // It is ONLY a "data" object. This forces Android to stay quiet
  // and lets your Service Worker draw the custom mascot notification.
  const message = {
    token: fcmToken,
    data: {
      title: title || "Custom Safai Test",
      body: body || "This is a data-only test notification.",
      type: type || "task",
      taskId: taskId || "12345",
      reviewId: reviewId || "",
    },
  };

  try {
    const response = await getMessaging().send(message);
    console.log("Successfully sent message:", response);
    res.status(200).json({
      success: true,
      message: "Data-only push sent successfully!",
      firebaseResponse: response,
    });
  } catch (error) {
    console.error("Error sending message:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Error handling middleware (add BEFORE app.listen)

// console.log(BigInt('123'));
const PORT = process.env.PORT;
app.listen(PORT, () => {
  console.log(
    `----------/////Server running on port ${PORT}\\\\\\\------------`,
  );
  // Start background cron worker for SLA escalations & penalties (enabled only for local dev / testing)
  if (process.env.ENABLE_INPROCESS_CRON === "true") {
    console.log("⏰ [CRON] Starting in-process SLA escalation & washroom report workers (penalty cron disabled)");
    startSlaEscalationWorker();
    // startSlaPenaltyWorker(); // Disabled per request
    startWashroomReportCronWorker();
  } else {
    console.log("ℹ️ [CRON] In-process cron workers disabled (Render Cron / external scheduler mode)");
  }
});

export default app;


