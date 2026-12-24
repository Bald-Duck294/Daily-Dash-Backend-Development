import prisma from "../config/prismaClient.mjs";
import RBACFilterService from "../utils/rbacFilterService.js";
import { serializeBigInt } from "../utils/serializer.js";
import { getCompanySLAConfiguration } from "../services/slaConfigurationService.js";

/**
 * Builds SLA-aware conditions for cleaner_review queries in reports.
 * - If company SLA is OFF: returns standard/legacy filter (no is_latest restriction).
 * - If company SLA is ON:
 *    - Washrooms with SLA ON => requires is_latest: true
 *    - Washrooms with SLA OFF => standard filter without is_latest restriction
 */
const buildSlaAwareReviewFilter = async (companyId, locations = []) => {
  if (!companyId || !locations || locations.length === 0) {
    return { isSlaActive: false, slaWhereCondition: {} };
  }

  try {
    const companySla = await getCompanySLAConfiguration(companyId);
    const isCompanySlaOn = Boolean(companySla?.enabled);

    if (!isCompanySlaOn) {
      return {
        isSlaActive: false,
        slaWhereCondition: {},
      };
    }

    const slaOnLocationIds = [];
    const slaOffLocationIds = [];

    for (const loc of locations) {
      const locSla =
        loc.sla_config && typeof loc.sla_config === "object"
          ? loc.sla_config
          : null;
      const isWashroomExplicitlyOff =
        locSla && (locSla.enabled === false || locSla.is_active === false);

      if (isWashroomExplicitlyOff) {
        slaOffLocationIds.push(loc.id);
      } else {
        slaOnLocationIds.push(loc.id);
      }
    }

    // Case 1: All locations have SLA ON
    if (slaOffLocationIds.length === 0) {
      return {
        isSlaActive: true,
        slaWhereCondition: {
          is_latest: true,
        },
      };
    }

    // Case 2: All locations have SLA OFF
    if (slaOnLocationIds.length === 0) {
      return {
        isSlaActive: false,
        slaWhereCondition: {},
      };
    }

    // Case 3: Mixed locations
    return {
      isSlaActive: true,
      slaWhereCondition: {
        OR: [
          {
            location_id: { in: slaOnLocationIds },
            is_latest: true,
          },
          {
            location_id: { in: slaOffLocationIds },
          },
        ],
      },
    };
  } catch (error) {
    console.error("Error evaluating SLA config in reports:", error);
    return { isSlaActive: false, slaWhereCondition: {} };
  }
};

export const getZoneWiseReport = async (req, res) => {
  try {
    const { company_id, type_id, start_date, end_date, fields, review_filter } =
      req.query;

    const user = req.user; // ✅ From verifyToken middleware

    console.log("Report params:", {
      company_id,
      type_id,
      start_date,
      end_date,
      review_filter,
      user_role_id: user?.role_id,
    });

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    // ✅ BUILD LOCATION WHERE CLAUSE WITH RBAC FILTER
    // This handles both admin (all locations) and supervisor (assigned locations only)
    const locationWhereClause = {
      company_id: BigInt(company_id),
    };

    // ✅ Apply RBAC location filter (same as cleaner_review)
    // For Supervisor (role_id=3): filters to only their assigned locations
    // For Admin/Super-Admin: no filter (all locations)
    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "location_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    if (type_id) {
      locationWhereClause.type_id = BigInt(type_id);
    }

    const requestedFields = fields ? fields.split(",") : [];

    // Fetch locations with RBAC filtering
    const locations = await prisma.locations.findMany({
      where: locationWhereClause,
      include: {
        location_types: {
          select: {
            id: true,
            name: true,
          },
        },
        facility_companies: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    console.log(
      `Found ${locations.length} locations for company ${company_id} (with RBAC filter for role ${user?.role_id})`,
    );

    // Build where clause for cleaner reviews
    // ❌ NO supervisor_id filter needed - location filtering already restricts this
    const reviewWhereClause = {
      company_id: BigInt(company_id),
      status: "completed",
    };

    // Filter by date range
    if (start_date || end_date) {
      reviewWhereClause.created_at = {};
      if (start_date) {
        reviewWhereClause.created_at.gte = new Date(start_date);
      }
      if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        reviewWhereClause.created_at.lte = endDateTime;
      }
    }

    // Get location IDs from RBAC-filtered locations
    const locationIds = locations.map((loc) => loc.id);

    // ✅ Evaluate SLA-aware filter for cleaner reviews
    const { slaWhereCondition } = await buildSlaAwareReviewFilter(
      company_id,
      locations,
    );

    const finalReviewWhere = {
      ...reviewWhereClause,
      ...slaWhereCondition,
    };
    if (!slaWhereCondition.OR) {
      finalReviewWhere.location_id = {
        in: locationIds, // ✅ Restricts by RBAC-filtered locations
      };
    }

    // ✅ Fetch reviews for RBAC-filtered locations only
    const cleanerReviews = await prisma.cleaner_review.findMany({
      where: finalReviewWhere,
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
          },
        },
        company: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: {
        created_at: "desc",
      },
    });

    console.log(
      `Found ${cleanerReviews.length} cleaner reviews from RBAC-filtered locations`,
    );

    // Fetch hygiene scores for these locations
    const hygieneScoresWhereClause = {
      location_id: {
        in: locationIds, // ✅ Also filtered by RBAC
      },
    };

    if (start_date || end_date) {
      hygieneScoresWhereClause.inspected_at = {};
      if (start_date) {
        hygieneScoresWhereClause.inspected_at.gte = new Date(start_date);
      }
      if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        hygieneScoresWhereClause.inspected_at.lte = endDateTime;
      }
    }

    const hygieneScoresData = await prisma.hygiene_scores.findMany({
      where: hygieneScoresWhereClause,
      select: {
        location_id: true,
        score: true,
        inspected_at: true,
      },
      orderBy: {
        inspected_at: "desc",
      },
    });

    console.log(`Found ${hygieneScoresData.length} hygiene scores`);

    // Group data by location
    const reviewsByLocation = {};
    const hygieneScoresByLocation = {};

    // Group cleaner reviews
    for (const review of cleanerReviews) {
      const locationId = review.location_id?.toString();
      if (!locationId) continue;

      if (!reviewsByLocation[locationId]) {
        reviewsByLocation[locationId] = [];
      }
      reviewsByLocation[locationId].push(review);
    }

    // Group hygiene scores
    for (const hygieneScore of hygieneScoresData) {
      const locationId = hygieneScore.location_id?.toString();
      if (!locationId) continue;

      if (!hygieneScoresByLocation[locationId]) {
        hygieneScoresByLocation[locationId] = [];
      }
      hygieneScoresByLocation[locationId].push(
        parseFloat(hygieneScore.score || 0),
      );
    }

    // Build report data for ALL RBAC-filtered locations
    const reportData = [];

    for (const location of locations) {
      const locationId = location.id.toString();
      const reviews = reviewsByLocation[locationId] || [];
      const hygieneScores = hygieneScoresByLocation[locationId] || [];

      // Apply review filter logic
      const hasReviews = reviews.length > 0;

      if (review_filter === "with_reviews" && !hasReviews) {
        continue;
      }

      if (review_filter === "without_reviews" && hasReviews) {
        continue;
      }

      // Get latest review (if exists)
      const latestReview = reviews[0];

      // Calculate average rating from hygiene scores
      const avgRating =
        hygieneScores.length > 0
          ? hygieneScores.reduce((sum, score) => sum + score, 0) /
            hygieneScores.length
          : 0;

      // Current score from latest cleaner review
      const currentScore = latestReview?.score || 0;

      // Get unique cleaners
      const uniqueCleaners = new Set(
        reviews.map((r) => r.cleaner_user_id?.toString()).filter(Boolean),
      );
      console.log(uniqueCleaners, "unique cleaners");
      const reportItem = {
        // Location details
        location_id: locationId,
        location_name: location.name || "Unknown",
        address: location.address || "N/A",
        city: location.city || "N/A",
        state: location.state || "N/A",
        district: location.dist || "N/A",
        zone: location.location_types?.name || "N/A",
        latitude: location.latitude || null,
        longitude: location.longitude || null,

        // Cleaner details (from latest review if exists)
        cleaner_id: latestReview?.cleaner_user_id?.toString() || null,
        cleaner_name: latestReview?.cleaner_user?.name || "Not Assigned",
        cleaner_phone: latestReview?.cleaner_user?.phone || "N/A",

        // Scores
        current_score: parseFloat(currentScore.toFixed(2)),
        average_rating: parseFloat(avgRating.toFixed(2)),
        hygiene_score_count: hygieneScores.length,

        // Review details
        review_status: latestReview?.status || "No Reviews",
        last_review_date: latestReview?.created_at || null,
        total_reviews: reviews.length,
        unique_cleaners: uniqueCleaners.size,
        has_reviews: hasReviews,

        // Company details
        company_name:
          latestReview?.company?.name || location.companies?.name || "N/A",
        facility_company: location.facility_companies?.name || "Not Assigned",
        facility_company_id:
          location.facility_companies?.id?.toString() || null,
        facility_company_phone: location.facility_companies?.phone || null,
        facility_company_email: location.facility_companies?.email || null,

        // Optional fields
        ...(requestedFields.includes("pincode") && {
          pincode: location.pincode || "N/A",
        }),
        ...(requestedFields.includes("tasks") && {
          tasks: latestReview?.tasks || [],
        }),
        ...(requestedFields.includes("comments") && {
          initial_comment: latestReview?.initial_comment || "",
          final_comment: latestReview?.final_comment || "",
        }),
        ...(requestedFields.includes("photos") && {
          before_photos: latestReview?.before_photo || [],
          after_photos: latestReview?.after_photo || [],
        }),
      };

      reportData.push(reportItem);
    }

    // Sort by current score (descending)
    reportData.sort((a, b) => b.current_score - a.current_score);

    // Get company name
    const companyName = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    // ✅ Add user role info to metadata
    const reportMetadata = {
      organization: companyName?.name || "N/A",
      organization_logo: companyName?.logo_url || null,
      zone: type_id
        ? locations[0]?.location_types?.name || "Selected Zone"
        : "All Zones",
      date_range: {
        start: start_date || "Beginning",
        end: end_date || "Now",
      },
      report_type: "Zone-wise Cleaner Activity Report",
      generated_on: new Date().toISOString(),

      // ✅ Add RBAC info
      user_role_id: user?.role_id,
      user_role_name: user?.role?.name || "Unknown",
      generated_by_user_id: user?.id,

      // Filter information
      review_filter: review_filter || "all",
      filter_description:
        review_filter === "with_reviews"
          ? "Showing only locations with reviews"
          : review_filter === "without_reviews"
            ? "Showing only locations without reviews"
            : "Showing all locations",

      // Statistics
      total_locations: reportData.length,
      total_reviews: reportData.reduce(
        (sum, item) => sum + item.total_reviews,
        0,
      ),
      locations_with_reviews: reportData.filter((item) => item.has_reviews)
        .length,
      locations_without_reviews: reportData.filter((item) => !item.has_reviews)
        .length,

      // Averages
      average_score_overall:
        reportData.length > 0
          ? parseFloat(
              (
                reportData.reduce((sum, item) => sum + item.current_score, 0) /
                reportData.length
              ).toFixed(2),
            )
          : 0,
      average_rating_overall:
        reportData.length > 0
          ? parseFloat(
              (
                reportData.reduce((sum, item) => sum + item.average_rating, 0) /
                reportData.length
              ).toFixed(2),
            )
          : 0,
    };

    res.status(200).json({
      status: "success",
      message: "Report generated successfully",
      metadata: reportMetadata,
      data: reportData,
      count: reportData.length,
    });
  } catch (error) {
    console.error("Error generating zone-wise report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

const convertBigIntToString = (obj) => {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === "bigint") {
    return obj.toString();
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => convertBigIntToString(item));
  }

  if (typeof obj === "object") {
    const converted = {};
    for (const key in obj) {
      if (obj.hasOwnProperty(key)) {
        converted[key] = convertBigIntToString(obj[key]);
      }
    }
    return converted;
  }

  return obj;
};

export const getDailyCleaningReport = async (req, res) => {
  console.log("🔍 Generating Daily Cleaning Report");
  try {
    const {
      company_id,
      start_date,
      end_date,
      location_id,
      cleaner_id,
      status_filter,
      type_id,
    } = req.query;
    const user = req.user; // ✅ From verifyToken middleware

    console.log("📥 Request Params:", {
      company_id,
      location_id,
      cleaner_id,
      type_id,
      user_role_id: user?.role_id,
    });

    if (!company_id) {
      return res
        .status(400)
        .json({ status: "error", message: "company_id is required" });
    }

    // Fetch company details
    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // ✅ STEP 1: Get RBAC-filtered locations for this user
    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "daily_cleaning_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    // If specific location_id is provided, add it to filter
    if (location_id && location_id !== "undefined") {
      locationWhereClause.id = BigInt(location_id);
    }

    // ✅ Add type_id filter if provided
    if (type_id && type_id !== "undefined") {
      locationWhereClause.type_id = BigInt(type_id);
    }

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        state: true,
        sla_config: true,
        location_types: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const allowedLocationIds = allowedLocations.map((loc) => loc.id);

    console.log(`✅ User has access to ${allowedLocationIds.length} locations`);

    if (allowedLocationIds.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations accessible to your role",
        data: [],
        count: 0,
        metadata: {
          report_type: "Daily Cleaning Report",
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
          total_tasks: 0,
          completed_tasks: 0,
          ongoing_tasks: 0,
        },
      });
    }

    // ✅ Evaluate SLA-aware filter for cleaner reviews
    const { slaWhereCondition } = await buildSlaAwareReviewFilter(
      company_id,
      allowedLocations,
    );

    // ✅ STEP 2: Build WHERE clause for cleaner_review with RBAC location filter
    const whereClause = {
      company_id: BigInt(company_id),
      ...slaWhereCondition,
    };

    if (!slaWhereCondition.OR) {
      whereClause.location_id = { in: allowedLocationIds }; // ✅ Only RBAC-filtered locations
    }

    if (cleaner_id) whereClause.cleaner_user_id = BigInt(cleaner_id);
    if (status_filter && status_filter !== "all")
      whereClause.status = status_filter;

    // Date range filtering
    if (start_date || end_date) {
      whereClause.created_at = {};
      if (start_date && end_date) {
        let startDateTime = new Date(start_date);
        let endDateTime = new Date(end_date);
        if (startDateTime > endDateTime) {
          [startDateTime, endDateTime] = [endDateTime, startDateTime];
        }
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.gte = startDateTime;
        whereClause.created_at.lte = endDateTime;
      } else if (start_date) {
        whereClause.created_at.gte = new Date(start_date);
      } else if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.lte = endDateTime;
      }
    }

    // Fetch all matching cleaner review tasks
    const tasks = await prisma.cleaner_review.findMany({
      where: whereClause,
      include: {
        cleaner_user: { select: { name: true, phone: true } },
        location: {
          select: {
            name: true,
            location_types: { select: { name: true } },
          },
        },
      },
      orderBy: { created_at: "desc" },
    });

    console.log(`✅ Fetched ${tasks.length} tasks for RBAC-filtered locations`);

    if (tasks.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No cleanings found",
        data: [],
        count: 0,
        metadata: {
          report_type: "Daily Cleaning Report",
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
          total_tasks: 0,
          completed_tasks: 0,
          ongoing_tasks: 0,
        },
      });
    }

    // ✅ Get all unique location IDs from the tasks (already RBAC-filtered)
    const locationIds = [
      ...new Set(tasks.map((task) => task.location_id).filter(Boolean)),
    ];

    // ✅ Calculate average rating per location from cleaner_review scores
    const reviewsByLocation = new Map();

    tasks.forEach((task) => {
      const locId = task.location_id?.toString();
      if (!locId || !task.score) return;

      if (!reviewsByLocation.has(locId)) {
        reviewsByLocation.set(locId, []);
      }
      reviewsByLocation.get(locId).push(Number(task.score));
    });

    // ✅ Calculate average score per location from cleaner reviews
    const averageScoresMap = new Map();
    reviewsByLocation.forEach((scores, locId) => {
      const avgScore =
        scores.reduce((sum, score) => sum + score, 0) / scores.length;
      averageScoresMap.set(locId, avgScore);
    });

    console.log(
      "📈 Average Scores by Location:",
      Object.fromEntries(averageScoresMap),
    );

    // ✅ Transform the data with average ratings per washroom
    const reportData = tasks.map((task) => {
      const startTime = new Date(task.created_at);
      const endTime =
        task.status === "completed" ? new Date(task.updated_at) : null;
      const now = new Date();

      const durationMinutes = endTime
        ? Math.round((endTime - startTime) / 60000)
        : Math.round((now - startTime) / 60000);

      const aiScore = task.score || 0;

      // ✅ Get the average rating for this location from cleaner reviews
      const avgLocationRating =
        averageScoresMap.get(task.location_id?.toString()) || 0;

      return {
        task_id: task.id.toString(),
        cleaner_name: task.cleaner_user?.name || "Unknown",
        cleaner_phone: task.cleaner_user?.phone || "N/A",
        washroom_name: task.location?.name || "Unknown",
        washroom_full_name: `${task.location?.name || "Unknown"}${task.location?.location_types?.name ? ` (${task.location.location_types.name})` : ""}`,
        task_start_time: task.created_at,
        task_end_time: endTime,
        duration_minutes: durationMinutes,
        before_photo: task.before_photo || [],
        after_photo: task.after_photo || [],

        // ✅ AI score for this specific task
        ai_score: parseFloat(aiScore.toFixed(2)),

        // ✅ Average rating for this washroom (from all reviews)
        washroom_avg_rating: parseFloat(avgLocationRating.toFixed(2)),

        status: task.status,
      };
    });

    const { length: total_tasks } = reportData;
    const completed_tasks = reportData.filter(
      (t) => t.status === "completed",
    ).length;
    const ongoing_tasks = total_tasks - completed_tasks;

    // ✅ Calculate overall average AI score
    const overall_avg_ai_score =
      total_tasks > 0
        ? (
            reportData.reduce((sum, t) => sum + t.ai_score, 0) / total_tasks
          ).toFixed(2)
        : 0;

    const reportMetadata = {
      report_type: "Daily Cleaning Report",
      generated_on: new Date().toISOString(),
      organization: company.name,
      organization_logo: company.logo_url || null,
      user_role_id: user?.role_id,
      date_range: { start: start_date || "Beginning", end: end_date || "Now" },
      total_tasks,
      completed_tasks,
      ongoing_tasks,
      overall_avg_ai_score: parseFloat(overall_avg_ai_score),
      total_locations: locationIds.length,
    };

    console.log("✅ Daily Cleaning Report generated:", reportMetadata);

    res.status(200).json({
      status: "success",
      message: "Daily Cleaning report generated successfully",
      metadata: reportMetadata,
      data: reportData,
      count: total_tasks,
    });
  } catch (error) {
    console.error("❌ Error generating daily cleaning report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate daily cleaning report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getWashroomReport = async (req, res) => {
  console.log("🔍 Generating Washroom Report (Single or All)");
  try {
    let {
      company_id,
      start_date,
      end_date,
      location_id,
      cleaner_id,
      status_filter,
      type_id,
    } = req.query;

    const user = req.user; // ✅ From verifyToken middleware

    console.log("📥 Request Params:", {
      company_id,
      start_date,
      end_date,
      location_id,
      user_role_id: user?.role_id,
    });

    // Validation
    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    // Fetch company details
    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // ✅ STEP 1: Get RBAC-filtered locations for this user
    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "washroom_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    // If specific location_id is provided, add it to filter
    if (location_id && location_id !== "undefined") {
      locationWhereClause.id = BigInt(location_id);
    }

    // Add type_id filter if provided
    if (type_id && type_id !== "undefined") {
      locationWhereClause.type_id = BigInt(type_id);
    }

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        state: true,
        sla_config: true,
        location_types: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const allowedLocationIds = allowedLocations.map((loc) => loc.id);

    console.log(`✅ User has access to ${allowedLocationIds.length} locations`);

    if (allowedLocationIds.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations accessible to your role",
        data: [],
        count: 0,
        metadata: {
          report_type: location_id
            ? "Single Washroom Report"
            : "All Washrooms Report",
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          generated_on: new Date().toISOString(),
          user_role_id: user?.role_id,
        },
      });
    }

    // Determine report type
    const isSingleWashroom = !!location_id;
    const reportType = isSingleWashroom
      ? "Single Washroom Report"
      : "All Washrooms Report";

    console.log(`📊 Report Type: ${reportType}`);

    // ✅ Evaluate SLA-aware filter for cleaner reviews
    const { slaWhereCondition } = await buildSlaAwareReviewFilter(
      company_id,
      allowedLocations,
    );

    // ✅ STEP 2: Build WHERE clause for cleaner_review (with RBAC location filter)
    const whereClause = {
      company_id: BigInt(company_id),
      ...slaWhereCondition,
      ...(cleaner_id && { cleaner_user_id: BigInt(cleaner_id) }),
      ...(status_filter &&
        status_filter !== "all" && { status: status_filter }),
    };

    if (!slaWhereCondition.OR) {
      whereClause.location_id = { in: allowedLocationIds }; // ✅ Only RBAC-filtered locations
    }

    // Date range filtering with proper validation
    if (start_date || end_date) {
      whereClause.created_at = {};

      if (start_date && end_date) {
        let startDateTime = new Date(start_date);
        let endDateTime = new Date(end_date);

        // Auto-swap if dates are reversed
        if (startDateTime > endDateTime) {
          console.warn("⚠️ Dates reversed, swapping...");
          [startDateTime, endDateTime] = [endDateTime, startDateTime];
        }

        endDateTime.setHours(23, 59, 59, 999);

        whereClause.created_at.gte = startDateTime;
        whereClause.created_at.lte = endDateTime;

        console.log("📅 Adjusted Date Range:", {
          from: startDateTime.toISOString(),
          to: endDateTime.toISOString(),
        });
      } else if (start_date) {
        whereClause.created_at.gte = new Date(start_date);
      } else if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.lte = endDateTime;
      }
    }

    console.log(
      "🔎 Final Where Clause:",
      JSON.stringify(
        whereClause,
        (key, value) => (typeof value === "bigint" ? value.toString() : value),
        2,
      ),
    );

    // Fetch all cleaning tasks (already filtered by RBAC locations)
    const tasks = await prisma.cleaner_review.findMany({
      where: whereClause,
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            phone: true,
            role_id: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            location_types: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { created_at: "desc" },
    });

    console.log(
      `✅ Fetched ${tasks.length} cleaning tasks for RBAC-filtered locations`,
    );

    // Debug if no tasks found
    if (tasks.length === 0) {
      const totalCompanyTasks = await prisma.cleaner_review.count({
        where: {
          company_id: BigInt(company_id),
          location_id: { in: allowedLocationIds },
        },
      });
      console.log(
        `ℹ️ Total tasks in accessible locations: ${totalCompanyTasks}`,
      );
    }

    // Handle empty results (only return early for Single Washroom Report;
    // All Washrooms Report still includes every accessible washroom with "No Activity")
    if (tasks.length === 0 && isSingleWashroom) {
      return res.status(200).json({
        status: "success",
        message: "No tasks found",
        data: [],
        count: 0,
        metadata: {
          report_type: reportType,
          dynamic_report_name: reportType.replace(/\s+/g, "_"),
          is_single_washroom: isSingleWashroom,
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
          washroom_name: null,
          washroom_address: null,
          washroom_type: null,
          total_cleanings: 0,
          completed: 0,
          ongoing: 0,
          avg_rating: 0,
          avg_images_uploaded: 0,
          avg_cleaning_duration: 0,
          score_trend_last_7_days: [],
        },
      });
    }

    // ✅ Get unique location IDs (all accessible locations for All Washrooms Report)
    const locationIds = isSingleWashroom
      ? [...new Set(tasks.map((task) => task.location_id).filter(Boolean))]
      : allowedLocationIds;

    // ✅ Fetch hygiene scores for RBAC-filtered locations
    const hygieneScoresRaw = await prisma.hygiene_scores.findMany({
      where: {
        location_id: { in: locationIds },
        ...(start_date || end_date
          ? {
              created_at: whereClause.created_at,
            }
          : {}),
      },
      select: {
        location_id: true,
        score: true,
        created_at: true,
      },
    });

    console.log(
      `📊 Found ${hygieneScoresRaw.length} hygiene scores for ${locationIds.length} locations`,
    );

    // ✅ Group hygiene scores by location and calculate averages
    const hygieneScoresByLocation = new Map();
    hygieneScoresRaw.forEach((record) => {
      const locId = record.location_id?.toString();
      if (!locId || !record.score) return;

      if (!hygieneScoresByLocation.has(locId)) {
        hygieneScoresByLocation.set(locId, []);
      }
      hygieneScoresByLocation.get(locId).push(Number(record.score));
    });

    // ✅ Calculate average hygiene score per location
    const averageScoresMap = new Map();
    hygieneScoresByLocation.forEach((scores, locId) => {
      const avgScore =
        scores.reduce((sum, score) => sum + score, 0) / scores.length;
      averageScoresMap.set(locId, avgScore);
    });

    console.log("📈 Average Scores Map:", Object.fromEntries(averageScoresMap));

    // ============================================
    // ✅ SINGLE WASHROOM REPORT
    // ============================================
    if (isSingleWashroom) {
      const washroomInfo = tasks[0]?.location;

      // Generate dynamic report name
      const washroomName = washroomInfo?.name || "Unknown_Washroom";
      const isSingleDate = start_date === end_date;
      const dynamicReportName = isSingleDate
        ? `${washroomName.replace(/\s+/g, "_")}_Daily_Report`
        : `${washroomName.replace(/\s+/g, "_")}_Report`;

      // Transform cleaning records
      const cleanings = tasks.map((task) => {
        const startTime = new Date(task.created_at);
        const endTime =
          task.status === "completed" ? new Date(task.updated_at) : null;
        const now = new Date();

        const durationMinutes = endTime
          ? Math.round((endTime - startTime) / 60000)
          : Math.round((now - startTime) / 60000);

        const aiScore = task.score || 0;
        const finalRating =
          averageScoresMap.get(task.location_id?.toString()) || 0;

        return {
          id: task.id.toString(),
          cleaner_name: task.cleaner_user?.name || "Unknown",
          cleaner_phone: task.cleaner_user?.phone || "N/A",
          start_time: task.created_at,
          end_time: endTime,
          status: task.status,
          rating: parseFloat(aiScore.toFixed(2)),
          before_image_count: task.before_photo?.length || 0,
          after_image_count: task.after_photo?.length || 0,
          before_images: task.before_photo || [],
          after_images: task.after_photo || [],
          duration_minutes: durationMinutes,
          final_rating: parseFloat(finalRating.toFixed(2)),
        };
      });

      // Calculate performance metrics
      const completed = cleanings.filter(
        (c) => c.status === "completed",
      ).length;
      const ongoing = cleanings.length - completed;
      const completedCleanings = cleanings.filter(
        (c) => c.status === "completed",
      );

      // ✅ Use hygiene_scores average
      const locId = location_id.toString();
      const avgRating = averageScoresMap.get(locId) || 0;

      console.log(
        `✅ Single Washroom Avg Rating: ${avgRating.toFixed(2)} (from hygiene_scores)`,
      );

      const avgImagesUploaded =
        completedCleanings.length > 0
          ? completedCleanings.reduce(
              (sum, c) => sum + c.before_image_count + c.after_image_count,
              0,
            ) / completedCleanings.length
          : 0;

      const avgCleaningDuration =
        completedCleanings.length > 0
          ? Math.round(
              completedCleanings.reduce(
                (sum, c) => sum + c.duration_minutes,
                0,
              ) / completedCleanings.length,
            )
          : 0;

      // Calculate 7-day score trend
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const scoreTrendData = await prisma.hygiene_scores.findMany({
        where: {
          location_id: BigInt(location_id),
          created_at: { gte: sevenDaysAgo },
        },
        select: {
          created_at: true,
          score: true,
        },
        orderBy: { created_at: "asc" },
      });

      // Group by date
      const trendMap = new Map();
      scoreTrendData.forEach((item) => {
        if (!item.score) return;
        const dateStr = new Date(item.created_at).toISOString().split("T")[0];
        if (!trendMap.has(dateStr)) {
          trendMap.set(dateStr, []);
        }
        trendMap.get(dateStr).push(Number(item.score));
      });

      const scoreTrendLast7Days = Array.from(trendMap.entries()).map(
        ([date, scores]) => ({
          date,
          score: parseFloat(
            (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1),
          ),
        }),
      );

      // Single Washroom Response
      return res.status(200).json({
        status: "success",
        message: "Single Washroom report generated successfully",
        metadata: {
          report_type: "Single Washroom Report",
          dynamic_report_name: dynamicReportName,
          is_single_washroom: true,
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
          // Washroom info
          washroom_id: washroomInfo?.id.toString(),
          washroom_name: washroomInfo?.name || "Unknown",
          washroom_address: washroomInfo?.address || "N/A",
          washroom_type: washroomInfo?.location_types?.name || "N/A",
          washroom_city: washroomInfo?.city || "N/A",
          washroom_state: washroomInfo?.state || "N/A",
          // Performance metrics
          total_cleanings: cleanings.length,
          completed,
          ongoing,
          avg_rating: parseFloat(avgRating.toFixed(2)),
          avg_images_uploaded: Math.round(avgImagesUploaded),
          avg_cleaning_duration: avgCleaningDuration,
          score_trend_last_7_days: scoreTrendLast7Days,
        },
        data: cleanings,
        count: cleanings.length,
      });
    }

    // ============================================
    // ✅ ALL WASHROOMS REPORT (Includes ALL accessible washrooms)
    // ============================================
    else {
      // Group tasks by washroom
      const washroomMap = new Map();

      tasks.forEach((task) => {
        const locId = task.location_id?.toString();
        if (!locId) return;

        if (!washroomMap.has(locId)) {
          washroomMap.set(locId, {
            location: task.location,
            cleanings: [],
          });
        }
        washroomMap.get(locId).cleanings.push(task);
      });

      // Find washrooms with NO tasks in the selected date range
      const inactiveLocations = allowedLocations.filter(
        (loc) => !washroomMap.has(loc.id.toString()),
      );

      // Fetch latest historical cleaning activity for inactive washrooms
      const lastHistoricalActivityMap = new Map();
      if (inactiveLocations.length > 0) {
        const inactiveIds = inactiveLocations.map((l) => l.id);
        const historicalTasks = await prisma.cleaner_review.findMany({
          where: {
            company_id: BigInt(company_id),
            location_id: { in: inactiveIds },
          },
          select: {
            location_id: true,
            created_at: true,
          },
          orderBy: { created_at: "desc" },
        });
        historicalTasks.forEach((ht) => {
          const idStr = ht.location_id?.toString();
          if (idStr && !lastHistoricalActivityMap.has(idStr)) {
            lastHistoricalActivityMap.set(idStr, ht.created_at);
          }
        });
      }

      // Transform active washrooms (with tasks in period)
      const activeWashrooms = Array.from(washroomMap.entries()).map(
        ([locId, data]) => {
          const { location, cleanings } = data;
          const latestCleaning = cleanings[0];
          const completedCleanings = cleanings.filter(
            (c) => c.status === "completed",
          );
          const avgRating = averageScoresMap.get(locId) || 0;

          const totalImages = cleanings.reduce(
            (sum, c) =>
              sum +
              (c.before_photo?.length || 0) +
              (c.after_photo?.length || 0),
            0,
          );

          const avgDuration =
            completedCleanings.length > 0
              ? Math.round(
                  completedCleanings.reduce((sum, c) => {
                    const start = new Date(c.created_at);
                    const end = new Date(c.updated_at);
                    return sum + Math.round((end - start) / 60000);
                  }, 0) / completedCleanings.length,
                )
              : 0;

          return {
            id: locId,
            name: location?.name || "Unknown",
            address: location?.address || "N/A",
            city: location?.city || "N/A",
            state: location?.state || "N/A",
            type: location?.location_types?.name || "N/A",
            cleaner_name: latestCleaning?.cleaner_user?.name || "N/A",
            start_time: latestCleaning?.created_at,
            end_time:
              latestCleaning?.status === "completed"
                ? latestCleaning?.updated_at
                : null,
            status: latestCleaning?.status || "pending",
            avg_rating: parseFloat(avgRating.toFixed(2)),
            final_rating: parseFloat(avgRating.toFixed(2)),
            image_count: totalImages,
            last_cleaned_on: latestCleaning?.created_at || null,
            total_cleanings: cleanings.length,
            completed_cleanings: completedCleanings.length,
            avg_duration: avgDuration,
          };
        },
      );

      // Transform inactive washrooms (0 tasks in period)
      const inactiveWashrooms = inactiveLocations.map((loc) => {
        const locId = loc.id.toString();
        const avgRating = averageScoresMap.get(locId) || 0;
        const lastCleanedOn = lastHistoricalActivityMap.get(locId) || null;

        return {
          id: locId,
          name: loc.name || "Unknown",
          address: loc.address || "N/A",
          city: loc.city || "N/A",
          state: loc.state || "N/A",
          type: loc.location_types?.name || "N/A",
          cleaner_name: "No Activity",
          start_time: null,
          end_time: null,
          status: "no_activity",
          avg_rating: parseFloat(avgRating.toFixed(2)),
          final_rating: parseFloat(avgRating.toFixed(2)),
          image_count: 0,
          last_cleaned_on: lastCleanedOn,
          total_cleanings: 0,
          completed_cleanings: 0,
          avg_duration: 0,
        };
      });

      // Active washrooms first (by latest activity), then inactive alphabetically
      activeWashrooms.sort(
        (a, b) =>
          new Date(b.last_cleaned_on || 0) - new Date(a.last_cleaned_on || 0),
      );
      inactiveWashrooms.sort((a, b) => a.name.localeCompare(b.name));

      const washrooms = [...activeWashrooms, ...inactiveWashrooms];

      // Calculate overall metrics
      const totalCompleted = tasks.filter(
        (t) => t.status === "completed",
      ).length;
      const totalOngoing = tasks.length - totalCompleted;

      // ✅ Average of location averages (over rated washrooms)
      const ratedWashrooms = washrooms.filter((w) => w.avg_rating > 0);
      const overallAvgRating =
        ratedWashrooms.length > 0
          ? ratedWashrooms.reduce((sum, w) => sum + w.avg_rating, 0) /
            ratedWashrooms.length
          : 0;

      const activeWithDuration = activeWashrooms.filter(
        (w) => w.avg_duration > 0,
      );
      const overallAvgDuration =
        activeWithDuration.length > 0
          ? Math.round(
              activeWithDuration.reduce((sum, w) => sum + w.avg_duration, 0) /
                activeWithDuration.length,
            )
          : 0;

      console.log(
        `📊 All Washrooms: ${washrooms.length} total (${activeWashrooms.length} active, ${inactiveWashrooms.length} no activity), Avg Rating: ${overallAvgRating.toFixed(2)}`,
      );

      // All Washrooms Response
      return res.status(200).json({
        status: "success",
        message: "All Washrooms report generated successfully",
        metadata: {
          report_type: "All Washrooms Report",
          dynamic_report_name: "All_Washrooms_Report",
          is_single_washroom: false,
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
          // Overall metrics
          total_washrooms: washrooms.length,
          avg_rating: parseFloat(overallAvgRating.toFixed(2)),
          completed: totalCompleted,
          ongoing: totalOngoing,
          avg_cleaning_duration: overallAvgDuration,
          total_cleanings: tasks.length,
        },
        data: washrooms,
        count: washrooms.length,
      });
    }
  } catch (error) {
    console.error("❌ Error generating washroom report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate washroom report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getCleanerReport = async (req, res) => {
  console.log("🔍 Generating Cleaner Report (Single or All)");
  try {
    let { company_id, start_date, end_date, cleaner_id, location_id, status_filter } =
      req.query;

    const user = req.user; // ✅ From verifyToken middleware

    console.log("Cleaner Report params:", {
      company_id,
      cleaner_id,
      location_id,
      start_date,
      end_date,
      user_role_id: user?.role_id,
    });

    // Validation
    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    // Fetch company details
    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // ✅ STEP 1: Get RBAC-filtered locations for this user
    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "cleaner_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: { id: true, name: true, sla_config: true },
    });

    const allowedLocationIds = allowedLocations.map((loc) => loc.id);

    console.log(`✅ User has access to ${allowedLocationIds.length} locations`);

    const isSingleCleaner = !!cleaner_id;
    const reportType = isSingleCleaner
      ? "Single Cleaner Report"
      : "All Cleaners Report";

    if (allowedLocationIds.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations assigned to your role",
        data: [],
        metadata: {
          report_type: reportType,
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          generated_on: new Date().toISOString(),
        },
      });
    }

    // ✅ Filter by specific location if provided
    const hasLocationFilter =
      location_id &&
      location_id !== "all" &&
      location_id !== "undefined" &&
      location_id !== "null";

    const targetLocationId = hasLocationFilter ? BigInt(location_id) : null;

    if (
      targetLocationId &&
      !allowedLocationIds.some(
        (id) => id.toString() === targetLocationId.toString(),
      )
    ) {
      return res.status(403).json({
        status: "error",
        message: "You do not have access to this location",
      });
    }

    const relevantLocations = targetLocationId
      ? allowedLocations.filter(
          (loc) => loc.id.toString() === targetLocationId.toString(),
        )
      : allowedLocations;

    const targetLocationRecord = targetLocationId
      ? allowedLocations.find(
          (loc) => loc.id.toString() === targetLocationId.toString(),
        )
      : null;

    // ✅ Evaluate SLA-aware filter for cleaner reviews
    const { slaWhereCondition } = await buildSlaAwareReviewFilter(
      company_id,
      relevantLocations,
    );

    // ✅ STEP 2: Build WHERE clause for cleaner_review (with RBAC location filter)
    const whereClause = {
      company_id: BigInt(company_id),
      ...slaWhereCondition,
      ...(cleaner_id && { cleaner_user_id: BigInt(cleaner_id) }),
      ...(status_filter &&
        status_filter !== "all" && { status: status_filter }),
    };

    if (targetLocationId) {
      whereClause.location_id = targetLocationId;
    } else if (!slaWhereCondition.OR) {
      whereClause.location_id = { in: allowedLocationIds }; // ✅ Only RBAC-filtered locations
    }

    // Date range filtering
    if (start_date || end_date) {
      whereClause.created_at = {};
      if (start_date && end_date) {
        let startDateTime = new Date(start_date);
        let endDateTime = new Date(end_date);
        if (startDateTime > endDateTime) {
          [startDateTime, endDateTime] = [endDateTime, startDateTime];
        }
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.gte = startDateTime;
        whereClause.created_at.lte = endDateTime;
      } else if (start_date) {
        whereClause.created_at.gte = new Date(start_date);
      } else if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.lte = endDateTime;
      }
    }

    // Fetch cleaning tasks (already filtered by RBAC locations)
    const tasks = await prisma.cleaner_review.findMany({
      where: whereClause,
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            phone: true,
            role_id: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            location_types: { select: { name: true } },
          },
        },
      },
      orderBy: { created_at: "desc" },
    });

    console.log(`✅ Found ${tasks.length} tasks for RBAC-filtered locations`);

    // ✅ STEP 3: Get unique cleaner user IDs from filtered tasks
    const taskCleanerUserIds = [
      ...new Set(tasks.map((task) => task?.cleaner_user?.id).filter(Boolean)),
    ];

    // Fetch active cleaners assigned to the relevant RBAC-filtered locations
    // (used for All Cleaners Report so cleaners with 0 cleanings in the date range still appear)
    const relevantLocationIds = relevantLocations.map((loc) => loc.id);
    const includeInactiveCleaners =
      !isSingleCleaner && (!status_filter || status_filter === "all");

    let locationAssignedCleaners = [];
    if (relevantLocationIds.length > 0 && (targetLocationId || includeInactiveCleaners)) {
      locationAssignedCleaners = await prisma.cleaner_assignments.findMany({
        where: {
          location_id: targetLocationId ? targetLocationId : { in: relevantLocationIds },
          status: "assigned",
          deleted_at: null,
          role_id: 5,
          locations: {
            status: true,
            deleted_at: null,
          },
          cleaner_user: {
            role_id: 5,
            deleted_at: null,
          },
        },
        include: {
          cleaner_user: {
            select: {
              id: true,
              name: true,
              phone: true,
              role_id: true,
            },
          },
        },
      });
    }

    // For Admin/SuperAdmin on company-wide All Cleaners report, also include unassigned role_id=5 cleaners
    let companyCleaners = [];
    if (
      includeInactiveCleaners &&
      !targetLocationId &&
      [1, 2, 8].includes(Number(user?.role_id))
    ) {
      companyCleaners = await prisma.users.findMany({
        where: {
          company_id: BigInt(company_id),
          role_id: 5,
          deleted_at: null,
        },
        select: {
          id: true,
          name: true,
          phone: true,
          role_id: true,
        },
      });
    }

    const assignedCleanerUserIds = [
      ...locationAssignedCleaners.map((a) => a.cleaner_user?.id).filter(Boolean),
      ...companyCleaners.map((u) => u.id).filter(Boolean),
    ];

    const allRelevantUserIds = [
      ...new Set([...taskCleanerUserIds, ...assignedCleanerUserIds]),
    ];

    // ✅ STEP 4: Get assigned washrooms (only common locations between supervisor and cleaner)
    const getUserLocAssignments = async (userIds) => {
      if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
        return new Map();
      }

      try {
        const assignments = await prisma.cleaner_assignments.findMany({
          where: {
            cleaner_user_id: { in: userIds },
            location_id: { in: allowedLocationIds }, // ✅ Only show common locations
            status: "assigned",
            deleted_at: null,
            locations: {
              status: true,
              deleted_at: null,
            },
          },
          select: {
            id: true,
            cleaner_user_id: true,
            location_id: true,
            locations: {
              select: {
                id: true,
                name: true,
                address: true,
              },
            },
          },
        });

        console.log(
          `✅ Found ${assignments.length} assignments (common locations only)`,
        );

        const assignmentMap = new Map();
        assignments.forEach((assignment) => {
          const userId = assignment.cleaner_user_id?.toString();
          if (!assignmentMap.has(userId)) {
            assignmentMap.set(userId, []);
          }
          if (assignment.locations) {
            assignmentMap.get(userId).push({
              id: assignment.locations.id.toString(),
              name: assignment.locations.name,
              address: assignment.locations.address || "N/A",
            });
          }
        });

        return assignmentMap;
      } catch (err) {
        console.error("❌ Error fetching assignments:", err);
        return new Map();
      }
    };

    const assignmentsMap = await getUserLocAssignments(allRelevantUserIds);

    console.log(
      `📍 Found assignments for ${assignmentsMap.size} cleaners (in common locations)`,
    );

    // Handle empty
    if (
      tasks.length === 0 &&
      locationAssignedCleaners.length === 0 &&
      companyCleaners.length === 0
    ) {
      return res.status(200).json({
        status: "success",
        message: "No cleaner records found",
        data: [],
        metadata: {
          report_type: reportType,
          dynamic_report_name: reportType.replace(/\s+/g, "_"),
          is_single_cleaner: isSingleCleaner,
          location_name: targetLocationRecord?.name || null,
          selected_location_id: targetLocationId
            ? targetLocationId.toString()
            : null,
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
        },
      });
    }

    // ============== SINGLE CLEANER REPORT ==============
    if (isSingleCleaner) {
      const cleanerInfo = tasks[0]?.cleaner_user;
      const cleanerUserId = cleanerInfo?.id?.toString() || cleaner_id.toString();

      // ✅ Get assigned washrooms (only common locations)
      const assignedWashrooms = assignmentsMap.get(cleanerUserId) || [];

      // Cleaning records
      const records = tasks.map((task) => {
        const startTime = new Date(task.created_at);
        const isCompleted = task.status === "completed";
        const endTime = isCompleted ? new Date(task.updated_at) : null;
        const now = new Date();
        const durationMinutes =
          isCompleted && endTime
            ? Math.round((endTime - startTime) / 60000)
            : null; // ✅ Exclude ongoing tasks from duration calculation

        const timeDisplay = endTime
          ? `${startTime.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })} - ${endTime.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}`
          : `${startTime.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })} - In Progress`;

        // ✅ Status logic: completed, ongoing (<24h), incomplete (>=24h)
        let status;
        if (isCompleted) {
          status = "Completed";
        } else {
          const ongoingMins = Math.round((now - startTime) / 60000);
          status = ongoingMins >= 1440 ? "Incomplete" : "Ongoing";
        }

        return {
          id: task.id.toString(),
          washroom_name: task.location?.name || "N/A",
          zone_type: task.location?.location_types?.name || "N/A",
          date: startTime.toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          }),
          time: timeDisplay,
          duration: durationMinutes,
          status: status,
          rating: task.score ? parseFloat(task.score.toFixed(1)) : "N/A",
        };
      });

      // Metrics
      const completed = records.filter((r) => r.status === "Completed").length;
      const ongoing = records.filter((r) => r.status === "Ongoing").length;
      const incomplete = records.filter(
        (r) => r.status === "Incomplete",
      ).length;
      const completedRecords = records.filter((r) => r.status === "Completed");

      // ✅ ANOMALY FILTER: Only count completed tasks with valid duration (1 - 180 mins)
      // Excludes ongoing tasks and tasks left open overnight
      const validDurationRecords = completedRecords.filter(
        (r) => typeof r.duration === "number" && r.duration > 0 && r.duration <= 180,
      );

      const avgAiScore =
        completedRecords.length > 0
          ? (
              completedRecords.reduce(
                (sum, r) => sum + (typeof r.rating === "number" ? r.rating : 0),
                0,
              ) / completedRecords.length
            ).toFixed(2)
          : "N/A";

      // ✅ Calculate average duration using ONLY valid completed records (<= 180 mins)
      const avgDuration =
        validDurationRecords.length > 0
          ? Math.round(
              validDurationRecords.reduce(
                (sum, r) => sum + (r.duration || 0),
                0,
              ) / validDurationRecords.length,
            )
          : 0;

      // Top washrooms and improvement areas
      const washroomStats = {};
      // ✅ Use validDurationRecords here so washroom averages aren't skewed either
      validDurationRecords.forEach((rec) => {
        if (!washroomStats[rec.washroom_name]) {
          washroomStats[rec.washroom_name] = { scores: [], durations: [] };
        }
        if (typeof rec.rating === "number")
          washroomStats[rec.washroom_name].scores.push(rec.rating);
        if (rec.duration)
          washroomStats[rec.washroom_name].durations.push(rec.duration);
      });
      const washroomList = Object.entries(washroomStats)
        .map(([name, s]) => ({
          name,
          avg_score: s.scores.length
            ? (s.scores.reduce((a, b) => a + b, 0) / s.scores.length).toFixed(2)
            : "N/A",
          avg_duration: s.durations.length
            ? Math.round(
                s.durations.reduce((a, b) => a + b, 0) / s.durations.length,
              )
            : 0,
        }))
        .sort((a, b) => parseFloat(b.avg_score) - parseFloat(a.avg_score));

      // ✅ Improvement areas: only ratings below 7.5
      const improvementAreas = washroomList
        .filter((w) => w.avg_score !== "N/A" && parseFloat(w.avg_score) < 7.5)
        .sort((a, b) => parseFloat(a.avg_score) - parseFloat(b.avg_score))
        .slice(0, 3);

      return res.status(200).json({
        status: "success",
        message: "Single Cleaner report generated successfully",
        metadata: {
          is_single_cleaner: true,
          cleaner_name: cleanerInfo?.name || "Unknown",
          cleaner_phone: cleanerInfo?.phone || "N/A",
          location_name:
            targetLocationRecord?.name ||
            (assignedWashrooms.length > 0
              ? assignedWashrooms.map((w) => w.name).join(", ")
              : tasks[0]?.location?.name || "N/A"),
          assigned_washrooms: assignedWashrooms, // ✅ Only common locations
          total_assigned_washrooms: assignedWashrooms.length,
          report_type: "Single Cleaner Report",
          dynamic_report_name: `Cleaner_${cleanerInfo?.name || "Unknown"}_Report`,
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          generated_on: new Date().toISOString(),
          user_role_id: user?.role_id,
          date_range: {
            start: start_date || new Date().toISOString().split("T")[0],
            end: end_date || new Date().toISOString().split("T")[0],
          },
          total_cleanings: records.length,
          completed,
          ongoing,
          incomplete,
          avg_ai_score: avgAiScore,
          avg_duration: avgDuration,
          top_washrooms: washroomList.slice(0, 3),
          improvement_areas: improvementAreas,
        },
        data: records,
        count: records.length,
      });
    }

    // ============== ALL CLEANERS REPORT ==============
    const cleanerMap = new Map();

    // Pre-populate assigned cleaners (and company cleaners for Admin/SuperAdmin) so cleaners with 0 cleanings appear
    locationAssignedCleaners.forEach((asgn) => {
      if (asgn.cleaner_user) {
        const cleanerId = asgn.cleaner_user.id.toString();
        if (!cleanerMap.has(cleanerId)) {
          cleanerMap.set(cleanerId, {
            cleaner_name: asgn.cleaner_user.name || "Unknown",
            cleaner_phone: asgn.cleaner_user.phone || "N/A",
            role_id: asgn.cleaner_user.role_id ?? 5,
            records: [],
          });
        }
      }
    });

    companyCleaners.forEach((u) => {
      const cleanerId = u.id.toString();
      if (!cleanerMap.has(cleanerId)) {
        cleanerMap.set(cleanerId, {
          cleaner_name: u.name || "Unknown",
          cleaner_phone: u.phone || "N/A",
          role_id: u.role_id ?? 5,
          records: [],
        });
      }
    });

    tasks.forEach((task) => {
      if (
        task.cleaner_user?.role_id != null &&
        Number(task.cleaner_user.role_id) !== 5
      ) {
        return;
      }
      const cleanerId = (task.cleaner_user?.id || "unknown").toString();
      if (!cleanerMap.has(cleanerId)) {
        cleanerMap.set(cleanerId, {
          cleaner_name: task.cleaner_user?.name || "Unknown",
          cleaner_phone: task.cleaner_user?.phone || "N/A",
          role_id: task.cleaner_user?.role_id ?? null,
          records: [],
        });
      }
      cleanerMap.get(cleanerId).records.push(task);
    });

    // ✅ Build leaderboard with correct ongoing/incomplete logic
    const cleaners = Array.from(cleanerMap.entries()).map(([id, c]) => {
      const now = new Date();

      let completed = 0;
      let ongoing = 0;
      let incomplete = 0;

      c.records.forEach((r) => {
        if (r.status === "completed") {
          completed++;
        } else {
          const start = new Date(r.created_at);
          const durationMinutes = Math.round((now - start) / 60000);

          if (durationMinutes >= 1440) {
            // >= 24 hours
            incomplete++;
          } else {
            // < 24 hours
            ongoing++;
          }
        }
      });

      const completedRecords = c.records.filter(
        (r) => r.status === "completed",
      );

      const latestScoredRecord = completedRecords.find(
        (r) => typeof r.score === "number",
      );
      const currentScore = latestScoredRecord
        ? parseFloat(latestScoredRecord.score.toFixed(2))
        : "N/A";

      const avgAiScore =
        completedRecords.length > 0
          ? (
              completedRecords.reduce(
                (sum, r) => sum + (typeof r.score === "number" ? r.score : 0),
                0,
              ) / completedRecords.length
            ).toFixed(2)
          : "N/A";

      // ✅ ANOMALY FILTER: Calculate valid durations only
      // Do NOT consider ongoing tasks. Only consider completed tasks with 0 < duration <= 180 mins
      let totalValidDuration = 0;
      let validDurationCount = 0;

      completedRecords.forEach((r) => {
        const start = new Date(r.created_at);
        const end = new Date(r.updated_at);
        const durationMins = Math.round((end - start) / 60000);

        // Only include completed tasks with realistic duration (1 to 180 mins)
        if (durationMins > 0 && durationMins <= 180) {
          totalValidDuration += durationMins;
          validDurationCount++;
        }
      });

      const avgDuration =
        validDurationCount > 0
          ? Math.round(totalValidDuration / validDurationCount)
          : 0;

      // ✅ Get assigned washrooms (only common locations)
      const assignedWashrooms = assignmentsMap.get(id) || [];
      const assignedNames = assignedWashrooms
        .map((w) => w.name)
        .filter(Boolean);
      const taskLocationNames = c.records
        .map((r) => r.location?.name)
        .filter(Boolean);
      const combinedLocationNames = [
        ...new Set([...assignedNames, ...taskLocationNames]),
      ];
      const locationName =
        combinedLocationNames.length > 0
          ? combinedLocationNames.join(", ")
          : targetLocationRecord?.name || "N/A";

      return {
        id,
        cleaner_name: c.cleaner_name,
        cleaner_phone: c.cleaner_phone,
        role_id: c.role_id ?? null,
        location_name: locationName,
        assigned_locations: combinedLocationNames,
        assigned_washrooms: assignedWashrooms, // ✅ Only common locations
        total_assigned_washrooms: assignedWashrooms.length,
        total_cleanings: c.records.length,
        completed,
        ongoing,
        incomplete,
        avg_ai_score: avgAiScore,
        current_score: currentScore,
        avg_duration: avgDuration,
        last_activity: c.records.length > 0 ? c.records[0].created_at : null,
      };
    });

    // Leaderboards
    const topAvgScore = [...cleaners]
      .filter((c) => c.avg_ai_score !== "N/A")
      .sort((a, b) => parseFloat(b.avg_ai_score) - parseFloat(a.avg_ai_score))
      .slice(0, 5);

    const topCompleted = [...cleaners]
      .sort((a, b) => b.completed - a.completed)
      .slice(0, 5);

    const topConsistent = [...cleaners]
      .filter((c) => c.completed > 0 && c.avg_ai_score !== "N/A")
      .sort((a, b) => b.completed - a.completed)
      .slice(0, 5);

    return res.status(200).json({
      status: "success",
      message: "All Cleaners report generated successfully",
      metadata: {
        is_single_cleaner: false,
        report_type: "All Cleaners Report",
        dynamic_report_name: targetLocationRecord
          ? `All_Cleaners_${targetLocationRecord.name.replace(/\s+/g, "_")}_Report`
          : "All_Cleaners_Report",
        location_name: targetLocationRecord?.name || null,
        selected_location_id: targetLocationId
          ? targetLocationId.toString()
          : null,
        organization: company.name,
      organization_logo: company.logo_url || null,
        generated_on: new Date().toISOString(),
        user_role_id: user?.role_id,
        date_range: {
          start: start_date || "Beginning",
          end: end_date || "Now",
        },
        total_cleaners: cleaners.length,
        total_cleanings_completed: cleaners.reduce(
          (sum, c) => sum + c.completed,
          0,
        ),
        top_avg_score: topAvgScore,
        top_completed: topCompleted,
        top_consistent: topConsistent,
      },
      data: cleaners,
      count: cleaners.length,
    });
  } catch (error) {
    console.error("❌ Error generating cleaner report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate cleaner report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getDetailedCleaningReport = async (req, res) => {
  console.log("🔍 Generating Detailed Cleaning Report");
  try {
    const {
      company_id,
      start_date,
      end_date,
      detailed_report_date,
      location_id,
      cleaner_id,
      status_filter,
      type_id,
    } = req.query;
    const user = req.user; // ✅ From verifyToken middleware

    console.log("📥 Request Params:", {
      company_id,
      location_id,
      cleaner_id,
      user_role_id: user?.role_id,
    });

    if (!company_id) {
      return res
        .status(400)
        .json({ status: "error", message: "company_id is required" });
    }

    // ✅ Fetch company details
    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // ✅ STEP 1: Get RBAC-filtered locations for this user
    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "detailed_cleaning_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    // If specific location_id is provided, add it to filter
    if (location_id && location_id !== "undefined") {
      locationWhereClause.id = BigInt(location_id);
    }

    // Add type_id filter if provided
    if (type_id && type_id !== "undefined") {
      locationWhereClause.type_id = BigInt(type_id);
    }

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        state: true,
        sla_config: true,
        location_types: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const allowedLocationIds = allowedLocations.map((loc) => loc.id);

    console.log(`✅ User has access to ${allowedLocationIds.length} locations`);

    if (allowedLocationIds.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations accessible to your role",
        data: [],
        count: 0,
        metadata: {
          report_type: "Detailed Cleaning Report",
          report_name: "Detailed_Cleaning_Report",
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: detailed_report_date || start_date || new Date().toISOString().split("T")[0],
            end: detailed_report_date || end_date || new Date().toISOString().split("T")[0],
          },
          total_tasks: 0,
          completed_tasks: 0,
          ongoing_tasks: 0,
          compliance_rate: 0,
          compliant_tasks: 0,
          average_duration_minutes: 0,
          image_capture_rate: 0,
          tasks_with_images: 0,
        },
      });
    }

    // ✅ Evaluate SLA-aware filter for cleaner reviews
    const { slaWhereCondition } = await buildSlaAwareReviewFilter(
      company_id,
      allowedLocations,
    );

    // ✅ STEP 2: Build WHERE clause with RBAC location filter
    const whereClause = {
      company_id: BigInt(company_id),
      ...slaWhereCondition,
    };

    if (!slaWhereCondition.OR) {
      whereClause.location_id = { in: allowedLocationIds }; // ✅ Only RBAC-filtered locations
    }

    if (cleaner_id) whereClause.cleaner_user_id = BigInt(cleaner_id);
    if (status_filter && status_filter !== "all")
      whereClause.status = status_filter;

    // ✅ Date range filtering
    if (start_date || end_date || detailed_report_date) {
      whereClause.created_at = {};
      if (detailed_report_date) {
        whereClause.created_at.gte = new Date(detailed_report_date);
        const endDateTime = new Date(detailed_report_date);
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.lte = endDateTime;
      } else {
        if (start_date) whereClause.created_at.gte = new Date(start_date);
        if (end_date) {
          const endDateTime = new Date(end_date);
          endDateTime.setHours(23, 59, 59, 999);
          whereClause.created_at.lte = endDateTime;
        }
      }
    }

    console.log("whereClause", whereClause);

    // ✅ Fetch tasks with zone/hierarchy info (already RBAC-filtered)
    const tasks = await prisma.cleaner_review.findMany({
      where: whereClause,
      include: {
        cleaner_user: {
          select: { name: true, phone: true },
        },
        location: {
          select: {
            name: true,
            address: true,
            location_types: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { created_at: "desc" },
    });

    console.log(`✅ Fetched ${tasks.length} tasks for RBAC-filtered locations`);

    // ✅ Handle empty results
    if (tasks.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No tasks found",
        data: [],
        count: 0,
        metadata: {
          report_type: "Detailed Cleaning Report",
          report_name: "Detailed_Cleaning_Report",
          generated_on: new Date().toISOString(),
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          user_role_id: user?.role_id,
          date_range: {
            start: detailed_report_date || start_date || new Date().toISOString().split("T")[0],
            end: detailed_report_date || end_date || new Date().toISOString().split("T")[0],
          },
          total_tasks: 0,
          completed_tasks: 0,
          ongoing_tasks: 0,
          compliance_rate: 0,
          compliant_tasks: 0,
          average_duration_minutes: 0,
          image_capture_rate: 0,
          tasks_with_images: 0,
        },
      });
    }

    // ✅ Get unique location IDs (already RBAC-filtered)
    const locationIds = [
      ...new Set(tasks.map((task) => task.location_id).filter(Boolean)),
    ];

    // ✅ Fetch hygiene scores (for final_rating) for RBAC-filtered locations
    const hygieneScores = await prisma.hygiene_scores.groupBy({
      by: ["location_id"],
      where: { location_id: { in: locationIds } },
      _avg: { score: true },
    });

    console.log(
      `📊 Found hygiene scores for ${hygieneScores.length} locations`,
    );

    // ✅ Create score lookup map
    const averageScoresMap = new Map();
    hygieneScores.forEach((group) => {
      if (group.location_id) {
        const avgScore = group._avg.score ? Number(group._avg.score) : 0;
        averageScoresMap.set(group.location_id.toString(), avgScore);
      }
    });

    // Fetch zone/type info for filtering
    const zoneInfo = type_id
      ? await prisma.location_types.findUnique({
          where: { id: BigInt(type_id) },
          select: { name: true, logo_url: true },
        })
      : null;

    // Transform data with smart time logic
    const reportData = tasks.map((task) => {
      const startTime = new Date(task.created_at);
      const endTime =
        task.status === "completed" ? new Date(task.updated_at) : null;
      const now = new Date();

      // Calculate duration
      const durationMinutes = endTime
        ? Math.round((endTime - startTime) / 60000)
        : Math.round((now - startTime) / 60000);

      // Calculate task age in days
      const taskAgeDays = (now - startTime) / (1000 * 60 * 60 * 24);

      // Smart time status
      let timeStatus = "";
      let isOverdue = false;

      if (task.status === "completed") {
        const sameDay = startTime.toDateString() === endTime.toDateString();
        timeStatus = sameDay ? "completed_same_day" : "completed_different_day";
      } else {
        if (taskAgeDays > 2) {
          timeStatus = "incomplete_overdue";
          isOverdue = true;
        } else {
          timeStatus =
            startTime.toDateString() === now.toDateString()
              ? "ongoing_same_day"
              : "ongoing_different_day";
        }
      }

      const aiScore = task.score || 0;
      const finalRating =
        averageScoresMap.get(task.location_id?.toString()) || 0;

      return {
        task_id: task.id.toString(),
        cleaner_name: task.cleaner_user?.name || "Unknown",
        cleaner_phone: task.cleaner_user?.phone || "N/A",

        // ✅ Zone/Hierarchy info
        zone_name: task.location?.location_types?.name || "N/A",
        zone_id: task.location?.location_types?.id?.toString() || null,
        washroom_name: task.location?.name || "Unknown",
        washroom_address: task.location?.address || "N/A",
        washroom_full_name: `${task.location?.name || "Unknown"}${task.location?.location_types?.name ? ` (${task.location.location_types.name})` : ""}`,

        // ✅ Time info
        task_start_time: task.created_at,
        task_end_time: endTime,
        duration_minutes: durationMinutes,
        task_age_days: Math.floor(taskAgeDays),
        time_status: timeStatus,
        is_overdue: isOverdue,

        // ✅ Images
        before_photo: task.before_photo || [],
        after_photo: task.after_photo || [],
        has_images:
          task.before_photo?.length > 0 || task.after_photo?.length > 0,

        // ✅ Scores (0-10 scale)
        ai_score: parseFloat(aiScore.toFixed(2)),
        final_rating: parseFloat(finalRating.toFixed(2)),
        is_compliant: aiScore >= 7,

        status: task.status,
      };
    });

    // ✅ Calculate metadata metrics
    const total_tasks = reportData.length;
    const completed_tasks = reportData.filter(
      (t) => t.status === "completed",
    ).length;
    const ongoing_tasks = total_tasks - completed_tasks;
    const compliant_tasks = reportData.filter((t) => t.is_compliant).length;
    const compliance_rate =
      total_tasks > 0 ? ((compliant_tasks / total_tasks) * 100).toFixed(1) : 0;

    const tasks_with_images = reportData.filter((t) => t.has_images).length;
    const image_capture_rate =
      total_tasks > 0
        ? ((tasks_with_images / total_tasks) * 100).toFixed(1)
        : 0;

    const average_duration_minutes =
      completed_tasks > 0
        ? Math.round(
            reportData
              .filter((t) => t.status === "completed")
              .reduce((sum, t) => sum + t.duration_minutes, 0) /
              completed_tasks,
          )
        : 0;

    const average_ai_score =
      total_tasks > 0
        ? (
            reportData.reduce((sum, t) => sum + t.ai_score, 0) / total_tasks
          ).toFixed(2)
        : 0;

    const average_final_rating =
      total_tasks > 0
        ? (
            reportData.reduce((sum, t) => sum + t.final_rating, 0) / total_tasks
          ).toFixed(2)
        : 0;

    // ✅ Generate dynamic report name
    let reportName = "Detailed_Cleaning_Report";
    if (location_id && tasks.length > 0) {
      const washroomName = reportData[0].washroom_name.replace(/\s+/g, "_");
      reportName = `${washroomName}_Detailed_Report`;
    } else if (cleaner_id && tasks.length > 0) {
      const cleanerName = reportData[0].cleaner_name.replace(/\s+/g, "_");
      reportName = `${cleanerName}_Detailed_Report`;
    } else if (zoneInfo) {
      const zoneName = zoneInfo.name.replace(/\s+/g, "_");
      reportName = `${zoneName}_Detailed_Report`;
    }

    // ✅ Proper date range calculation
    const taskDates = tasks
      .map((t) => new Date(t.created_at).getTime())
      .filter((t) => !isNaN(t));
    const computedStart =
      taskDates.length > 0
        ? new Date(Math.min(...taskDates)).toISOString().split("T")[0]
        : null;
    const computedEnd =
      taskDates.length > 0
        ? new Date(Math.max(...taskDates)).toISOString().split("T")[0]
        : null;

    const reportStartDate =
      detailed_report_date || start_date || computedStart || new Date().toISOString().split("T")[0];
    const reportEndDate =
      detailed_report_date || end_date || computedEnd || new Date().toISOString().split("T")[0];

    const reportMetadata = {
      report_type: "Detailed Cleaning Report",
      report_name: reportName,
      generated_on: new Date().toISOString(),
      organization: company.name,
      organization_logo: company.logo_url || null,
      user_role_id: user?.role_id,
      date_range: {
        start: reportStartDate,
        end: reportEndDate,
      },

      // ✅ Summary metrics
      total_tasks,
      completed_tasks,
      ongoing_tasks,

      // ✅ New metrics
      compliance_rate: parseFloat(compliance_rate),
      compliant_tasks,
      average_duration_minutes,
      average_ai_score: parseFloat(average_ai_score),
      average_final_rating: parseFloat(average_final_rating),
      image_capture_rate: parseFloat(image_capture_rate),
      tasks_with_images,
    };

    console.log("✅ Report generated successfully", {
      total_tasks,
      compliance_rate,
      user_role_id: user?.role_id,
      allowed_locations: allowedLocationIds.length,
    });

    res.status(200).json({
      status: "success",
      message: "Detailed Cleaning report generated successfully",
      metadata: reportMetadata,
      data: reportData,
      count: total_tasks,
    });
  } catch (error) {
    console.error("❌ Error generating detailed cleaning report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate detailed cleaning report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getWashroomDailyScoresReport = async (req, res) => {
  console.log("🔍 Generating Washroom Daily Scores Report");
  try {
    const { company_id, start_date, end_date, type_id, location_id } = req.query;
    const user = req.user;

    console.log("📥 Request Params:", {
      company_id,
      start_date,
      end_date,
      type_id,
      location_id,
      user_id: user?.id,
      user_role_id: user?.role_id,
    });

    // ✅ VALIDATION
    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    if (!start_date || !end_date) {
      return res.status(400).json({
        status: "error",
        message: "start_date and end_date are required",
      });
    }

    // Parse dates
    const startDateTime = new Date(start_date);
    const endDateTime = new Date(end_date);
    endDateTime.setHours(23, 59, 59, 999);

    if (startDateTime > endDateTime) {
      return res.status(400).json({
        status: "error",
        message: "start_date must be before or equal to end_date",
      });
    }

    // ✅ Fetch company details
    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    console.log(company, "company data");
    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // ✅ STEP 1: Get RBAC-filtered locations
    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const isAdmin = user?.role_id === 1 || user?.role_id === 2;
    if (!isAdmin && user?.id) {
      const authorizedLocationIds = await RBACFilterService.getAuthorizedLocationIds(
        user.id,
        company_id
      );

      if (location_id && location_id !== "undefined" && location_id !== "all") {
        const isAuthorized = authorizedLocationIds.some(
          (locId) => locId.toString() === location_id.toString()
        );
        locationWhereClause.id = isAuthorized ? BigInt(location_id) : { in: [] };
      } else {
        locationWhereClause.id = { in: authorizedLocationIds };
      }
    } else if (location_id && location_id !== "undefined" && location_id !== "all") {
      locationWhereClause.id = BigInt(location_id);
    }

    if (type_id && type_id !== "undefined" && type_id !== "all") {
      locationWhereClause.type_id = BigInt(type_id);
    }

    // ✅ STEP 2: Fetch all washrooms with location types
    const washrooms = await prisma.locations.findMany({
      where: locationWhereClause,
      include: {
        location_types: {
          select: {
            name: true,
          },
        },
      },
      orderBy: { name: "asc" },
    });

    console.log(`✅ Found ${washrooms.length} washrooms`);

    if (washrooms.length === 0) {
      return res.status(204).json({
        status: "success",
        message: "No washrooms found",
        metadata: {
          report_type: "Washroom Daily Scores Report",
          organization: company.name,
      organization_logo: company.logo_url || null,
          organization_logo: company.logo_url || null,
          generated_on: new Date().toISOString(),
          date_range: { start: start_date, end: end_date },
          total_days: 0,
          total_washrooms: 0,
          overall_avg_score: 0,
          date_columns: [],
        },
        data: [],
        count: 0,
      });
    }

    const washroomIds = washrooms.map((w) => w.id);

    // ✅ STEP 3: Get assigned cleaners (role_id = 5)
    const assignments = await prisma.cleaner_assignments.findMany({
      where: {
        location_id: { in: washroomIds },
        status: "assigned",
        deleted_at: null,
        role_id: 5,
        cleaner_user: {
          deleted_at: null,
        },
      },
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            phone: true,
            role_id: true,
          },
        },
      },
    });

    // console.log(assignments, "assignments")

    // console.log(`✅ Found ${assignments.length} cleaner assignments`);

    // Group assignments by location
    const assignmentsByLocation = new Map();
    assignments.forEach((assignment) => {
      const locId = assignment.location_id?.toString();
      if (!locId || !assignment.cleaner_user) return;

      if (!assignmentsByLocation.has(locId)) {
        assignmentsByLocation.set(locId, []);
      }

      assignmentsByLocation.get(locId).push({
        id: assignment.cleaner_user.id.toString(),
        name: assignment.cleaner_user.name,
        phone: assignment.cleaner_user.phone,
      });
    });

    // ✅ STEP 4: Build SLA-aware filter and fetch cleaner reviews for date range
    const { slaWhereCondition } = await buildSlaAwareReviewFilter(
      company_id,
      washrooms,
    );

    const reviewWhere = {
      company_id: BigInt(company_id),
      status: "completed",
      created_at: {
        gte: startDateTime,
        lte: endDateTime,
      },
      ...slaWhereCondition,
    };

    if (!slaWhereCondition.OR) {
      reviewWhere.location_id = { in: washroomIds };
    }

    const reviews = await prisma.cleaner_review.findMany({
      where: reviewWhere,
      select: {
        location_id: true,
        score: true,
        created_at: true,
      },
      orderBy: {
        created_at: "desc",
      },
    });

    console.log(
      `📊 Found ${reviews.length} cleaner review records for daily scores`,
    );

    // ✅ STEP 5: Group scores by location + date, keep ALL scores for overall average
    const scoresByLocationAndDate = new Map();
    const allScoresByLocation = new Map(); // Track all scores per washroom

    reviews.forEach((record) => {
      if (!record.location_id || record.score == null) return;

      const locId = record.location_id.toString();
      const dateStr = new Date(record.created_at).toISOString().split("T")[0];
      const key = `${locId}_${dateStr}`;

      // Store all scores with timestamps for that location + date
      if (!scoresByLocationAndDate.has(key)) {
        scoresByLocationAndDate.set(key, []);
      }

      scoresByLocationAndDate.get(key).push({
        score: Number(record.score),
        timestamp: record.created_at,
      });

      // Track all scores for this location (for overall average)
      if (!allScoresByLocation.has(locId)) {
        allScoresByLocation.set(locId, []);
      }
      allScoresByLocation.get(locId).push(Number(record.score));
    });

    // NEW: Get LATEST score per location per day (not average)
    const latestScorePerDay = new Map();
    scoresByLocationAndDate.forEach((scores, key) => {
      // Sort by timestamp descending, get most recent
      const sortedScores = scores.sort(
        (a, b) => new Date(b.timestamp) - new Date(a.timestamp),
      );
      latestScorePerDay.set(key, parseFloat(sortedScores[0].score.toFixed(2)));
    });

    console.log(scoresByLocationAndDate, "after score and date");
    console.log(
      `📈 Found latest scores for ${latestScorePerDay.size} location-date combinations`,
    );

    // ✅ STEP 6: Generate date columns
    const dateColumns = [];
    const dateColumnsFormatted = [];
    const currentDate = new Date(startDateTime);

    while (currentDate <= endDateTime) {
      const dateStr = currentDate.toISOString().split("T")[0]; // YYYY-MM-DD
      dateColumns.push(dateStr);

      // Format as "15 Nov", "16 Nov", etc.
      const formatted = currentDate.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
      });
      dateColumnsFormatted.push(formatted);

      currentDate.setDate(currentDate.getDate() + 1);
    }

    const totalDays = dateColumns.length;
    console.log(`📅 Generated ${totalDays} date columns`);

    // ✅ STEP 7: Build report data
    const reportData = washrooms.map((washroom, index) => {
      const washroomId = washroom.id.toString();
      const assignedCleaners = assignmentsByLocation.get(washroomId) || [];

      // Build daily_scores with LATEST score per day
      const dailyScores = {};

      dateColumns.forEach((dateStr) => {
        const key = `${washroomId}_${dateStr}`;
        const latestScore = latestScorePerDay.get(key);

        dailyScores[dateStr] = latestScore !== undefined ? latestScore : null;
      });

      // ✅ Calculate average from ALL inspections (not daily averages)
      const allScores = allScoresByLocation.get(washroomId) || [];
      const averageScore =
        allScores.length > 0
          ? parseFloat(
              (
                allScores.reduce((sum, s) => sum + s, 0) / allScores.length
              ).toFixed(2),
            )
          : 0;

      const activeDaysCount = Object.values(dailyScores).filter(
        (s) => s !== null && s !== undefined,
      ).length;

      return {
        sr_no: index + 1,
        washroom_id: washroomId,
        washroom_name: washroom.name,
        zone_type: washroom.location_types?.name || "N/A",
        assigned_cleaners: assignedCleaners.map((c) => c.name),
        assigned_cleaners_ids: assignedCleaners.map((c) => c.id),
        daily_scores: dailyScores,
        average_score: averageScore,
        active_days_count: activeDaysCount,
        total_inspections: allScores.length,
        // Hidden fields
        address: washroom.address || "N/A",
        city: washroom.city || "N/A",
        state: washroom.state || "N/A",
        pincode: washroom.pincode || "N/A",
      };
    });

    // ✅ Sort washrooms by activity: washrooms with activity in front, others below
    reportData.sort((a, b) => {
      const aHasActivity =
        a.active_days_count > 0 || a.total_inspections > 0 || a.average_score > 0;
      const bHasActivity =
        b.active_days_count > 0 || b.total_inspections > 0 || b.average_score > 0;

      if (aHasActivity && !bHasActivity) return -1;
      if (!aHasActivity && bHasActivity) return 1;

      if (aHasActivity && bHasActivity) {
        if (b.active_days_count !== a.active_days_count) {
          return b.active_days_count - a.active_days_count;
        }
        if (b.total_inspections !== a.total_inspections) {
          return b.total_inspections - a.total_inspections;
        }
        if (b.average_score !== a.average_score) {
          return b.average_score - a.average_score;
        }
        return (a.washroom_name || "").localeCompare(b.washroom_name || "");
      }

      return (a.washroom_name || "").localeCompare(b.washroom_name || "");
    });

    // Re-index sr_no after sorting
    reportData.forEach((w, idx) => {
      w.sr_no = idx + 1;
    });

    // ✅ STEP 8: Calculate overall metrics
    const totalWashrooms = reportData.length;
    const activeWashroomsCount = reportData.filter(
      (w) =>
        w.active_days_count > 0 || w.total_inspections > 0 || w.average_score > 0,
    ).length;
    const overallAvgScore =
      totalWashrooms > 0
        ? parseFloat(
            (
              reportData.reduce((sum, w) => sum + w.average_score, 0) /
              totalWashrooms
            ).toFixed(2),
          )
        : 0;

    console.log(
      `📊 Overall average score across all washrooms: ${overallAvgScore}`,
    );
    console.log(`📊 Total washrooms in report: ${totalWashrooms}`);
    // console.log('✅ Washroom Daily Scores Report generated successfully', reportData);

    // ✅ STEP 9: Return response
    res.status(200).json({
      status: "success",
      message: "Washroom daily scores report generated successfully",
      metadata: {
        report_type: "Washroom Daily Scores Report",
        organization: company.name,
      organization_logo: company.logo_url || null,
        generated_on: new Date().toISOString(),
        // user_role_id: user?.role_id,
        date_range: {
          start: start_date,
          end: end_date,
        },
        total_days: totalDays,
        total_washrooms: totalWashrooms,
        active_washrooms: activeWashroomsCount,
        overall_avg_score: overallAvgScore,
        date_columns: dateColumnsFormatted,
      },
      data: reportData,
      count: totalWashrooms,
    });
  } catch (error) {
    console.error("❌ Error generating washroom daily scores report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate washroom daily scores report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getAiScoringReport = async (req, res) => {
  try {
    const { company_id, start_date, end_date, location_id } = req.query;

    if (!company_id) {
      return res
        .status(400)
        .json({ status: "error", message: "company_id is required" });
    }

    // 1. Build `where` clause for hygiene_scores
    const whereClause = {
      locations: {
        company_id: BigInt(company_id),
      },
    };

    if (location_id) {
      whereClause.location_id = BigInt(location_id);
    }

    if (start_date || end_date) {
      whereClause.inspected_at = {};
      if (start_date) whereClause.inspected_at.gte = new Date(start_date);
      if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.inspected_at.lte = endDateTime;
      }
    }

    // 2. Fetch all relevant scores, ordered by date
    const allScores = await prisma.hygiene_scores.findMany({
      where: whereClause,
      select: {
        location_id: true,
        score: true,
        locations: {
          // Include location name
          select: { name: true, logo_url: true },
        },
      },
      orderBy: {
        inspected_at: "asc",
      },
    });

    if (allScores.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No scores found",
        data: [],
        count: 0,
      });
    }

    // 3. Group scores by location_id
    const scoresByLocation = new Map();
    allScores.forEach((item) => {
      const locId = item.location_id.toString();
      if (!scoresByLocation.has(locId)) {
        scoresByLocation.set(locId, {
          location_name: item.locations.name,
          scores: [],
        });
      }
      // Convert score to a number and push
      scoresByLocation.get(locId).scores.push(Number(item.score));
    });

    // 4. Process each location to calculate average and improvement
    const reportData = [];
    for (const [
      locationId,
      { location_name, scores },
    ] of scoresByLocation.entries()) {
      // Calculate overall average score
      const totalScore = scores.reduce((sum, score) => sum + score, 0);
      const averageScore = scores.length > 0 ? totalScore / scores.length : 0;

      // Calculate improvement
      let improvementPercentage = 0;
      if (scores.length >= 2) {
        const midpoint = Math.ceil(scores.length / 2);
        const firstHalf = scores.slice(0, midpoint);
        const secondHalf = scores.slice(midpoint);

        const avgFirstHalf =
          firstHalf.reduce((sum, s) => sum + s, 0) / firstHalf.length;
        const avgSecondHalf =
          secondHalf.length > 0
            ? secondHalf.reduce((sum, s) => sum + s, 0) / secondHalf.length
            : avgFirstHalf;

        if (avgFirstHalf > 0) {
          improvementPercentage =
            ((avgSecondHalf - avgFirstHalf) / avgFirstHalf) * 100;
        }
      }

      reportData.push({
        location_id: locationId,
        location_name: location_name,
        average_score: parseFloat(averageScore.toFixed(2)),
        improvement_percentage: parseFloat(improvementPercentage.toFixed(2)),
        total_inspections: scores.length,
      });
    }

    // 5. Build Metadata
    const overallAverage =
      reportData.reduce((sum, loc) => sum + loc.average_score, 0) /
      (reportData.length || 1);

    const reportMetadata = {
      report_type: "AI Scoring Report",
      generated_on: new Date().toISOString(),
      date_range: { start: start_date || "Beginning", end: end_date || "Now" },
      total_locations_inspected: reportData.length,
      overall_average_score: parseFloat(overallAverage.toFixed(2)),
    };

    res.status(200).json({
      status: "success",
      message: "AI Scoring Report generated successfully",
      metadata: reportMetadata,
      data: reportData,
      count: reportData.length,
    });
  } catch (error) {
    console.error("Error generating AI Scoring Report:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to generate AI Scoring Report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getCleanerPerformanceReport = async (req, res) => {
  try {
    const { company_id, start_date, end_date } = req.query;

    if (!company_id) {
      return res
        .status(400)
        .json({ status: "error", message: "company_id is required" });
    }

    // 1. Get the total number of checklist items for compliance calculation
    const checklistConfig = await prisma.configurations.findFirst({
      where: {
        name: "after_cleaning_checklist",
        company_id: BigInt(company_id),
      },
    });
    const totalChecklistItems = checklistConfig?.description?.length || 8;

    // 2. Build where clause for fetching cleaner reviews
    const whereClause = { company_id: BigInt(company_id) };
    if (start_date || end_date) {
      whereClause.created_at = {};
      if (start_date) whereClause.created_at.gte = new Date(start_date);
      if (end_date) {
        const endDateTime = new Date(end_date);
        endDateTime.setHours(23, 59, 59, 999);
        whereClause.created_at.lte = endDateTime;
      }
    }

    // 3. Fetch all cleaner reviews within the date range
    const reviews = await prisma.cleaner_review.findMany({
      where: whereClause,
      select: {
        cleaner_user_id: true,
        score: true, // AI Score
        tasks: true, // For compliance
        updated_at: true,
        created_at: true,
        final_comment: true, // For remarks count
      },
    });

    // 4. Group reviews by cleaner
    const cleanerData = new Map();
    for (const review of reviews) {
      if (!review.cleaner_user_id) continue;

      const cleanerId = review.cleaner_user_id.toString();
      if (!cleanerData.has(cleanerId)) {
        cleanerData.set(cleanerId, {
          scores: [],
          compliances: [],
          durations: [],
          remarks: 0,
        });
      }

      const data = cleanerData.get(cleanerId);
      if (review.score) data.scores.push(review.score);

      // Compliance
      const compliancePercentage =
        (review.tasks.length / totalChecklistItems) * 100;
      data.compliances.push(compliancePercentage);

      // Duration
      const duration = Math.round(
        (new Date(review.updated_at || Date.now()) -
          new Date(review.created_at)) /
          60000,
      );
      data.durations.push(duration);

      // Remarks
      if (review.final_comment && review.final_comment.trim() !== "") {
        data.remarks++;
      }
    }

    // 5. Fetch cleaner names
    const cleanerIds = Array.from(cleanerData.keys()).map((id) => BigInt(id));
    const cleaners = await prisma.users.findMany({
      where: { id: { in: cleanerIds } },
      select: { id: true, name: true, logo_url: true },
    });
    const cleanerNameMap = new Map(
      cleaners.map((c) => [c.id.toString(), c.name]),
    );

    // 6. Calculate final report data for each cleaner
    const reportData = [];
    for (const [cleanerId, data] of cleanerData.entries()) {
      const totalTasks = data.scores.length;
      const avgAiScore =
        (data.scores.reduce((a, b) => a + b, 0) / totalTasks) * 10; // Scale to 100
      const avgCompliance =
        data.compliances.reduce((a, b) => a + b, 0) / totalTasks;
      const avgDuration =
        data.durations.reduce((a, b) => a + b, 0) / totalTasks;

      // Calculate Grade
      const finalScore =
        avgAiScore * 0.5 + avgCompliance * 0.4 + (1 / (1 + data.remarks)) * 10; // Remarks bonus scaled to 10
      let grade = "D";
      if (finalScore >= 95) grade = "A+";
      else if (finalScore >= 85) grade = "A";
      else if (finalScore >= 75) grade = "B";
      else if (finalScore >= 60) grade = "C";

      reportData.push({
        cleaner_id: cleanerId,
        cleaner_name: cleanerNameMap.get(cleanerId) || "Unknown Cleaner",
        total_tasks: totalTasks,
        avg_ai_score: parseFloat(avgAiScore.toFixed(2)),
        avg_compliance: parseFloat(avgCompliance.toFixed(2)),
        avg_duration: parseFloat(avgDuration.toFixed(2)),
        remarks_count: data.remarks,
        grade: grade,
      });
    }

    // 7. Metadata and Response
    const metadata = {
      report_type: "Cleaner Performance Report",
      date_range: { start: start_date || "Beginning", end: end_date || "Now" },
      total_cleaners: reportData.length,
    };

    res.status(200).json({ status: "success", data: reportData, metadata });
  } catch (error) {
    console.error("Error generating Cleaner Performance Report:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};

export const getPerformanceSummary = async (req, res) => {
  console.log("get performance summary report");
  try {
    const { company_id, start_date, end_date, cleaner_id } = req.query;

    if (!company_id) {
      return res
        .status(400)
        .json({ status: "error", message: "company_id is required" });
    }

    // 1. Build user (cleaner) filter
    const userWhere = { company_id: BigInt(company_id), role_id: 5 }; // dev - only include cleaners
    if (cleaner_id) userWhere.id = BigInt(cleaner_id);

    const cleanerUsers = await prisma.users.findMany({
      where: userWhere,
      select: { id: true, name: true, logo_url: true },
    });
    const cleanerUserIds = cleanerUsers.map((u) => u.id);

    // 2. Build review filter
    const reviewWhere = {
      cleaner_user_id: { in: cleanerUserIds },
      status: "completed",
    };
    if (start_date || end_date) {
      reviewWhere.created_at = {};
      if (start_date) reviewWhere.created_at.gte = new Date(start_date);
      if (end_date) {
        const e = new Date(end_date);
        e.setHours(23, 59, 59, 999);
        reviewWhere.created_at.lte = e;
      }
    }

    // 3. Get checklist config for compliance calculation
    const checklistConfig = await prisma.configurations.findFirst({
      where: {
        name: "after_cleaning_checklist",
        company_id: BigInt(company_id),
      },
    });
    const totalChecklistItems = checklistConfig?.description?.length || 8;

    // 4. Fetch all relevant reviews in one go
    const reviews = await prisma.cleaner_review.findMany({
      where: reviewWhere,
      select: {
        cleaner_user_id: true,
        score: true,
        tasks: true,
        created_at: true,
        updated_at: true,
      },
    });

    // 5. Group & aggregate data for each cleaner
    const statsByCleaner = {};
    for (const review of reviews) {
      const cId = review.cleaner_user_id?.toString();
      if (!cId) continue;
      if (!statsByCleaner[cId]) {
        statsByCleaner[cId] = {
          tasks: 0,
          aiScoreSum: 0,
          complianceSum: 0,
          durationSum: 0,
          lastTaskDate: null,
        };
      }
      const stats = statsByCleaner[cId];
      stats.tasks += 1;
      stats.aiScoreSum += review.score || 0;
      stats.complianceSum +=
        ((review.tasks?.length || 0) / totalChecklistItems) * 100;
      const created = new Date(review.created_at);
      const updated = review.updated_at
        ? new Date(review.updated_at)
        : new Date();
      const duration = Math.round((updated - created) / 60000);
      stats.durationSum += duration;
      if (!stats.lastTaskDate || updated > stats.lastTaskDate) {
        stats.lastTaskDate = updated;
      }
    }

    // 6. Prepare final output
    const data = cleanerUsers.map((u) => {
      const stats = statsByCleaner[u.id.toString()] || {
        tasks: 0,
        aiScoreSum: 0,
        complianceSum: 0,
        durationSum: 0,
        lastTaskDate: null,
      };
      return {
        cleaner_name: u.name,
        total_tasks: stats.tasks,
        avg_ai_score: stats.tasks
          ? Number((stats.aiScoreSum / stats.tasks).toFixed(1))
          : 0,
        avg_compliance: stats.tasks
          ? Number((stats.complianceSum / stats.tasks).toFixed(1))
          : 0,
        avg_duration: stats.tasks
          ? Number((stats.durationSum / stats.tasks).toFixed(1))
          : 0,
        last_task_date: stats.lastTaskDate
          ? stats.lastTaskDate.toISOString()
          : null,
      };
    });

    return res.status(200).json({
      status: "success",
      message: "Cleaner performance summary generated",
      data,
      metadata: {
        report_type: "Cleaner Performance Summary",
        date_range: { start: start_date || "-", end: end_date || "-" },
        total_cleaners: cleanerUsers.length,
      },
    });
  } catch (error) {
    console.error("Error:", error);
    return res
      .status(500)
      .json({ status: "error", message: "Internal Server Error" });
  }
};

///////////////////////////////// CLEANERS & LOCATIONS FOR REPORT FILTERS //////////////////////////////////

export const getCleanersForReport = async (req, res) => {
  try {
    const { company_id, location_id, type_id } = req.query;
    const user = req.user; // ✅ From verifyToken middleware

    console.log("🔍 Fetching cleaners for report:", {
      company_id,
      location_id,
      type_id,
      user_id: user?.id,
      user_role_id: user?.role_id,
    });

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const isAdmin = user?.role_id === 1 || user?.role_id === 2;
    const hasLocation =
      location_id && location_id !== "undefined" && location_id !== "all";
    const hasZone = type_id && type_id !== "undefined" && type_id !== "all";

    if (isAdmin) {
      // 🟢 ADMIN / SUPER ADMIN
      if (!hasLocation && !hasZone) {
        // Admin selected "All Locations" and "All Zones" -> Return ALL active cleaners for the company
        const cleaners = await prisma.users.findMany({
          where: {
            company_id: BigInt(company_id),
            role_id: 5, // Cleaner role
            deleted_at: null,
          },
          select: {
            id: true,
            name: true,
            phone: true,
          },
          orderBy: {
            name: "asc",
          },
        });

        const formattedCleaners = cleaners.map((cleaner) => ({
          id: cleaner.id.toString(),
          name: cleaner.name,
          phone: cleaner.phone || "N/A",
        }));

        return res.status(200).json({
          status: "success",
          data: formattedCleaners,
          count: formattedCleaners.length,
        });
      }

      // If location or zone is specified for Admin:
      let targetLocationIds = [];
      if (hasLocation) {
        targetLocationIds = [BigInt(location_id)];
      } else if (hasZone) {
        const zoneLocations = await prisma.locations.findMany({
          where: {
            company_id: BigInt(company_id),
            type_id: BigInt(type_id),
            status: true,
            deleted_at: null,
          },
          select: { id: true },
        });
        targetLocationIds = zoneLocations.map((l) => l.id);
      }

      if (targetLocationIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          message: "No locations found for selected filters",
        });
      }

      const assignments = await prisma.cleaner_assignments.findMany({
        where: {
          location_id: { in: targetLocationIds },
          company_id: BigInt(company_id),
          deleted_at: null,
          status: "assigned",
        },
        select: {
          cleaner_user_id: true,
        },
        distinct: ["cleaner_user_id"],
      });

      const cleanerUserIds = [
        ...new Set(assignments.map((a) => a.cleaner_user_id).filter(Boolean)),
      ];

      if (cleanerUserIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          message: "No cleaners assigned to the selected location(s)",
        });
      }

      const cleaners = await prisma.users.findMany({
        where: {
          id: { in: cleanerUserIds },
          company_id: BigInt(company_id),
          role_id: 5,
          deleted_at: null,
        },
        select: {
          id: true,
          name: true,
          phone: true,
        },
        orderBy: {
          name: "asc",
        },
      });

      const formattedCleaners = cleaners.map((cleaner) => ({
        id: cleaner.id.toString(),
        name: cleaner.name,
        phone: cleaner.phone || "N/A",
      }));

      return res.status(200).json({
        status: "success",
        data: formattedCleaners,
        count: formattedCleaners.length,
      });
    } else {
      // 🔵 SUPERVISOR / NON-ADMIN
      if (!user?.id) {
        return res
          .status(401)
          .json({ status: "error", message: "User not authenticated" });
      }

      const authorizedLocationIds =
        await RBACFilterService.getAuthorizedLocationIds(
          user.id,
          company_id,
        );

      if (authorizedLocationIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          message: "No locations assigned to supervisor",
        });
      }

      let targetLocationIds = [];
      if (hasLocation) {
        const isAuthorized = authorizedLocationIds.some(
          (locId) => locId.toString() === location_id.toString(),
        );
        if (!isAuthorized) {
          return res.status(200).json({
            status: "success",
            data: [],
            count: 0,
            message: "Location not accessible to supervisor",
          });
        }
        targetLocationIds = [BigInt(location_id)];
      } else if (hasZone) {
        const zoneLocations = await prisma.locations.findMany({
          where: {
            id: { in: authorizedLocationIds },
            company_id: BigInt(company_id),
            type_id: BigInt(type_id),
            status: true,
            deleted_at: null,
          },
          select: { id: true },
        });
        targetLocationIds = zoneLocations.map((l) => l.id);
      } else {
        targetLocationIds = authorizedLocationIds;
      }

      if (targetLocationIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          message: "No matching locations found for supervisor",
        });
      }

      const assignments = await prisma.cleaner_assignments.findMany({
        where: {
          location_id: { in: targetLocationIds },
          company_id: BigInt(company_id),
          deleted_at: null,
          status: "assigned",
        },
        select: {
          cleaner_user_id: true,
        },
        distinct: ["cleaner_user_id"],
      });

      const loggedInUserIdStr = user.id.toString();
      const cleanerUserIds = [
        ...new Set(
          assignments
            .map((a) => a.cleaner_user_id)
            .filter((id) => id && id.toString() !== loggedInUserIdStr),
        ),
      ];

      if (cleanerUserIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          message: "No cleaners assigned to supervisor washroom(s)",
        });
      }

      const cleaners = await prisma.users.findMany({
        where: {
          id: { in: cleanerUserIds },
          company_id: BigInt(company_id),
          role_id: 5,
          deleted_at: null,
        },
        select: {
          id: true,
          name: true,
          phone: true,
        },
        orderBy: {
          name: "asc",
        },
      });

      const formattedCleaners = cleaners.map((cleaner) => ({
        id: cleaner.id.toString(),
        name: cleaner.name,
        phone: cleaner.phone || "N/A",
      }));

      return res.status(200).json({
        status: "success",
        data: formattedCleaners,
        count: formattedCleaners.length,
      });
    }
  } catch (error) {
    console.error("❌ Error fetching cleaners:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to fetch cleaners",
    });
  }
};

export const getLocationsForReport = async (req, res) => {
  try {
    const { company_id, type_id } = req.query;
    const user = req.user; // ✅ From verifyToken middleware

    console.log("🔍 Fetching locations for report:", {
      company_id,
      type_id,
      user_id: user?.id,
      user_role_id: user?.role_id,
    });

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    // ✅ Build WHERE clause with RBAC filter
    const whereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const isAdmin = user?.role_id === 1 || user?.role_id === 2;
    if (!isAdmin && user?.id) {
      const authorizedLocationIds =
        await RBACFilterService.getAuthorizedLocationIds(
          user.id,
          company_id,
        );
      whereClause.id = { in: authorizedLocationIds };
    }

    // Add type_id filter if provided
    if (type_id && type_id !== "undefined" && type_id !== "all") {
      whereClause.type_id = BigInt(type_id);
    }

    const locations = await prisma.locations.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        address: true,
        type_id: true,
        location_types: {
          select: {
            name: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    console.log(`✅ Found ${locations.length} locations (RBAC filtered)`);

    // ✅ Manually convert BigInt to String
    const formattedLocations = locations.map((loc) => ({
      id: loc.id.toString(),
      name: loc.name,
      type: loc.location_types?.name || "N/A",
      address: loc.address || "N/A",
      type_id: loc.type_id?.toString() || null,
      display_name: `${loc.name}${loc.location_types?.name ? ` (${loc.location_types.name})` : ""}`,
    }));

    res.status(200).json({
      status: "success",
      data: formattedLocations,
      count: formattedLocations.length,
    });
  } catch (error) {
    console.error("❌ Error fetching locations:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to fetch locations",
    });
  }
};

export const getAvailableZones = async (req, res) => {
  try {
    const { company_id } = req.query;

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const zones = await prisma.location_types.findMany({
      where: {
        company_id: BigInt(company_id),
      },
      select: {
        id: true,
        name: true,
        ui_type: true,
      },
      orderBy: {
        name: "asc",
      },
    });

    const serialized = zones.map((zone) => ({
      id: zone.id.toString(),
      name: zone.name,
      ui_type: zone.ui_type,
    }));

    res.status(200).json({
      status: "success",
      data: serialized,
    });
  } catch (error) {
    console.error("Error fetching zones:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to fetch zones",
    });
  }
};

/**
 * Generates an aggregated summary of SLA penalties per cleaner.
 * Complies with RBAC (Supervisors only see assigned locations, Admins see all).
 */
export const getCleanerPenaltySummaryReport = async (req, res) => {
  try {
    const {
      company_id,
      start_date,
      end_date,
      cleaner_id,
      location_id,
    } = req.query;

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const companyIdBigInt = BigInt(company_id);

    // 1. Fetch company info
    const company = await prisma.companies.findUnique({
      where: { id: companyIdBigInt },
      select: { id: true, name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // Verify SLA module is active for this company
    const slaConfig = await prisma.configurations.findFirst({
      where: {
        company_id: companyIdBigInt,
        name: "sla_rules",
      },
    });

    if (!slaConfig || !slaConfig.is_active) {
      return res.status(403).json({
        status: "error",
        message: "SLA penalty module is not active for this company",
      });
    }

    const user = req.user;
    const isAdmin = user?.role_id === 1 || user?.role_id === 2;
    const isSupervisor = user?.role_id === 3 || user?.role_id === 7;
    const isCleaner = user?.role_id === 5;

    // 2. RBAC Filtering
    const whereClause = {
      company_id: companyIdBigInt,
    };

    if (isSupervisor && user?.id) {
      const authorizedLocationIds = await RBACFilterService.getAuthorizedLocationIds(
        user.id,
        company_id
      );

      if (!authorizedLocationIds || authorizedLocationIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          metadata: {
            report_type: "Cleaner Penalty Summary Report",
            generated_on: new Date().toISOString(),
            organization: company.name,
      organization_logo: company.logo_url || null,
            user_role_id: user?.role_id,
            date_range: {
              start: start_date || "Beginning",
              end: end_date || "Now",
            },
            total_cleaners: 0,
            gross_amount: 0,
            approved_amount: 0,
            waived_amount: 0,
            pending_amount: 0,
            disputes_count: 0,
          },
        });
      }

      if (location_id && location_id !== "undefined" && location_id !== "all") {
        const targetLocId = BigInt(location_id);
        const hasAccess = authorizedLocationIds.some(
          (authId) => BigInt(authId) === targetLocId
        );
        if (!hasAccess) {
          return res.status(403).json({
            status: "error",
            message: "Unauthorized access to this washroom location",
          });
        }
        whereClause.location_id = targetLocId;
      } else {
        whereClause.location_id = { in: authorizedLocationIds };
      }
    } else if (isCleaner && user?.id) {
      whereClause.cleaner_user_id = BigInt(user.id);
    } else {
      // Admin role (1, 2)
      if (location_id && location_id !== "undefined" && location_id !== "all") {
        whereClause.location_id = BigInt(location_id);
      }
    }

    if (cleaner_id && cleaner_id !== "undefined" && cleaner_id !== "all") {
      whereClause.cleaner_user_id = BigInt(cleaner_id);
    }

    // 3. Date Filtering (supports both business_date and created_at range)
    if (start_date || end_date) {
      const dateConditions = {};
      if (start_date) {
        const start = new Date(start_date);
        start.setUTCHours(0, 0, 0, 0);
        dateConditions.gte = start;
      }
      if (end_date) {
        const end = new Date(end_date);
        end.setUTCHours(23, 59, 59, 999);
        dateConditions.lte = end;
      }

      whereClause.OR = [
        { business_date: dateConditions },
        { created_at: dateConditions },
      ];
    }

    // 4. Query Penalties
    const penalties = await prisma.cleaner_penalties.findMany({
      where: whereClause,
      orderBy: { created_at: "desc" },
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            avatar_url: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
          },
        },
        rule: {
          select: {
            id: true,
            rule_code: true,
            name: true,
            violation_category: true,
          },
        },
        violation: {
          select: {
            id: true,
            score: true,
            threshold: true,
          },
        },
      },
    });

    // 5. Aggregate Grouped by Cleaner
    const cleanerMap = new Map();

    let totalGrossAmount = 0;
    let totalApprovedAmount = 0;
    let totalWaivedAmount = 0;
    let totalPendingAmount = 0;
    let totalDisputesCount = 0;

    for (const p of penalties) {
      const cId = p.cleaner_user_id ? String(p.cleaner_user_id) : "unknown";
      const calcAmount = Number(p.calculated_amount || 0);
      const approvedAmount = Number(p.approved_amount || 0);

      totalGrossAmount += calcAmount;

      const isWaived = p.status === "REJECTED" || p.status === "REVERSED";
      const isApproved = p.status === "APPROVED";
      const isPending =
        p.status === "PENDING" ||
        p.status === "DISPUTED" ||
        p.status === "UNDER_REVIEW" ||
        p.status === "PENDING_APPROVAL";
      const isDisputed = Boolean(p.disputed_at) || p.status === "DISPUTED";

      if (isWaived) totalWaivedAmount += calcAmount;
      if (isApproved) totalApprovedAmount += approvedAmount;
      if (isPending) totalPendingAmount += calcAmount;
      if (isDisputed) totalDisputesCount += 1;

      if (!cleanerMap.has(cId)) {
        cleanerMap.set(cId, {
          cleaner_id: cId,
          cleaner_name: p.cleaner_user?.name || `Cleaner #${cId}`,
          cleaner_phone: p.cleaner_user?.phone || "-",
          cleaner_email: p.cleaner_user?.email || "-",
          cleaner_avatar: p.cleaner_user?.avatar_url || null,
          locations_set: new Set(),
          total_penalties: 0,
          gross_amount: 0,
          approved_amount: 0,
          waived_amount: 0,
          pending_amount: 0,
          disputes_count: 0,
          violations_list: [],
        });
      }

      const cData = cleanerMap.get(cId);
      cData.total_penalties += 1;
      cData.gross_amount += calcAmount;
      if (isWaived) cData.waived_amount += calcAmount;
      if (isApproved) cData.approved_amount += approvedAmount;
      if (isPending) cData.pending_amount += calcAmount;
      if (isDisputed) cData.disputes_count += 1;

      if (p.location?.name) {
        cData.locations_set.add(p.location.name);
      }

      cData.violations_list.push({
        penalty_id: String(p.id),
        penalty_number: p.penalty_number,
        date: p.business_date || p.created_at,
        location_name: p.location?.name || "N/A",
        rule_code: p.rule?.rule_code || "RULE",
        rule_name: p.rule?.name || "SLA Breach",
        score: p.violation?.score ? Number(p.violation.score) : null,
        calculated_amount: calcAmount,
        approved_amount: approvedAmount,
        status: p.status,
        dispute_reason: p.dispute_reason,
        review_id: p.review_id ? String(p.review_id) : null,
      });
    }

    const reportData = Array.from(cleanerMap.values()).map((c) => ({
      ...c,
      locations: Array.from(c.locations_set),
      gross_amount: Number(c.gross_amount.toFixed(2)),
      approved_amount: Number(c.approved_amount.toFixed(2)),
      waived_amount: Number(c.waived_amount.toFixed(2)),
      pending_amount: Number(c.pending_amount.toFixed(2)),
    }));

    // Sort by gross_amount descending (highest penalties first)
    reportData.sort((a, b) => b.gross_amount - a.gross_amount);

    const isSingleCleaner = Boolean(
      (cleaner_id && cleaner_id !== "undefined" && cleaner_id !== "all") ||
      reportData.length === 1
    );

    const reportMetadata = {
      report_type: isSingleCleaner ? "Single Cleaner Penalty Report" : "Cleaner Penalty Summary Report",
      is_single_cleaner: isSingleCleaner,
      generated_on: new Date().toISOString(),
      organization: company.name,
      organization_logo: company.logo_url || null,
      user_role_id: user?.role_id,
      date_range: {
        start: start_date || "Beginning",
        end: end_date || "Now",
      },
      total_cleaners: reportData.length,
      gross_amount: Number(totalGrossAmount.toFixed(2)),
      approved_amount: Number(totalApprovedAmount.toFixed(2)),
      waived_amount: Number(totalWaivedAmount.toFixed(2)),
      pending_amount: Number(totalPendingAmount.toFixed(2)),
      disputes_count: totalDisputesCount,
    };

    if (isSingleCleaner && reportData.length > 0) {
      reportMetadata.cleaner_id = reportData[0].cleaner_id;
      reportMetadata.cleaner_name = reportData[0].cleaner_name;
      reportMetadata.cleaner_phone = reportData[0].cleaner_phone;
      reportMetadata.cleaner_email = reportData[0].cleaner_email;
      reportMetadata.cleaner_avatar = reportData[0].cleaner_avatar;
      reportMetadata.locations = reportData[0].locations;
    }

    return res.status(200).json({
      status: "success",
      message: "Cleaner Penalty Summary report generated successfully",
      metadata: serializeBigInt(reportMetadata),
      data: serializeBigInt(reportData),
      count: reportData.length,
    });
  } catch (error) {
    console.error("Error generating cleaner penalty summary report:", error);
    return res.status(500).json({
      status: "error",
      message: "Failed to generate cleaner penalty summary report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

/**
 * Washroom Penalty Summary Report
 * Aggregates penalties grouped by Washroom Location
 * If location_id is specified or single washroom, generates a Single Washroom Penalty Report
 */
export const getWashroomPenaltySummaryReport = async (req, res) => {
  try {
    const {
      company_id,
      start_date,
      end_date,
      cleaner_id,
      location_id,
    } = req.query;

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const companyIdBigInt = BigInt(company_id);

    const company = await prisma.companies.findUnique({
      where: { id: companyIdBigInt },
      select: { id: true, name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    // Verify SLA module is active for this company
    const slaConfig = await prisma.configurations.findFirst({
      where: {
        company_id: companyIdBigInt,
        name: "sla_rules",
      },
    });

    if (!slaConfig || !slaConfig.is_active) {
      return res.status(403).json({
        status: "error",
        message: "SLA penalty module is not active for this company",
      });
    }

    const user = req.user;
    const isSupervisor = user?.role_id === 3 || user?.role_id === 7;
    const isCleaner = user?.role_id === 5;

    const whereClause = {
      company_id: companyIdBigInt,
    };

    if (isSupervisor && user?.id) {
      const authorizedLocationIds = await RBACFilterService.getAuthorizedLocationIds(
        user.id,
        company_id
      );

      if (!authorizedLocationIds || authorizedLocationIds.length === 0) {
        return res.status(200).json({
          status: "success",
          data: [],
          count: 0,
          metadata: {
            report_type: "Washroom Penalty Summary Report",
            generated_on: new Date().toISOString(),
            organization: company.name,
      organization_logo: company.logo_url || null,
            user_role_id: user?.role_id,
            date_range: {
              start: start_date || "Beginning",
              end: end_date || "Now",
            },
            total_washrooms: 0,
            gross_amount: 0,
            approved_amount: 0,
            waived_amount: 0,
            pending_amount: 0,
            disputes_count: 0,
          },
        });
      }

      if (location_id && location_id !== "undefined" && location_id !== "all") {
        const targetLocId = BigInt(location_id);
        const hasAccess = authorizedLocationIds.some(
          (authId) => BigInt(authId) === targetLocId
        );
        if (!hasAccess) {
          return res.status(403).json({
            status: "error",
            message: "Unauthorized access to this washroom location",
          });
        }
        whereClause.location_id = targetLocId;
      } else {
        whereClause.location_id = { in: authorizedLocationIds };
      }
    } else if (isCleaner && user?.id) {
      whereClause.cleaner_user_id = BigInt(user.id);
      if (location_id && location_id !== "undefined" && location_id !== "all") {
        whereClause.location_id = BigInt(location_id);
      }
    } else {
      if (location_id && location_id !== "undefined" && location_id !== "all") {
        whereClause.location_id = BigInt(location_id);
      }
    }

    if (cleaner_id && cleaner_id !== "undefined" && cleaner_id !== "all") {
      whereClause.cleaner_user_id = BigInt(cleaner_id);
    }

    if (start_date || end_date) {
      const dateConditions = {};
      if (start_date) {
        const start = new Date(start_date);
        start.setUTCHours(0, 0, 0, 0);
        dateConditions.gte = start;
      }
      if (end_date) {
        const end = new Date(end_date);
        end.setUTCHours(23, 59, 59, 999);
        dateConditions.lte = end;
      }

      whereClause.OR = [
        { business_date: dateConditions },
        { created_at: dateConditions },
      ];
    }

    const penalties = await prisma.cleaner_penalties.findMany({
      where: whereClause,
      orderBy: { created_at: "desc" },
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            avatar_url: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            code: true,
            state: true,
          },
        },
        rule: {
          select: {
            id: true,
            rule_code: true,
            name: true,
            violation_category: true,
          },
        },
        violation: {
          select: {
            id: true,
            score: true,
            threshold: true,
          },
        },
      },
    });

    const isSingleWashroom = Boolean(
      (location_id && location_id !== "undefined" && location_id !== "all") ||
      (penalties.length > 0 && new Set(penalties.map((p) => String(p.location_id))).size === 1)
    );

    const washroomMap = new Map();
    let totalGrossAmount = 0;
    let totalApprovedAmount = 0;
    let totalWaivedAmount = 0;
    let totalPendingAmount = 0;
    let totalDisputesCount = 0;

    for (const p of penalties) {
      const locId = p.location_id ? String(p.location_id) : "unknown";
      const calcAmount = Number(p.calculated_amount || 0);
      const approvedAmount = Number(p.approved_amount || 0);

      totalGrossAmount += calcAmount;

      const isWaived = p.status === "REJECTED" || p.status === "REVERSED";
      const isApproved = p.status === "APPROVED";
      const isPending =
        p.status === "PENDING" ||
        p.status === "DISPUTED" ||
        p.status === "UNDER_REVIEW" ||
        p.status === "PENDING_APPROVAL";
      const isDisputed = Boolean(p.disputed_at) || p.status === "DISPUTED";

      if (isWaived) totalWaivedAmount += calcAmount;
      if (isApproved) totalApprovedAmount += approvedAmount;
      if (isPending) totalPendingAmount += calcAmount;
      if (isDisputed) totalDisputesCount += 1;

      if (!washroomMap.has(locId)) {
        washroomMap.set(locId, {
          location_id: locId,
          location_name: p.location?.name || `Washroom #${locId}`,
          location_code: p.location?.code || "-",
          location_address: p.location?.address || "-",
          location_city: p.location?.city || "-",
          cleaners_set: new Set(),
          cleaners_list: [],
          total_penalties: 0,
          gross_amount: 0,
          approved_amount: 0,
          waived_amount: 0,
          pending_amount: 0,
          disputes_count: 0,
          violations_list: [],
        });
      }

      const wData = washroomMap.get(locId);
      wData.total_penalties += 1;
      wData.gross_amount += calcAmount;
      if (isWaived) wData.waived_amount += calcAmount;
      if (isApproved) wData.approved_amount += approvedAmount;
      if (isPending) wData.pending_amount += calcAmount;
      if (isDisputed) wData.disputes_count += 1;

      if (p.cleaner_user?.name) {
        if (!wData.cleaners_set.has(p.cleaner_user.name)) {
          wData.cleaners_set.add(p.cleaner_user.name);
          wData.cleaners_list.push({
            id: String(p.cleaner_user.id),
            name: p.cleaner_user.name,
            phone: p.cleaner_user.phone || "-",
          });
        }
      }

      wData.violations_list.push({
        penalty_id: String(p.id),
        penalty_number: p.penalty_number,
        date: p.business_date || p.created_at,
        cleaner_name: p.cleaner_user?.name || "Unassigned",
        cleaner_phone: p.cleaner_user?.phone || "-",
        cleaner_id: p.cleaner_user_id ? String(p.cleaner_user_id) : null,
        location_name: p.location?.name || "N/A",
        rule_code: p.rule?.rule_code || "RULE",
        rule_name: p.rule?.name || "SLA Breach",
        score: p.violation?.score ? Number(p.violation.score) : null,
        calculated_amount: calcAmount,
        approved_amount: approvedAmount,
        status: p.status,
        dispute_reason: p.dispute_reason,
        review_id: p.review_id ? String(p.review_id) : null,
      });
    }

    const reportData = Array.from(washroomMap.values()).map((w) => ({
      ...w,
      cleaners: Array.from(w.cleaners_set),
      gross_amount: Number(w.gross_amount.toFixed(2)),
      approved_amount: Number(w.approved_amount.toFixed(2)),
      waived_amount: Number(w.waived_amount.toFixed(2)),
      pending_amount: Number(w.pending_amount.toFixed(2)),
    }));

    reportData.sort((a, b) => b.gross_amount - a.gross_amount);

    const reportMetadata = {
      report_type: isSingleWashroom ? "Single Washroom Penalty Report" : "Washroom Penalty Summary Report",
      is_single_washroom: isSingleWashroom,
      generated_on: new Date().toISOString(),
      organization: company.name,
      organization_logo: company.logo_url || null,
      user_role_id: user?.role_id,
      date_range: {
        start: start_date || "Beginning",
        end: end_date || "Now",
      },
      total_washrooms: reportData.length,
      gross_amount: Number(totalGrossAmount.toFixed(2)),
      approved_amount: Number(totalApprovedAmount.toFixed(2)),
      waived_amount: Number(totalWaivedAmount.toFixed(2)),
      pending_amount: Number(totalPendingAmount.toFixed(2)),
      disputes_count: totalDisputesCount,
    };

    if (isSingleWashroom && reportData.length > 0) {
      reportMetadata.location_id = reportData[0].location_id;
      reportMetadata.location_name = reportData[0].location_name;
      reportMetadata.location_address = reportData[0].location_address;
      reportMetadata.location_code = reportData[0].location_code;
      reportMetadata.cleaners = reportData[0].cleaners;
    }

    return res.status(200).json({
      status: "success",
      message: "Washroom Penalty Summary report generated successfully",
      metadata: serializeBigInt(reportMetadata),
      data: serializeBigInt(reportData),
      count: reportData.length,
    });
  } catch (error) {
    console.error("Error generating washroom penalty summary report:", error);
    return res.status(500).json({
      status: "error",
      message: "Failed to generate washroom penalty summary report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

/**
 * =========================================================================
 * ATTENDANCE REPORT
 * Aggregates daily cleaner check-ins, duty logs, working hours, and presence/absence
 * =========================================================================
 */
export const getAttendanceReport = async (req, res) => {
  try {
    const {
      company_id,
      start_date,
      end_date,
      cleaner_id,
      location_id,
      type_id,
      status, // "all", "Present", "Absent"
    } = req.query;

    const user = req.user; // ✅ From verifyToken middleware

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const companyIdBigInt = BigInt(company_id);

    // 1. Fetch company details
    const company = await prisma.companies.findUnique({
      where: { id: companyIdBigInt },
      select: { name: true, logo_url: true },
    });

    // 2. Parse Date Window
    const today = new Date();
    const startDateObj = start_date ? new Date(start_date) : new Date(today);
    startDateObj.setUTCHours(0, 0, 0, 0);

    const endDateObj = end_date ? new Date(end_date) : new Date(startDateObj);
    endDateObj.setUTCHours(23, 59, 59, 999);

    // Generate list of ISO dates (YYYY-MM-DD)
    const dateList = [];
    const curr = new Date(startDateObj);
    while (curr <= endDateObj) {
      dateList.push(curr.toISOString().split("T")[0]);
      curr.setUTCDate(curr.getUTCDate() + 1);
    }

    // Format date columns: label e.g. "Sun-01", dayName, dayNum
    const dateColumns = dateList.map((dStr) => {
      const d = new Date(dStr);
      const dayName = d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
      const dayNum = String(d.getUTCDate()).padStart(2, "0");
      const monthShort = d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
      return {
        date: dStr,
        label: `${dayName}-${dayNum}`,
        dayName,
        dayNum,
        monthShort,
      };
    });

    // 2b. RBAC-filtered locations for this user
    const locationWhereClause = {
      company_id: companyIdBigInt,
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "attendance_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: { id: true, name: true, logo_url: true },
    });

    const allowedLocationIds = allowedLocations.map((loc) => loc.id);

    if (allowedLocationIds.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations assigned to your role",
        metadata: serializeBigInt({
          organization: company?.name || "N/A",
      organization_logo: company?.logo_url || null,
          report_type: "Attendance Report",
          date_range: {
            start: dateList[0] || start_date || "Beginning",
            end: dateList[dateList.length - 1] || end_date || "Now",
          },
          generated_on: new Date().toISOString(),
          total_cleaners: 0,
          total_days: dateList.length,
          total_man_days: 0,
          total_present: 0,
          total_absent: 0,
          overall_attendance_rate: "0.0%",
          total_cleaning_logs: 0,
          is_single_cleaner: false,
        }),
        cleaner_summaries: [],
        date_columns: serializeBigInt(dateColumns),
        matrix: [],
        data: [],
        count: 0,
      });
    }

    const hasLocationFilter =
      location_id &&
      location_id !== "all" &&
      location_id !== "undefined" &&
      location_id !== "null";

    const targetLocationId = hasLocationFilter ? BigInt(location_id) : null;

    if (
      targetLocationId &&
      !allowedLocationIds.some(
        (id) => id.toString() === targetLocationId.toString(),
      )
    ) {
      return res.status(403).json({
        status: "error",
        message: "You do not have access to this location",
      });
    }

    // 3. Find Cleaners to include (scoped to RBAC-allowed locations)
    const cleanerWhere = {
      company_id: companyIdBigInt,
      role_id: 5, // Cleaner
      deleted_at: null,
    };

    if (cleaner_id && cleaner_id !== "all" && cleaner_id !== "undefined") {
      cleanerWhere.id = BigInt(cleaner_id);
    }

    if (targetLocationId) {
      cleanerWhere.cleaner_assignments_as_cleaner = {
        some: {
          location_id: targetLocationId,
          status: "assigned",
          deleted_at: null,
        },
      };
    } else if (type_id && type_id !== "all" && type_id !== "undefined") {
      cleanerWhere.cleaner_assignments_as_cleaner = {
        some: {
          location_id: { in: allowedLocationIds },
          locations: {
            type_id: BigInt(type_id),
          },
          status: "assigned",
          deleted_at: null,
        },
      };
    } else {
      cleanerWhere.cleaner_assignments_as_cleaner = {
        some: {
          location_id: { in: allowedLocationIds },
          status: "assigned",
          deleted_at: null,
        },
      };
    }

    const cleaners = await prisma.users.findMany({
      where: cleanerWhere,
      select: {
        id: true,
        name: true,
        phone: true,
        cleaner_assignments_as_cleaner: {
          where: {
            location_id: { in: allowedLocationIds },
            status: "assigned",
            deleted_at: null,
          },
          select: {
            locations: {
              select: { id: true, name: true, logo_url: true },
            },
          },
        },
      },
      orderBy: { name: "asc" },
    });

    const cleanerIds = cleaners.map((c) => c.id);

    // 4. Fetch cleaner_review records in the date window (scoped to RBAC-allowed locations)
    const reviewWhere = {
      company_id: companyIdBigInt,
      cleaner_user_id: { in: cleanerIds },
      created_at: {
        gte: startDateObj,
        lte: endDateObj,
      },
    };

    if (targetLocationId) {
      reviewWhere.location_id = targetLocationId;
    } else if (type_id && type_id !== "all" && type_id !== "undefined") {
      reviewWhere.location_id = { in: allowedLocationIds };
      reviewWhere.location = {
        type_id: BigInt(type_id),
      };
    } else {
      reviewWhere.location_id = { in: allowedLocationIds };
    }

    const reviews = await prisma.cleaner_review.findMany({
      where: reviewWhere,
      select: {
        id: true,
        cleaner_user_id: true,
        location_id: true,
        created_at: true,
        score: true,
        status: true,
        location: {
          select: { id: true, name: true, logo_url: true },
        },
      },
      orderBy: { created_at: "asc" },
    });

    // 5. Group reviews by cleaner and date
    // key: `${cleaner_id}_${dateStr}`
    const reviewGroups = {};
    reviews.forEach((rev) => {
      if (!rev.cleaner_user_id || !rev.created_at) return;
      const cId = rev.cleaner_user_id.toString();
      const dStr = new Date(rev.created_at).toISOString().split("T")[0];
      const key = `${cId}_${dStr}`;
      if (!reviewGroups[key]) {
        reviewGroups[key] = [];
      }
      reviewGroups[key].push(rev);
    });

    // 6. Build Daily Attendance Records, Cleaner Summaries, and Matrix Rows
    let allRecords = [];
    const cleanerSummaries = [];
    const matrixRows = [];

    cleaners.forEach((cleaner) => {
      const cId = cleaner.id.toString();
      const assignedLocs = Array.from(
        new Set(
          (cleaner.cleaner_assignments_as_cleaner || [])
            .map((a) => a.locations?.name)
            .filter(Boolean)
        )
      );

      let cleanerPresentDays = 0;
      let cleanerAbsentDays = 0;
      let cleanerTotalLogs = 0;
      const attendanceMatrixMap = {};

      dateList.forEach((dStr) => {
        const key = `${cId}_${dStr}`;
        const dayReviews = reviewGroups[key] || [];
        const isPresent = dayReviews.length > 0;

        let code = "A";
        if (isPresent) {
          code = "P";
          cleanerPresentDays++;
          cleanerTotalLogs += dayReviews.length;
        } else {
          code = "A";
          cleanerAbsentDays++;
        }

        attendanceMatrixMap[dStr] = {
          code, // "P" | "A"
          logs_count: dayReviews.length,
          status: isPresent ? "Present" : "Absent",
        };

        const firstLog = isPresent ? dayReviews[0].created_at : null;
        const lastLog = isPresent
          ? dayReviews[dayReviews.length - 1].created_at
          : null;
        const activeLocs = Array.from(
          new Set(dayReviews.map((r) => r.location?.name).filter(Boolean))
        );

        allRecords.push({
          record_id: key,
          cleaner_id: cId,
          cleaner_name: cleaner.name || "Unknown",
          cleaner_phone: cleaner.phone || "-",
          date: dStr,
          check_in_time: firstLog,
          last_active_time: lastLog,
          assigned_locations: assignedLocs.length > 0 ? assignedLocs : ["Unassigned"],
          active_locations: activeLocs,
          cleaning_logs: dayReviews.length,
          status: isPresent ? "Present" : "Absent",
          code,
        });
      });

      const totalDays = dateList.length;
      const attRate =
        totalDays > 0
          ? ((cleanerPresentDays / totalDays) * 100).toFixed(1)
          : "0.0";

      cleanerSummaries.push({
        cleaner_id: cId,
        cleaner_name: cleaner.name || "Unknown",
        cleaner_phone: cleaner.phone || "-",
        assigned_locations: assignedLocs.length > 0 ? assignedLocs : ["Unassigned"],
        days_present: cleanerPresentDays,
        days_absent: cleanerAbsentDays,
        total_days: totalDays,
        attendance_rate: `${attRate}%`,
        total_cleaning_logs: cleanerTotalLogs,
        avg_daily_cleanings:
          cleanerPresentDays > 0
            ? (cleanerTotalLogs / cleanerPresentDays).toFixed(1)
            : "0.0",
      });

      matrixRows.push({
        sr_no: matrixRows.length + 1,
        cleaner_id: cId,
        cleaner_name: cleaner.name || "Unknown",
        cleaner_phone: cleaner.phone || "-",
        company_name: company?.name || "N/A",
        assigned_locations: assignedLocs.length > 0 ? assignedLocs.join(", ") : "Unassigned",
        days_present: cleanerPresentDays,
        days_absent: cleanerAbsentDays,
        total_days: totalDays,
        attendance_rate: `${attRate}%`,
        attendance_map: attendanceMatrixMap,
        // Backward-compatible aliases:
        employee_name: cleaner.name || "Unknown",
        client_range: company?.name || "N/A",
        site_beat: assignedLocs.length > 0 ? assignedLocs.join(", ") : "Unassigned",
        days_worked: cleanerPresentDays,
      });
    });

    // Filter matrix & records by status if specified
    let filteredMatrix = matrixRows;
    if (status && status !== "all" && status !== "All") {
      const targetStatus = status.toLowerCase();
      allRecords = allRecords.filter(
        (r) => r.status.toLowerCase() === targetStatus
      );
      if (targetStatus === "present") {
        filteredMatrix = matrixRows.filter((r) => r.days_present > 0);
      } else if (targetStatus === "absent") {
        filteredMatrix = matrixRows.filter((r) => r.days_present === 0);
      }
    }

    // Sort by date desc, then cleaner name asc
    allRecords.sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return a.cleaner_name.localeCompare(b.cleaner_name);
    });

    // 7. Aggregate KPI Metrics
    const totalManDays = cleaners.length * dateList.length;
    const totalPresent = cleanerSummaries.reduce(
      (sum, c) => sum + c.days_present,
      0
    );
    const totalAbsent = cleanerSummaries.reduce(
      (sum, c) => sum + c.days_absent,
      0
    );
    const totalCleaningLogs = cleanerSummaries.reduce(
      (sum, c) => sum + c.total_cleaning_logs,
      0
    );
    const overallRate =
      totalManDays > 0
        ? ((totalPresent / totalManDays) * 100).toFixed(1)
        : "0.0";

    const isSingleCleaner =
      (cleaner_id && cleaner_id !== "all" && cleaner_id !== "undefined") ||
      cleaners.length === 1;

    const reportMetadata = {
      organization: company?.name || "N/A",
      organization_logo: company?.logo_url || null,
      report_type: "Attendance Report",
      date_range: {
        start: dateList[0] || start_date || "Beginning",
        end: dateList[dateList.length - 1] || end_date || "Now",
      },
      generated_on: new Date().toISOString(),
      total_cleaners: cleaners.length,
      total_days: dateList.length,
      total_man_days: totalManDays,
      total_present: totalPresent,
      total_absent: totalAbsent,
      overall_attendance_rate: `${overallRate}%`,
      total_cleaning_logs: totalCleaningLogs,
      is_single_cleaner: isSingleCleaner,
      cleaner_name: isSingleCleaner ? cleaners[0]?.name : null,
      cleaner_phone: isSingleCleaner ? cleaners[0]?.phone : null,
      assigned_locations: isSingleCleaner
        ? cleanerSummaries[0]?.assigned_locations
        : null,
    };

    return res.status(200).json({
      status: "success",
      message: "Attendance report generated successfully",
      metadata: serializeBigInt(reportMetadata),
      cleaner_summaries: serializeBigInt(cleanerSummaries),
      date_columns: serializeBigInt(dateColumns),
      matrix: serializeBigInt(filteredMatrix),
      data: serializeBigInt(allRecords),
      count: allRecords.length,
    });
  } catch (error) {
    console.error("Error generating attendance report:", error);
    return res.status(500).json({
      status: "error",
      message: "Failed to generate attendance report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getNotCleanedWashroomsReport = async (req, res) => {
  try {
    const { company_id, start_date, end_date, type_id, location_id } = req.query;
    const user = req.user;

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "washroom_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    if (location_id && location_id !== "undefined") {
      locationWhereClause.id = BigInt(location_id);
    }

    if (type_id && type_id !== "undefined") {
      locationWhereClause.type_id = BigInt(type_id);
    }

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        state: true,
        location_types: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const todayStr = new Date().toISOString().split("T")[0];
    const effectiveStart = start_date || todayStr;
    const effectiveEnd = end_date || todayStr;

    let startDateTime = new Date(effectiveStart);
    let endDateTime = new Date(effectiveEnd);
    if (startDateTime > endDateTime) {
      [startDateTime, endDateTime] = [endDateTime, startDateTime];
    }
    startDateTime.setUTCHours(0, 0, 0, 0);
    endDateTime.setUTCHours(23, 59, 59, 999);

    if (allowedLocations.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations accessible to your role",
        data: [],
        count: 0,
        metadata: {
          report_type: "Not Cleaned Washrooms Report",
          dynamic_report_name: "Not Cleaned Washrooms Report",
          organization: company.name,
      organization_logo: company.logo_url || null,
          total_washrooms: 0,
          cleaned_washrooms: 0,
          not_cleaned_count: 0,
          coverage_percentage: 0,
          date_range: { start: effectiveStart, end: effectiveEnd },
          generated_on: new Date().toISOString(),
        },
      });
    }

    const allowedLocationIds = allowedLocations.map((l) => l.id);

    // Find locations that had at least 1 cleaning in the selected period
    const cleanedInPeriod = await prisma.cleaner_review.findMany({
      where: {
        company_id: BigInt(company_id),
        location_id: { in: allowedLocationIds },
        created_at: {
          gte: startDateTime,
          lte: endDateTime,
        },
      },
      select: { location_id: true },
      distinct: ["location_id"],
    });

    const cleanedIdSet = new Set(
      cleanedInPeriod.map((r) => r.location_id?.toString()).filter(Boolean),
    );

    const notCleanedLocations = allowedLocations.filter(
      (loc) => !cleanedIdSet.has(loc.id.toString()),
    );

    const notCleanedIds = notCleanedLocations.map((l) => l.id);

    // Fetch assigned cleaners and last historical cleaning for not-cleaned washrooms
    const assignedCleanersMap = new Map();
    const lastCleanedMap = new Map();

    if (notCleanedIds.length > 0) {
      const [assignments, historicalReviews] = await Promise.all([
        prisma.cleaner_assignments.findMany({
          where: {
            location_id: { in: notCleanedIds },
            status: "assigned",
            deleted_at: null,
            role_id: 5,
          },
          select: {
            location_id: true,
            cleaner_user: {
              select: {
                name: true,
                phone: true,
              },
            },
          },
        }),
        prisma.cleaner_review.findMany({
          where: {
            company_id: BigInt(company_id),
            location_id: { in: notCleanedIds },
            created_at: {
              lte: endDateTime,
            },
          },
          select: {
            location_id: true,
            created_at: true,
          },
          orderBy: { created_at: "desc" },
        }),
      ]);

      assignments.forEach((a) => {
        const locId = a.location_id?.toString();
        if (!locId || !a.cleaner_user?.name) return;
        if (!assignedCleanersMap.has(locId)) {
          assignedCleanersMap.set(locId, []);
        }
        assignedCleanersMap.get(locId).push({
          name: a.cleaner_user.name,
          phone: a.cleaner_user.phone || null,
        });
      });

      historicalReviews.forEach((r) => {
        const locId = r.location_id?.toString();
        if (locId && !lastCleanedMap.has(locId)) {
          lastCleanedMap.set(locId, r.created_at);
        }
      });
    }

    const nowMs = Date.now();
    const rows = notCleanedLocations
      .map((loc) => {
        const locId = loc.id.toString();
        const assigned = assignedCleanersMap.get(locId) || [];
        const uniqueNames = [...new Set(assigned.map((c) => c.name))];
        const uniquePhones = [
          ...new Set(assigned.map((c) => c.phone).filter(Boolean)),
        ];
        const lastCleanedOn = lastCleanedMap.get(locId) || null;
        const daysSinceCleaned = lastCleanedOn
          ? Math.max(
              0,
              Math.floor((nowMs - new Date(lastCleanedOn).getTime()) / 86400000),
            )
          : null;

        return {
          id: locId,
          name: loc.name || "Unknown",
          zone: loc.location_types?.name || "N/A",
          address: loc.address || "N/A",
          city: loc.city || "N/A",
          assigned_cleaners:
            uniqueNames.length > 0 ? uniqueNames.join(", ") : "Unassigned",
          cleaner_phones:
            uniquePhones.length > 0 ? uniquePhones.join(", ") : "N/A",
          last_cleaned_on: lastCleanedOn,
          days_since_cleaned: daysSinceCleaned,
          status: "not_cleaned",
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const totalWashrooms = allowedLocations.length;
    const notCleanedCount = rows.length;
    const cleanedCount = totalWashrooms - notCleanedCount;
    const coveragePercentage =
      totalWashrooms > 0
        ? parseFloat(((cleanedCount / totalWashrooms) * 100).toFixed(1))
        : 0;

    return res.status(200).json({
      status: "success",
      message: "Not cleaned washrooms report generated successfully",
      data: serializeBigInt(rows),
      count: rows.length,
      metadata: {
        report_type: "Not Cleaned Washrooms Report",
        dynamic_report_name: "Not Cleaned Washrooms Report",
        organization: company.name,
      organization_logo: company.logo_url || null,
        total_washrooms: totalWashrooms,
        cleaned_washrooms: cleanedCount,
        not_cleaned_count: notCleanedCount,
        coverage_percentage: coveragePercentage,
        date_range: {
          start: effectiveStart,
          end: effectiveEnd,
        },
        generated_on: new Date().toISOString(),
        user_role_id: user?.role_id,
      },
    });
  } catch (error) {
    console.error("Error generating not cleaned washrooms report:", error);
    return res.status(500).json({
      status: "error",
      message: "Failed to generate not cleaned washrooms report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

export const getSlaThresholdBreachReport = async (req, res) => {
  try {
    const {
      company_id,
      start_date,
      end_date,
      type_id,
      location_id,
      cleaner_id,
    } = req.query;
    const user = req.user;

    if (!company_id) {
      return res.status(400).json({
        status: "error",
        message: "company_id is required",
      });
    }

    const company = await prisma.companies.findUnique({
      where: { id: BigInt(company_id) },
      select: { name: true, logo_url: true },
    });

    if (!company) {
      return res.status(404).json({
        status: "error",
        message: "Company not found",
      });
    }

    const companySla = await getCompanySLAConfiguration(company_id);
    const companyThreshold = Number(
      companySla?.configuration?.threshold_score ?? 7.5,
    );

    const locationWhereClause = {
      company_id: BigInt(company_id),
      status: true,
      deleted_at: null,
    };

    const roleFilter = await RBACFilterService.getLocationFilter(
      user,
      "washroom_report",
    );
    Object.assign(locationWhereClause, roleFilter);

    if (location_id && location_id !== "undefined") {
      locationWhereClause.id = BigInt(location_id);
    }

    if (type_id && type_id !== "undefined") {
      locationWhereClause.type_id = BigInt(type_id);
    }

    const allowedLocations = await prisma.locations.findMany({
      where: locationWhereClause,
      select: {
        id: true,
        name: true,
        sla_config: true,
        location_types: { select: { name: true } },
      },
    });

    const todayStr = new Date().toISOString().split("T")[0];
    const effectiveStart = start_date || todayStr;
    const effectiveEnd = end_date || todayStr;

    let startDateTime = new Date(effectiveStart);
    let endDateTime = new Date(effectiveEnd);
    if (startDateTime > endDateTime) {
      [startDateTime, endDateTime] = [endDateTime, startDateTime];
    }
    startDateTime.setUTCHours(0, 0, 0, 0);
    endDateTime.setUTCHours(23, 59, 59, 999);

    if (allowedLocations.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "No locations accessible to your role",
        data: [],
        count: 0,
        metadata: {
          report_type: "SLA Threshold Breach Report",
          dynamic_report_name: "SLA Threshold Breach Report",
          organization: company.name,
      organization_logo: company.logo_url || null,
          company_threshold: companyThreshold,
          total_reviews_evaluated: 0,
          total_breaches: 0,
          breach_rate: 0,
          avg_breach_score: 0,
          affected_washrooms: 0,
          date_range: { start: effectiveStart, end: effectiveEnd },
          generated_on: new Date().toISOString(),
        },
      });
    }

    // Build effective threshold map per location
    const locationThresholdMap = new Map();
    allowedLocations.forEach((loc) => {
      const cfg =
        loc.sla_config && typeof loc.sla_config === "object"
          ? loc.sla_config
          : null;
      const isOverrideActive =
        cfg && (cfg.enabled === true || cfg.is_active === true);
      const effectiveThreshold = isOverrideActive
        ? Number(cfg.threshold_score ?? cfg.threshold ?? companyThreshold)
        : companyThreshold;
      locationThresholdMap.set(loc.id.toString(), effectiveThreshold);
    });

    const reviews = await prisma.cleaner_review.findMany({
      where: {
        company_id: BigInt(company_id),
        location_id: { in: allowedLocations.map((l) => l.id) },
        ...(cleaner_id &&
          cleaner_id !== "undefined" && {
            cleaner_user_id: BigInt(cleaner_id),
          }),
        created_at: {
          gte: startDateTime,
          lte: endDateTime,
        },
      },
      select: {
        id: true,
        location_id: true,
        score: true,
        status: true,
        attempt_no: true,
        created_at: true,
        location: {
          select: {
            name: true,
            location_types: { select: { name: true } },
          },
        },
        cleaner_user: {
          select: {
            name: true,
            phone: true,
          },
        },
      },
      orderBy: { created_at: "desc" },
    });

    const evaluatedReviews = reviews.filter(
      (r) => r.score !== null && r.score !== undefined,
    );

    const breaches = [];
    const affectedLocSet = new Set();

    evaluatedReviews.forEach((r) => {
      const locId = r.location_id?.toString();
      const threshold = locationThresholdMap.get(locId) ?? companyThreshold;
      const numScore = Number(r.score);

      if (numScore < threshold) {
        if (locId) affectedLocSet.add(locId);
        breaches.push({
          id: r.id.toString(),
          location_id: locId,
          washroom_name: r.location?.name || "Unknown",
          zone: r.location?.location_types?.name || "N/A",
          cleaner_name: r.cleaner_user?.name || "N/A",
          cleaner_phone: r.cleaner_user?.phone || "N/A",
          score: parseFloat(numScore.toFixed(2)),
          threshold: parseFloat(threshold.toFixed(2)),
          breach_gap: parseFloat((threshold - numScore).toFixed(2)),
          attempt_no: r.attempt_no || 1,
          status: r.status || "completed",
          reviewed_at: r.created_at,
        });
      }
    });

    const totalEvaluated = evaluatedReviews.length;
    const totalBreaches = breaches.length;
    const breachRate =
      totalEvaluated > 0
        ? parseFloat(((totalBreaches / totalEvaluated) * 100).toFixed(1))
        : 0;
    const avgBreachScore =
      totalBreaches > 0
        ? parseFloat(
            (
              breaches.reduce((sum, b) => sum + b.score, 0) / totalBreaches
            ).toFixed(2),
          )
        : 0;

    return res.status(200).json({
      status: "success",
      message: "SLA threshold breach report generated successfully",
      data: serializeBigInt(breaches),
      count: breaches.length,
      metadata: {
        report_type: "SLA Threshold Breach Report",
        dynamic_report_name: "SLA Threshold Breach Report",
        organization: company.name,
      organization_logo: company.logo_url || null,
        company_threshold: companyThreshold,
        total_reviews_evaluated: totalEvaluated,
        total_breaches: totalBreaches,
        breach_rate: breachRate,
        avg_breach_score: avgBreachScore,
        affected_washrooms: affectedLocSet.size,
        date_range: {
          start: effectiveStart,
          end: effectiveEnd,
        },
        generated_on: new Date().toISOString(),
        user_role_id: user?.role_id,
      },
    });
  } catch (error) {
    console.error("Error generating SLA threshold breach report:", error);
    return res.status(500).json({
      status: "error",
      message: "Failed to generate SLA threshold breach report",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};


