import crypto from "crypto";
import prisma from "../config/prismaClient.mjs";
import db from "../db.js";
import qrcode from "qrcode";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
import { ZipArchive } from "archiver";
// import RBACFilterService from "../services/rbacFilterService.js";
import RBACFilterService from "../utils/rbacFilterService.js";
import {
  ROLE_IDS,
  enforceEntityLimit,
  enforceAssignmentLimits,
  syncCompanyLimitCache,
} from "../services/systemLimitService.js";

// export const getAllToilets = async (req, res) => {
//   // console.log("get all toilets");
//   try {
//     // STEP 1: Get user from JWT (already set by verifyToken middleware)
//     const user = req.user;
//     if (!user) {
//       return res.status(401).json({ message: "Unauthorized" });
//     }

//     // console.log("User from JWT:", user);  // { id, role_id, company_id, email }

//     const { company_id, type_id, include_unavailable } = req.query;

//     // STEP 2: Build base where clause from query params
//     const whereClause = {};

//     // STEP 3: Get role-based filter (automatic based on user's role)
//     const roleFilter = await RBACFilterService.getLocationFilter(user);

//     // console.log(roleFilter, "filters data")
//     // STEP 4: Merge role filter into where clause
//     Object.assign(whereClause, roleFilter);

//     // STEP 5: Add company filter (only if super admin overrides, otherwise use role filter)
//     if (user.role_id === 1 && company_id) {
//       // console.log('inside user role id')
//       // Super admin can override company filter
//       whereClause.company_id = BigInt(company_id);
//     } else if (user.role_id === 2 && company_id) {
//       whereClause.company_id = BigInt(company_id);
//     }
//     // else if (!roleFilter.company_id && user.company_id) {
//     //   // If role filter doesn't set company, add user's company
//     //   whereClause.company_id = user.company_id;
//     // }
//     else {
//       whereClause.company_id = company_id;
//     }

//     // console.log(whereClause, "where clause")

//     // STEP 6: Add type filter from query
//     if (type_id) {
//       whereClause.type_id = BigInt(type_id);
//     }

//     // STEP 7: Add status filter
//     if (include_unavailable !== "true") {
//       whereClause.OR = [{ status: true }, { status: null }];
//     }

//     // console.log("Final where clause:", whereClause);

//     const today = new Date();
//     const startOfDay = new Date(
//       today.getFullYear(),
//       today.getMonth(),
//       today.getDate(),
//       0,
//       0,
//       0,
//       0,
//     );
//     const endOfDay = new Date(
//       today.getFullYear(),
//       today.getMonth(),
//       today.getDate(),
//       23,
//       59,
//       59,
//       999,
//     );

//     // STEP 8: Query database with merged filters
//     const allLocations = await prisma.locations.findMany({
//       where: Object.keys(whereClause).length ? whereClause : undefined,
//       include: {
//         hygiene_scores: {
//           where: {
//             created_at: {
//               gte: startOfDay,
//               lte: endOfDay,
//             },
//           },
//           select: {
//             score: true,
//             created_at: true,
//           },
//           orderBy: {
//             created_at: "desc",
//           },
//           take: 1, // Get only the most recent score from today
//         },
//         cleaner_reviews: {
//           select: {
//             score: true,
//           },
//         },
//         location_types: {
//           select: {
//             id: true,
//             name: true,
//           },
//         },
//         facility_companies: {
//           select: {
//             id: true,
//             name: true,
//           },
//         },

//         cleaner_assignments: {
//           where: {
//             deleted_at: null,
//             cleaner_user: {
//               role_id: 5, // Only cleaners
//             },
//           },
//           select: {
//             id: true,
//             status: true,
//             assigned_on: true,
//             cleaner_user: {
//               select: {
//                 id: true,
//                 name: true,
//                 email: true,
//                 phone: true,
//               },
//             },
//           },
//           orderBy: {
//             assigned_on: "desc",
//           },
//         },
//       },
//       orderBy: {
//         created_at: "desc",
//       },
//       // take: 4
//     });

//     // console.log("Fetched locations count:", allLocations);
//     // console.dir(allLocations[3], { depth: null });

//     // console.dir("all locations", { depth: null });
//     // STEP 9: Format response (SAME as before)

//     const result = allLocations.map((loc) => {
//       const hygieneScores = loc.cleaner_reviews.map((hs) => Number(hs.score));
//       const ratingCount = hygieneScores.length;

//       let averageRating = null;
//       if (ratingCount > 0) {
//         const sumOfScores = hygieneScores.reduce(
//           (sum, score) => sum + score,
//           0,
//         );
//         averageRating = sumOfScores / ratingCount;
//       }

//       const currentScore =
//         loc.hygiene_scores.length > 0
//           ? Number(loc.hygiene_scores[0].score)
//           : null;

//       //   const hygieneScores = loc.hygiene_scores.map(hs => Number(hs.score));
//       // const ratingCount = hygieneScores.length;

//       // let averageRating = null;
//       // if (ratingCount > 0) {
//       //   const sumOfScores = hygieneScores.reduce((sum, score) => sum + score, 0);
//       //   averageRating = sumOfScores / ratingCount;
//       // }

//       // return {
//       //   ...loc,
//       //   id: loc.id.toString(),
//       //   parent_id: loc.parent_id?.toString() || null,
//       //   company_id: loc.company_id?.toString() || null,
//       //   type_id: loc.type_id?.toString() || null,
//       //   facility_company_id: loc?.facility_company_id?.toString() || null,
//       //   images: loc.images || [],
//       //   averageRating: averageRating ? parseFloat(averageRating.toFixed(2)) : null,
//       //   ratingCount,
//       //   hygiene_scores: undefined,
//       //   location_types: {
//       //     ...loc.location_types,
//       //     id: loc?.location_types?.toString()
//       //   }
//       // };

//       return {
//         ...loc,
//         id: loc.id.toString(),
//         parent_id: loc.parent_id?.toString() || null,
//         company_id: loc.company_id?.toString() || null,
//         type_id: loc.type_id?.toString() || null,
//         facility_company_id: loc?.facility_company_id?.toString() || null,
//         images: loc.images || [],
//         averageRating: averageRating
//           ? parseFloat(averageRating.toFixed(2))
//           : null,
//         ratingCount,
//         currentScore: currentScore,
//         hygiene_scores: undefined,
//         location_types: {
//           ...loc.location_types,
//           id: loc?.location_types?.id?.toString(),
//         },
//         facility_companies: loc.facility_companies
//           ? {
//             ...loc.facility_companies,
//             id: loc.facility_companies.id.toString(),
//           }
//           : null,
//         cleaner_assignments: loc.cleaner_assignments.map((assignment) => ({
//           ...assignment,
//           id: assignment.id.toString(),
//           cleaner_user: {
//             ...assignment.cleaner_user,
//             id: assignment.cleaner_user.id.toString(),
//           },
//         })),
//       };
//     });

//     // console.log(" Get all Result count:", result.length);
//     res.json(result); // ← Response format unchanged
//   } catch (err) {
//     console.error(err);
//     res.status(500).send("Error fetching toilet locations");
//   }
// };

const validateAndFormatSchedule = (scheduleInput) => {
  if (!scheduleInput) return null;

  let schedule = scheduleInput;

  // If coming as string (multipart form-data case)
  if (typeof scheduleInput === "string") {
    try {
      schedule = JSON.parse(scheduleInput);
    } catch (err) {
      throw new Error("Invalid schedule JSON format");
    }
  }

  if (!schedule.mode) {
    throw new Error("Schedule mode is required");
  }

  // ✅ 24 HOURS
  if (schedule.mode === "TWENTY_FOUR_HOURS") {
    return {
      mode: "TWENTY_FOUR_HOURS",
    };
  }

  // ✅ FIXED HOURS
  if (schedule.mode === "FIXED_HOURS") {
    if (!schedule.opens_at || !schedule.closes_at) {
      throw new Error("opens_at and closes_at are required for FIXED_HOURS");
    }

    return {
      mode: "FIXED_HOURS",
      opens_at: schedule.opens_at,
      closes_at: schedule.closes_at,
      overnight: schedule.overnight || false,
    };
  }

  // ✅ DAY WISE
  if (schedule.mode === "DAY_WISE") {
    if (!schedule.days || typeof schedule.days !== "object") {
      throw new Error("Days object required for DAY_WISE schedule");
    }

    const validDays = [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ];

    const formattedDays = {};

    for (const day of validDays) {
      const dayData = schedule.days[day];

      if (!dayData || dayData.open === false) {
        formattedDays[day] = {
          open: false,
          opens_at: "",
          closes_at: "",
          overnight: false,
        };
      } else {
        if (!dayData.opens_at || !dayData.closes_at) {
          throw new Error(`${day} must have opens_at and closes_at`);
        }

        formattedDays[day] = {
          open: true,
          opens_at: dayData.opens_at,
          closes_at: dayData.closes_at,
          overnight: dayData.overnight || false,
        };
      }
    }

    return {
      mode: "DAY_WISE",
      days: formattedDays,
    };
  }

  throw new Error("Invalid schedule mode");
};

// const validateAndFormatSchedule = (scheduleInput) => {
//   if (!scheduleInput) return null;

//   let schedule = scheduleInput;

//   // If coming as string (multipart form-data case)
//   if (typeof scheduleInput === "string") {
//     try {
//       schedule = JSON.parse(scheduleInput);
//     } catch (err) {
//       throw new Error("Invalid schedule JSON format");
//     }
//   }

//   if (!schedule.type) {
//     throw new Error("Schedule type is required");
//   }

//   // ✅ 24 HOURS
//   if (schedule.type === "24H") {
//     return { type: "24H" };
//   }

//   // ✅ FIXED HOURS
//   if (schedule.type === "FIXED") {
//     if (!schedule.openTime || !schedule.closeTime) {
//       throw new Error("openTime and closeTime are required for FIXED schedule");
//     }

//     return {
//       type: "FIXED",
//       openTime: schedule.openTime,
//       closeTime: schedule.closeTime,
//     };
//   }

//   // ✅ DAY WISE
//   if (schedule.type === "DAY_WISE") {
//     if (!schedule.days || typeof schedule.days !== "object") {
//       throw new Error("Days object required for DAY_WISE schedule");
//     }

//     const validDays = [
//       "monday",
//       "tuesday",
//       "wednesday",
//       "thursday",
//       "friday",
//       "saturday",
//       "sunday",
//     ];

//     const formattedDays = {};

//     for (const day of validDays) {
//       const dayData = schedule.days[day];

//       if (!dayData || dayData.enabled === false) {
//         formattedDays[day] = { enabled: false };
//       } else {
//         if (!dayData.openTime || !dayData.closeTime) {
//           throw new Error(`${day} must have openTime and closeTime`);
//         }

//         formattedDays[day] = {
//           enabled: true,
//           openTime: dayData.openTime,
//           closeTime: dayData.closeTime,
//         };
//       }
//     }

//     return {
//       type: "DAY_WISE",
//       days: formattedDays,
//     };
//   }

//   throw new Error("Invalid schedule type");
// };

// export const getAllToilets = async (req, res) => {
//   // console.log("get all toilets");
//   try {
//     const user = req.user;
//     if (!user) {
//       return res.status(401).json({ message: "Unauthorized" });
//     }

//     // --- NEW: EXTRACT PAGINATION PARAMS ---
//     const page = parseInt(req.query.page) || 1;
//     const limit = parseInt(req.query.limit) || 15;
//     const skip = (page - 1) * limit;
//     // --------------------------------------

//     const { company_id, type_id, include_unavailable } = req.query;

//     const whereClause = {};
//     const roleFilter = await RBACFilterService.getLocationFilter(user);

//     Object.assign(whereClause, roleFilter);

//     if (user.role_id === 1 && company_id) {
//       whereClause.company_id = BigInt(company_id);
//     } else if (user.role_id === 2 && company_id) {
//       whereClause.company_id = BigInt(company_id);
//     } else {
//       whereClause.company_id = company_id;
//     }

//     if (type_id) {
//       whereClause.type_id = BigInt(type_id);
//     }

//     if (include_unavailable !== "true") {
//       whereClause.OR = [{ status: true }, { status: null }];
//     }

//     // --- YOUR EXACT ORIGINAL DATE LOGIC ---
//     const today = new Date();
//     const startOfDay = new Date(
//       today.getFullYear(),
//       today.getMonth(),
//       today.getDate(),
//       0,
//       0,
//       0,
//       0,
//     );
//     const endOfDay = new Date(
//       today.getFullYear(),
//       today.getMonth(),
//       today.getDate(),
//       23,
//       59,
//       59,
//       999,
//     );
//     // --------------------------------------

//     // --- NEW: GET TOTAL COUNT BEFORE FETCHING DATA ---
//     const totalRecords = await prisma.locations.count({
//       where: Object.keys(whereClause).length ? whereClause : undefined,
//     });
//     // -------------------------------------------------

//     const allLocations = await prisma.locations.findMany({
//       where: Object.keys(whereClause).length ? whereClause : undefined,

//       // --- NEW: ADD SKIP AND TAKE TO PRISMA QUERY ---
//       skip: skip,
//       take: limit,
//       // ----------------------------------------------

//       include: {
//         hygiene_scores: {
//           where: {
//             created_at: {
//               gte: startOfDay,
//               lte: endOfDay,
//             },
//           },
//           select: {
//             score: true,
//             created_at: true,
//           },
//           orderBy: {
//             created_at: "desc",
//           },
//           take: 1,
//         },
//         cleaner_reviews: {
//           select: {
//             score: true,
//           },
//         },
//         location_types: {
//           select: {
//             id: true,
//             name: true,
//           },
//         },
//         facility_companies: {
//           select: {
//             id: true,
//             name: true,
//           },
//         },

//         cleaner_assignments: {
//           where: {
//             deleted_at: null,
//             cleaner_user: {
//               role_id: 5, // Only cleaners
//             },
//           },
//           select: {
//             id: true,
//             status: true,
//             assigned_on: true,
//             cleaner_user: {
//               select: {
//                 id: true,
//                 name: true,
//                 email: true,
//                 phone: true,
//               },
//             },
//           },
//           orderBy: {
//             assigned_on: "desc",
//           },
//         },
//       },
//       orderBy: {
//         created_at: "desc",
//       },
//     });

//     // --- YOUR EXACT ORIGINAL MAPPING LOGIC ---
//     const result = allLocations.map((loc) => {
//       const hygieneScores = loc.cleaner_reviews.map((hs) => Number(hs.score));
//       const ratingCount = hygieneScores.length;

//       let averageRating = null;
//       if (ratingCount > 0) {
//         const sumOfScores = hygieneScores.reduce(
//           (sum, score) => sum + score,
//           0,
//         );
//         averageRating = sumOfScores / ratingCount;
//       }

//       const currentScore =
//         loc.hygiene_scores.length > 0
//           ? Number(loc.hygiene_scores[0].score)
//           : null;

//       return {
//         ...loc,
//         id: loc.id.toString(),
//         parent_id: loc.parent_id?.toString() || null,
//         company_id: loc.company_id?.toString() || null,
//         type_id: loc.type_id?.toString() || null,
//         facility_company_id: loc?.facility_company_id?.toString() || null,
//         images: loc.images || [],
//         averageRating: averageRating
//           ? parseFloat(averageRating.toFixed(2))
//           : null,
//         ratingCount,
//         currentScore: currentScore,
//         hygiene_scores: undefined,
//         location_types: {
//           ...loc.location_types,
//           id: loc?.location_types?.id?.toString(),
//         },
//         facility_companies: loc.facility_companies
//           ? {
//             ...loc.facility_companies,
//             id: loc.facility_companies.id.toString(),
//           }
//           : null,
//         cleaner_assignments: loc.cleaner_assignments.map((assignment) => ({
//           ...assignment,
//           id: assignment.id.toString(),
//           cleaner_user: {
//             ...assignment.cleaner_user,
//             id: assignment.cleaner_user.id.toString(),
//           },
//         })),
//       };
//     });
//     // -----------------------------------------

//     // --- NEW: RETURN BOTH DATA AND PAGINATION METADATA ---
//     res.json({
//       data: result,
//       pagination: {
//         total: totalRecords,
//         page: page,
//         limit: limit,
//         last_page: Math.ceil(totalRecords / limit) || 1
//       }
//     });
//     // -----------------------------------------------------

//   } catch (err) {
//     console.error(err);
//     res.status(500).send("Error fetching toilet locations");
//   }
// };

export const getMapToilets = async (req, res) => {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ message: "Unauthorized" });

    const { company_id, type_id } = req.query;
    const whereClause = await RBACFilterService.getLocationFilter(user);

    // Apply filters
    if (company_id) whereClause.company_id = BigInt(company_id);
    if (type_id) whereClause.type_id = BigInt(type_id);
    whereClause.deleted_at = null;
    whereClause.OR = [{ status: true }, { status: null }];

    // Highly optimized query - ONLY selecting fields needed for the Map/Popup
    const locations = await prisma.locations.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        latitude: true,
        longitude: true,
        images: true,
        options: true, // Assuming this contains amenities like isPaid, is24Hours, etc.
        cleaner_reviews: { select: { score: true } }, // Used for average rating
        created_at: true,
      },
    });

    // Minimal transformation for speed
    const result = locations.map((loc) => {
      const scores = loc.cleaner_reviews.map((r) => Number(r.score));
      const avg =
        scores.length > 0
          ? scores.reduce((a, b) => a + b, 0) / scores.length
          : 0;

      return {
        id: loc.id.toString(),
        name: loc.name,
        latitude: loc.latitude,
        longitude: loc.longitude,
        images: loc.images || [],
        options: loc.options || {},
        averageRating: parseFloat(avg.toFixed(1)),
        ratingCount: scores.length,
        created_at: loc.created_at,
      };
    });

    res.status(200).json(result);
  } catch (err) {
    console.error("Map fetch error:", err);
    res.status(500).send("Error fetching map data");
  }
};

// export const getAllToilets = async (req, res) => {
//   try {
//     const user = req.user;
//     if (!user) {
//       return res.status(401).json({ message: "Unauthorized" });
//     }

//     const page = parseInt(req.query.page) || 1;
//     const limit = parseInt(req.query.limit) || 15;
//     const skip = (page - 1) * limit;

//     const { company_id, type_id, include_unavailable } = req.query;

//     const whereClause = {};
//     const roleFilter = await RBACFilterService.getLocationFilter(user);
//     Object.assign(whereClause, roleFilter);

//     if (user.role_id === 1 && company_id) {
//       whereClause.company_id = BigInt(company_id);
//     } else if (user.role_id === 2 && company_id) {
//       whereClause.company_id = BigInt(company_id);
//     } else {
//       whereClause.company_id = company_id;
//     }

//     if (type_id) {
//       whereClause.type_id = BigInt(type_id);
//     }

//     if (include_unavailable !== "true") {
//       whereClause.OR = [{ status: true }, { status: null }];
//     }

//     whereClause.deleted_at = null;

//     const today = new Date();
//     const startOfDay = new Date(
//       today.getFullYear(),
//       today.getMonth(),
//       today.getDate(),
//       0,
//       0,
//       0,
//       0,
//     );
//     const endOfDay = new Date(
//       today.getFullYear(),
//       today.getMonth(),
//       today.getDate(),
//       23,
//       59,
//       59,
//       999,
//     );

//     const totalRecords = await prisma.locations.count({
//       where: Object.keys(whereClause).length ? whereClause : undefined,
//     });

//     // --- HIGHLY OPTIMIZED PRISMA QUERY ---
//     const allLocations = await prisma.locations.findMany({
//       where: Object.keys(whereClause).length ? whereClause : undefined,
//       skip: skip,
//       take: limit,

//       // Use 'select' instead of 'include' to strip out heavy unused columns
//       select: {
//         id: true,
//         name: true,
//         created_at: true,
//         status: true,
//         latitude: true, // Needed for map button
//         longitude: true, // Needed for map button
//         type_id: true, // Needed for frontend filtering
//         facility_company_id: true, // Needed for frontend filtering

//         location_types: {
//           select: { id: true, name: true },
//         },
//         facility_companies: {
//           select: { id: true, name: true },
//         },
//         cleaner_reviews: {
//           select: { score: true },
//         },
//         hygiene_scores: {
//           where: {
//             created_at: { gte: startOfDay, lte: endOfDay },
//           },
//           select: { score: true },
//           orderBy: { created_at: "desc" },
//           take: 1,
//         },
//         cleaner_assignments: {
//           where: {
//             deleted_at: null,
//             cleaner_user: { role_id: 5 },
//           },
//           select: {
//             id: true,
//             // Only fetching the name, no need for phone/email on the list page
//             cleaner_user: {
//               select: { id: true, name: true },
//             },
//           },
//           orderBy: { assigned_on: "desc" },
//         },
//       },
//       orderBy: {
//         created_at: "desc",
//       },
//     });

//     // --- LEAN DATA MAPPING ---
//     const result = allLocations.map((loc) => {
//       // Calculate Average Rating
//       const hygieneScores = loc.cleaner_reviews.map((hs) => Number(hs.score));
//       const ratingCount = hygieneScores.length;
//       let averageRating = null;

//       if (ratingCount > 0) {
//         const sumOfScores = hygieneScores.reduce(
//           (sum, score) => sum + score,
//           0,
//         );
//         averageRating = sumOfScores / ratingCount;
//       }

//       // Get Current Score
//       const currentScore =
//         loc.hygiene_scores.length > 0
//           ? Number(loc.hygiene_scores[0].score)
//           : null;

//       // Return only what the UI needs
//       return {
//         id: loc.id.toString(),
//         name: loc.name,
//         created_at: loc.created_at,
//         status: loc.status,
//         latitude: loc.latitude,
//         longitude: loc.longitude,
//         type_id: loc.type_id?.toString() || null,
//         facility_company_id: loc.facility_company_id?.toString() || null,
//         averageRating: averageRating
//           ? parseFloat(averageRating.toFixed(2))
//           : null,
//         currentScore: currentScore,

//         location_types: loc.location_types
//           ? {
//               id: loc.location_types.id.toString(),
//               name: loc.location_types.name,
//             }
//           : null,

//         facility_companies: loc.facility_companies
//           ? {
//               id: loc.facility_companies.id.toString(),
//               name: loc.facility_companies.name,
//             }
//           : null,

//         cleaner_assignments: loc.cleaner_assignments.map((assignment) => ({
//           id: assignment.id.toString(),
//           cleaner_user: assignment.cleaner_user
//             ? {
//                 id: assignment.cleaner_user.id.toString(),
//                 name: assignment.cleaner_user.name,
//               }
//             : null,
//         })),
//       };
//     });

//     res.json({
//       data: result,
//       pagination: {
//         total: totalRecords,
//         page: page,
//         limit: limit,
//         last_page: Math.ceil(totalRecords / limit) || 1,
//       },
//     });
//   } catch (err) {
//     console.error(err);
//     res.status(500).send("Error fetching toilet locations");
//   }
// };

export const getAllToilets = async (req, res) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const isFetchAll =
      req.query.limit === "all" ||
      req.query.all === "true" ||
      parseInt(req.query.limit) >= 1000 ||
      parseInt(req.query.limit) <= 0 ||
      (!req.query.limit && !req.query.page);

    const page = parseInt(req.query.page) || 1;
    const limit = isFetchAll ? undefined : (parseInt(req.query.limit) || 15);
    const skip = isFetchAll ? undefined : (page - 1) * limit;

    const {
      company_id,
      type_id,
      include_unavailable,
      facilityCompanyId,
      facility_company_id,
      search,
      q,
    } = req.query;
    const searchQuery = (search || q || "").trim();

    const whereClause = {};

    // 1. Apply default RBAC filter
    // Note: Ensure your RBACFilterService isn't overriding this for Zonal Admins incorrectly
    const roleFilter = await RBACFilterService.getLocationFilter(user);
    if (roleFilter) {
      Object.assign(whereClause, roleFilter);
    }

    // =======================================================
    // 🔥 2. ZONAL ADMIN HIERARCHY FETCH (Based on type_id) 🔥
    // =======================================================
    if (user.role_id === 6) {
      // A. Find all zones explicitly assigned to this Zonal Admin
      const zonalAssignments = await prisma.cleaner_assignments.findMany({
        where: {
          cleaner_user_id: BigInt(user.id),
          status: "assigned",
          type_id: { not: null },
        },
        select: { type_id: true },
      });

      const assignedZoneIds = zonalAssignments.map((a) => a.type_id);

      // If they are not assigned to any zones, return an empty list immediately
      if (assignedZoneIds.length === 0) {
        return res.json({
          data: [],
          pagination: { total: 0, page, limit, last_page: 1 },
        });
      }

      // B. Find any sub-zones (Level 2) that belong to these assigned zones
      const subZones = await prisma.location_types.findMany({
        where: { parent_id: { in: assignedZoneIds } },
        select: { id: true },
      });

      // C. Combine Level 1 (Assigned) and Level 2 (Sub-zones)
      const allAllowedZoneIds = [
        ...assignedZoneIds,
        ...subZones.map((z) => z.id),
      ];

      // D. Apply to whereClause
      if (type_id) {
        // If frontend requests a specific zone filter, verify they are allowed to see it
        const requestedIdBigInt = BigInt(type_id);
        const isAllowed = allAllowedZoneIds.some(
          (id) => id.toString() === requestedIdBigInt.toString(),
        );

        if (isAllowed) {
          whereClause.type_id = requestedIdBigInt;
        } else {
          // They requested a zone outside their jurisdiction
          return res.json({
            data: [],
            pagination: { total: 0, page, limit, last_page: 1 },
          });
        }
      } else {
        // Show all washrooms matching ALL of their allowed zones
        whereClause.type_id = { in: allAllowedZoneIds };
      }
    } else {
      // For non-Zonal Admins, just apply the standard type_id filter if requested by the frontend
      if (type_id) {
        whereClause.type_id = BigInt(type_id);
      }
    }
    // =======================================================

    // 3. Apply Company & Facility Filters
    if (user.role_id === 1 && company_id) {
      whereClause.company_id = BigInt(company_id);
    } else if (user.role_id === 2 && company_id) {
      whereClause.company_id = BigInt(company_id);
    } else if (company_id) {
      whereClause.company_id = BigInt(company_id);
    }

    const finalFacilityCompanyId = facilityCompanyId || facility_company_id;
    if (finalFacilityCompanyId) {
      whereClause.facility_company_id = BigInt(finalFacilityCompanyId);
    }

    // 4. Apply Status & Search Filters (using AND array to avoid overwriting OR)
    if (!whereClause.AND) {
      whereClause.AND = [];
    } else if (!Array.isArray(whereClause.AND)) {
      whereClause.AND = [whereClause.AND];
    }

    if (include_unavailable !== "true") {
      whereClause.AND.push({
        OR: [{ status: true }, { status: null }],
      });
    }

    if (searchQuery) {
      const isNumeric = /^\d+$/.test(searchQuery);
      const searchOr = [
        { name: { contains: searchQuery, mode: "insensitive" } },
        { code: { contains: searchQuery, mode: "insensitive" } },
      ];
      if (isNumeric) {
        try {
          searchOr.push({ id: BigInt(searchQuery) });
        } catch (_) {}
      }
      whereClause.AND.push({ OR: searchOr });
    }

    if (whereClause.AND.length === 0) {
      delete whereClause.AND;
    }

    whereClause.deleted_at = null;

    const today = new Date();
    const startOfDay = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      0,
      0,
      0,
      0,
    );
    const endOfDay = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      23,
      59,
      59,
      999,
    );

    const totalRecords = await prisma.locations.count({
      where: Object.keys(whereClause).length ? whereClause : undefined,
    });

    // --- HIGHLY OPTIMIZED PRISMA QUERY ---
    const allLocations = await prisma.locations.findMany({
      where: Object.keys(whereClause).length ? whereClause : undefined,
      skip: skip,
      take: limit,
      select: {
        id: true,
        name: true,
        created_at: true,
        status: true,
        latitude: true,
        longitude: true,
        type_id: true,
        code: true,
        facility_company_id: true,
        location_types: {
          select: { id: true, name: true },
        },
        facility_companies: {
          select: { id: true, name: true },
        },
        cleaner_reviews: {
          select: { score: true },
        },
        hygiene_scores: {
          where: {
            created_at: { gte: startOfDay, lte: endOfDay },
          },
          select: { score: true },
          orderBy: { created_at: "desc" },
          take: 1,
        },
        cleaner_assignments: {
          where: {
            deleted_at: null,
            cleaner_user: { role_id: 5 },
          },
          select: {
            id: true,
            cleaner_user: {
              select: { id: true, name: true },
            },
          },
          orderBy: { assigned_on: "desc" },
        },
      },
      orderBy: {
        created_at: "desc",
      },
    });

    // --- LEAN DATA MAPPING ---
    const locationIds = allLocations.map((loc) => loc.id);
    const lastCleanedRows =
      locationIds.length > 0
        ? await prisma.cleaner_review.groupBy({
            by: ["location_id"],
            where: {
              ...(company_id ? { company_id: BigInt(company_id) } : {}),
              status: "completed",
              location_id: { in: locationIds },
            },
            _max: { created_at: true },
          })
        : [];

    const lastCleanedMap = new Map(
      lastCleanedRows
        .filter((r) => r.location_id !== null)
        .map((r) => [r.location_id.toString(), r._max?.created_at || null]),
    );

    const result = allLocations.map((loc) => {
      const hygieneScores = loc.cleaner_reviews.map((hs) => Number(hs.score));
      const ratingCount = hygieneScores.length;
      let averageRating = null;

      if (ratingCount > 0) {
        const sumOfScores = hygieneScores.reduce(
          (sum, score) => sum + score,
          0,
        );
        averageRating = sumOfScores / ratingCount;
      }

      const currentScore =
        loc.hygiene_scores.length > 0
          ? Number(loc.hygiene_scores[0].score)
          : null;

      const lastCleanedAt = lastCleanedMap.get(loc.id.toString()) || null;
      const isCleanedToday = Boolean(
        (lastCleanedAt &&
          new Date(lastCleanedAt) >= startOfDay &&
          new Date(lastCleanedAt) <= endOfDay) ||
          loc.hygiene_scores.length > 0,
      );

      return {
        id: loc.id.toString(),
        name: loc.name,
        code: loc.code,
        created_at: loc.created_at,
        status: loc.status,
        latitude: loc.latitude,
        longitude: loc.longitude,
        type_id: loc.type_id?.toString() || null,
        facility_company_id: loc.facility_company_id?.toString() || null,
        averageRating: averageRating
          ? parseFloat(averageRating.toFixed(2))
          : null,
        currentScore: currentScore,
        last_cleaned_at: lastCleanedAt
          ? new Date(lastCleanedAt).toISOString()
          : null,
        is_cleaned_today: isCleanedToday,
        location_types: loc.location_types
          ? {
              id: loc.location_types.id.toString(),
              name: loc.location_types.name,
            }
          : null,
        facility_companies: loc.facility_companies
          ? {
              id: loc.facility_companies.id.toString(),
              name: loc.facility_companies.name,
            }
          : null,
        cleaner_assignments: loc.cleaner_assignments.map((assignment) => ({
          id: assignment.id.toString(),
          cleaner_user: assignment.cleaner_user
            ? {
                id: assignment.cleaner_user.id.toString(),
                name: assignment.cleaner_user.name,
              }
            : null,
        })),
      };
    });

    res.json({
      data: result,
      pagination: {
        total: totalRecords,
        page: isFetchAll ? 1 : page,
        limit: isFetchAll ? totalRecords : limit,
        last_page: isFetchAll ? 1 : Math.ceil(totalRecords / limit) || 1,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).send("Error fetching toilet locations");
  }
};

export const toggleStatusToilet = async (req, res) => {
  const { id } = req.params;

  try {
    // Fetch toilet
    const toilet = await prisma.locations.findUnique({
      where: { id: BigInt(id) },
    });

    if (!toilet) {
      return res.status(404).json({
        status: "error",
        message: "Toilet not found for this id",
      });
    }

    const currentStatus = toilet.status ?? true;
    const newStatus = !currentStatus;

    const [updatedToilet] = await prisma.$transaction([
      // 1. Update toilet
      prisma.locations.update({
        where: { id: BigInt(id) },
        data: { status: newStatus },
      }),

      // 2. If disabling → make all assignments unassigned
      !newStatus
        ? prisma.cleaner_assignments.updateMany({
            where: {
              location_id: BigInt(id),
              deleted_at: null,
            },
            data: { status: "unassigned" },
          })
        : prisma.cleaner_assignments.findMany(), // dummy
    ]);

    console.log(updatedToilet, "updated toilet");
    return res.status(200).json({
      status: "success",
      message: `Status changed successfully to ${newStatus ? "active" : "disabled"}`,
      data: {
        ...updatedToilet,
        id: updatedToilet.id?.toString(),
        company_id: updatedToilet.company_id?.toString(),
        type_id: updatedToilet.type_id?.toString() ?? null,
        parent_id: updatedToilet.parent_id?.toString() ?? null,
        facility_company_id:
          updatedToilet?.facility_company_id?.toString() ?? null,
      },
    });
  } catch (err) {
    console.error("Error toggling toilet status:", err);
    res.status(500).json({
      status: "error",
      message: "Failed to toggle status",
      error:
        process.env.NODE_ENV === "development"
          ? err.message
          : "Internal server error",
    });
  }
};

export const getToiletById = async (req, res) => {
  console.log("get single toilet");
  try {
    let locId = req.params.id;
    const companyId = req.query.companyId;

    console.log(req.params, companyId, "ids");

    // ✅ CONFIGURATION FLAG - Change this to toggle rating calculation
    const INCLUDE_USER_REVIEWS_IN_RATING = false; // Set to true to include user reviews

    // Build where clause for security
    const whereClause = { id: Number(locId) };

    // Add company_id filter if provided for additional security
    if (companyId) {
      whereClause.company_id = Number(companyId);
    }

    const location = await prisma.locations.findUnique({
      where: whereClause,
      include: {
        hygiene_scores: {
          orderBy: { inspected_at: "desc" },
          select: {
            id: true,
            score: true,
            inspected_at: true,
            created_by: true,
          },
        },
        location_types: {
          select: {
            id: true,
            name: true,
          },
        },
        cleaner_assignments: {
          where: {
            status: {
              in: ["assigned", "active", "ongoing"],
            },
          },
          include: {
            cleaner_user: {
              select: {
                id: true,
                name: true,
                phone: true,
                email: true,
              },
            },
            role: true,
            section_assignments: {
              where: {
                deleted_at: null,
                status: "assigned",
              },
              select: {
                id: true,
                section_name: true,
                status: true,
                assigned_at: true,
              },
            },
          },
          orderBy: { assigned_on: "desc" },
          take: 5,
        },
      },
    });

    // console.log(location, "locationd 3838");
    // console.log('single location', location)
    if (!location) {
      return res.status(404).json({ message: "Toilet not found" });
    }

    // Fetch latest 10 user reviews matching either location_id (QR/Locator) or legacy toilet_id
    const reviewWhere = {
      OR: [
        { location_id: BigInt(locId) },
        { toilet_id: BigInt(locId) },
      ],
    };

    const [reviews, reviewAgg] = await Promise.all([
      prisma.user_review_qr.findMany({
        where: reviewWhere,
        orderBy: { created_at: "desc" },
        take: 10,
      }),
      prisma.user_review_qr.aggregate({
        where: reviewWhere,
        _count: { id: true },
        _avg: { rating: true },
      }),
    ]);

    const intReviews = reviews.map((item) => ({
      ...item,
      id: item.id?.toString() || null,
      toilet_id: item.toilet_id?.toString() || null,
      location_id: item.location_id?.toString() || null,
      company_id: item.company_id?.toString() || null,
    }));

    const userReviewCount = reviewAgg?._count?.id || 0;
    const userReviewAverage =
      reviewAgg?._avg?.rating !== null && reviewAgg?._avg?.rating !== undefined
        ? parseFloat(Number(reviewAgg._avg.rating).toFixed(1))
        : null;

    // console.log(intReviews, "int review")

    // ✅ UPDATED RATING CALCULATION - Same logic as getAllToilets
    const hygieneScores = location.hygiene_scores.map((hs) => Number(hs.score));
    const ratingCount = hygieneScores.length;

    let averageRating = null;

    if (INCLUDE_USER_REVIEWS_IN_RATING) {
      // 📊 OPTION 1: Include both hygiene scores + user reviews
      const userRatings = reviews.map((r) => r.rating).filter(Boolean);
      const allRatings = [...hygieneScores, ...userRatings];
      const totalCount = allRatings.length;

      if (totalCount > 0) {
        const sumOfScores = allRatings.reduce((sum, score) => sum + score, 0);
        averageRating = parseFloat((sumOfScores / totalCount).toFixed(2));
      }

      console.log(
        "Rating calculation: Including user reviews + hygiene scores",
      );
      console.log("Hygiene scores:", hygieneScores);
      console.log("User ratings:", userRatings);
      console.log("Combined average:", averageRating);
    } else {
      // 📊 OPTION 2: Hygiene scores only
      if (ratingCount > 0) {
        const sumOfScores = hygieneScores.reduce(
          (sum, score) => sum + score,
          0,
        );
        averageRating = parseFloat((sumOfScores / ratingCount).toFixed(2));
      }

      console.log("Rating calculation: Hygiene scores only");
      // console.log('Hygiene scores:', hygieneScores);
      // console.log('Average rating:', averageRating);
    }

    // ✅ Serialize all BigInt fields to strings
    // const result = {
    //   ...location,
    //   id: location.id?.toString() || null,
    //   parent_id: location.parent_id?.toString() || null,
    //   company_id: location.company_id?.toString() || null,
    //   type_id: location.type_id?.toString() || null,
    //   facility_company_id: location?.facility_company_id?.toString() || null,
    //   hygiene_scores: location.hygiene_scores.map(score => ({
    //     ...score,
    //     id: score.id?.toString() || null,
    //     created_by: score.created_by?.toString() || null,
    //   })),

    //   cleaner_assignments: location.cleaner_assignments.map(assignment => ({
    //     ...assignment,
    //     id: assignment.id?.toString() || null,
    //     cleaner_user_id: assignment.cleaner_user_id?.toString() || null,
    //     company_id: assignment.company_id?.toString() || null,
    //     type_id: assignment.type_id?.toString() || null,
    //     location_id: assignment.location_id?.toString() || null,
    //     supervisor_id: assignment.supervisor_id?.toString() || null,

    //     cleaner_user: assignment.cleaner_user ? {
    //       ...assignment.cleaner_user,
    //       id: assignment.cleaner_user.id?.toString() || null,
    //     } : null,

    //     supervisor: assignment.supervisor ? {
    //       ...assignment.supervisor,
    //       id: assignment.supervisor.id?.toString() || null,
    //     } : null,
    //   })),

    //   images: location.images || [],
    //   averageRating,
    //   ratingCount,
    //   ReviewData: intReviews,

    //   ratingSource: INCLUDE_USER_REVIEWS_IN_RATING
    //     ? 'hygiene_and_user_reviews'
    //     : 'hygiene_only',
    //   ratingScale: '1-10',

    //   assignedCleaners: location.cleaner_assignments.map(assignment => ({
    //     id: assignment.id?.toString() || null,
    //     name: assignment.name,
    //     status: assignment.status,
    //     assignedOn: assignment.assigned_on,
    //     releasedOn: assignment.released_on,
    //     createdAt: assignment.created_at,
    //     updatedAt: assignment.updated_at,
    //     cleaner: assignment.cleaner_user ? {
    //       id: assignment.cleaner_user.id?.toString() || null,
    //       name: assignment.cleaner_user.name,
    //       phone: assignment.cleaner_user.phone,
    //       email: assignment.cleaner_user.email,
    //     } : null,
    //     supervisor: assignment.supervisor ? {
    //       id: assignment.supervisor.id?.toString() || null,
    //       name: assignment.supervisor.name,
    //       phone: assignment.supervisor.phone,
    //       email: assignment.supervisor.email,
    //     } : null,
    //   }))
    // };

    const result = {
      ...location,
      hygiene_scores: location.hygiene_scores.map((score) => ({ ...score })),
      // cleaner_assignments: location.cleaner_assignments.map(assignment => ({ ...assignment })),
      images: location.images || [],
      averageRating,
      ratingCount,
      ReviewData: intReviews,
      userReviewCount,
      userReviewAverage,
      ratingSource: INCLUDE_USER_REVIEWS_IN_RATING
        ? "hygiene_and_user_reviews"
        : "hygiene_only",
      ratingScale: "1-10",
      assignedCleaners: location.cleaner_assignments.map((assignment) => ({
        id: assignment.id,
        name: assignment.name,
        status: assignment.status,
        assignedOn: assignment.assigned_on,
        releasedOn: assignment.released_on,
        createdAt: assignment.created_at,
        updatedAt: assignment.updated_at,
        cleaner: assignment.cleaner_user
          ? { ...assignment.cleaner_user }
          : null,
        supervisor: assignment.supervisor ? { ...assignment.supervisor } : null,
        section_assignments: assignment.section_assignments || [],
        assigned_section_names:
          assignment.section_assignments &&
          assignment.section_assignments.length > 0
            ? assignment.section_assignments.map((s) => s.section_name)
            : ["ALL"],
      })),
    };

    // Use a custom replacer function in JSON.stringify
    const jsonString = JSON.stringify(result, (key, value) => {
      if (typeof value === "bigint") {
        return value.toString();
      }
      return value;
    });

    res.json(JSON.parse(jsonString));

    // console.log(result, 'result 34');
    // res.json(result);
  } catch (err) {
    console.error("Error in getToiletById:", err);
    res.status(500).json({
      success: false,
      error: "Error fetching toilet by ID",
      details: err.message,
    });
  }
};

export const getSearchToilet = async (req, res) => {
  try {
    const { search, company_id } = req.query;

    if (!search) {
      return res.status(400).json({
        success: false,
        message: "Search query is required",
      });
    }

    // Build where clause for security and search
    const whereClause = {
      name: {
        contains: search,
        mode: "insensitive",
      },
    };

    // Add company filter if provided
    if (company_id) {
      whereClause.company_id = Number(company_id);
    }

    const locations = await prisma.locations.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        latitude: true,
        longitude: true,
        images: true, // ✅ Include images in search results
        created_at: true,
      },
      orderBy: {
        name: "asc",
      },
      take: 20, // Limit results for performance
    });

    // Convert BigInt to string
    const result = locations.map((location) => ({
      ...location,
      id: location.id.toString(),
      images: location.images || [], // ✅ Ensure images is always array
    }));

    res.json(result);
  } catch (err) {
    console.error("Error searching locations:", err);
    res.status(500).json({
      success: false,
      error: "Error searching locations",
    });
  }
};

export const createLocation = async (req, res) => {
  console.log("in create location");

  try {
    const {
      name,
      parent_id,
      type_id,
      latitude,
      longitude,
      options,
      address,
      pincode,
      state,
      city,
      dist,
      status,
      facility_company_id,
      no_of_photos,
      usage_category,
      role_id,
      user_id,
      schedule,
      is_public,
    } = req.body;
    const { companyId } = req.query;

    const roleId = parseInt(role_id, 10) || null;
    const imageUrls = req.uploadedFiles?.images || [];

    if (!name || !type_id) {
      return res.status(400).json({ error: "Name and typeId are required." });
    }

    // Handle options parsing
    let finalOptions = options ?? {};
    if (typeof options === "string") {
      if (options === "[object Object]" || options === "{}" || options === "") {
        finalOptions = {};
      } else {
        try {
          finalOptions = JSON.parse(options);
        } catch (e) {
          finalOptions = {};
        }
      }
    }

    // Handle usage_category parsing
    let finalUsageCategory = null;
    if (usage_category) {
      if (typeof usage_category === "string") {
        try {
          finalUsageCategory = JSON.parse(usage_category);
        } catch (e) {
          finalUsageCategory = null;
        }
      } else {
        finalUsageCategory = usage_category;
      }
    }

    const parsedLatitude =
      latitude && latitude !== "null" ? parseFloat(latitude) : null;
    const parsedLongitude =
      longitude && longitude !== "null" ? parseFloat(longitude) : null;
    const parsedNoOfPhotos =
      no_of_photos !== undefined && no_of_photos !== null && no_of_photos !== ""
        ? parseInt(no_of_photos, 10)
        : null;
    const parsedStatus =
      status !== undefined && status !== null
        ? status === "true" || status === true
        : true;

    let finalSchedule = null;
    if (schedule !== undefined) {
      try {
        finalSchedule = validateAndFormatSchedule(schedule);
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
    }

    const parsedIsPublic =
      is_public !== undefined
        ? is_public === "true" || is_public === true
        : true;

    const generatedLocationCode = `wrm_${crypto.randomBytes(4).toString("hex")}`;
    const generatedQrSectionCodes = buildQrSectionCodes(
      finalUsageCategory,
      generatedLocationCode,
    );

    const locationData = {
      name,
      latitude: parsedLatitude,
      longitude: parsedLongitude,
      metadata: {},
      options: finalOptions,
      usage_category: finalUsageCategory,
      qr_section_codes: generatedQrSectionCodes,
      images: imageUrls,
      address: address || null,
      pincode: pincode || null,
      state: state || null,
      city: city || null,
      dist: dist || null,
      status: parsedStatus,
      no_of_photos: parsedNoOfPhotos || null,
      schedule: finalSchedule,
      is_public: parsedIsPublic,
      code: generatedLocationCode,
    };

    if (type_id)
      locationData.location_types = { connect: { id: BigInt(type_id) } };
    if (companyId)
      locationData.companies = { connect: { id: BigInt(companyId) } };
    if (parent_id)
      locationData.locations = { connect: { id: BigInt(parent_id) } };
    if (facility_company_id)
      locationData.facility_companies = {
        connect: { id: BigInt(facility_company_id) },
      };

    // 🔥 PRISMA TRANSACTION FOR LIMIT CHECK & CREATION 🔥
    const newLocation = await prisma.$transaction(async (tx) => {
      // 1. Atomic Limit Check (advisory lock + live count)
      if (companyId) {
        await enforceEntityLimit(tx, companyId, "MAX_WASHROOMS", 1, "washrooms");
      }

      // 2. Create Location
      const createdLoc = await tx.locations.create({
        data: locationData,
        include: {
          location_types: true,
          companies: true,
          facility_companies: true,
        },
      });

      // 3. Assign Cleaner if required (enforce assignment limits only for Cleaner role_id === 5)
      if (roleId === 8 && roleId !== null && user_id && companyId) {
        const assignedUser = await tx.users.findUnique({
          where: { id: BigInt(user_id) },
          select: { role_id: true },
        });
        if (Number(assignedUser?.role_id) === ROLE_IDS.CLEANER) {
          await enforceAssignmentLimits(tx, companyId, [
            { cleanerUserId: user_id, locationId: createdLoc.id },
          ]);
        }
        await tx.cleaner_assignments.create({
          data: {
            name: createdLoc.name,
            cleaner_user_id: BigInt(user_id),
            company_id: BigInt(companyId),
            type_id: BigInt(type_id),
            location_id: createdLoc.id,
            role_id: roleId,
            status: "assigned",
            assigned_on: new Date(),
          },
        });
      }

      // 4. Best-effort sync of company limit cache
      if (companyId) {
        await syncCompanyLimitCache(tx, companyId, ["MAX_WASHROOMS"]);
      }

      return createdLoc;
    });

    const serializedLocation = {
      ...newLocation,
      id: newLocation.id.toString(),
      parent_id: newLocation.parent_id?.toString() || null,
      type_id: newLocation.type_id?.toString() || null,
      company_id: newLocation.company_id?.toString() || null,
      facility_company_id: newLocation.facility_company_id?.toString() || null,
      images: newLocation.images || [],
      location_types: newLocation.location_types
        ? {
            ...newLocation.location_types,
            id: newLocation.location_types.id.toString(),
            parent_id: newLocation.location_types.parent_id?.toString() || null,
            company_id:
              newLocation.location_types.company_id?.toString() || null,
          }
        : null,
      companies: newLocation.companies
        ? {
            ...newLocation.companies,
            id: newLocation.companies.id.toString(),
          }
        : null,
      facility_companies: newLocation.facility_companies
        ? {
            ...newLocation.facility_companies,
            id: newLocation.facility_companies.id.toString(),
            company_id:
              newLocation.facility_companies.company_id?.toString() || null,
          }
        : null,
    };

    res.status(201).json({
      success: true,
      message: "Location added successfully.",
      data: serializedLocation,
    });
  } catch (err) {
    if (err.code === "LIMIT_REACHED") {
      return res.status(403).json(err.payload);
    }
    console.error("Error creating location:", err);
    res.status(500).json({ error: "Failed to create location." });
  }
};

export const deleteLocationById = async (req, res) => {
  console.log("in delete location");
  try {
    const locationId = req.params.id;
    const companyId = req.query.companyId;

    const whereClause = { id: BigInt(locationId) };
    if (companyId) whereClause.company_id = BigInt(companyId);

    const existingLocation = await prisma.locations.findUnique({
      where: whereClause,
    });

    if (!existingLocation) {
      return res.status(404).json({
        success: false,
        message: "Location not found or access denied",
      });
    }

    // 🔥 PRISMA TRANSACTION FOR DELETE & LIMIT DECREMENT 🔥
    await prisma.$transaction(async (tx) => {
      // 1. Delete assignments
      await tx.cleaner_assignments.deleteMany({
        where: { location_id: BigInt(locationId) },
      });

      // 2. Soft Delete location (Fixed Prisma bug here: delete -> update)
      await tx.locations.update({
        where: whereClause,
        data: { deleted_at: new Date() },
      });

      // 3. Sync System Limit Cache (MAX_WASHROOMS)
      const effectiveCompanyId = companyId || existingLocation.company_id;
      if (effectiveCompanyId) {
        await syncCompanyLimitCache(tx, effectiveCompanyId, ["MAX_WASHROOMS"]);
      }
    });

    res.json({
      success: true,
      message: "Location deleted successfully",
      data: { id: locationId, deleted: true },
    });
  } catch (err) {
    console.error("Error deleting location:", err);
    res.status(500).json({
      success: false,
      error: "Failed to delete location",
      details: err.message,
    });
  }
};

export const updateLocationById = async (req, res) => {
  console.log("in update location");
  try {
    const locationId = req.params.id;
    const companyId = req.query.companyId;
    const updateData = req.body;

    console.log("Updating location:", locationId, "for company:", companyId);
    console.log("Update data received:", updateData);

    // Build where clause for security
    const whereClause = { id: Number(locationId) };

    // Add company_id filter if provided for additional security
    if (companyId) {
      whereClause.company_id = Number(companyId);
    }

    // Check if location exists and belongs to company
    const existingLocation = await prisma.locations.findUnique({
      where: whereClause,
    });

    if (!existingLocation) {
      return res.status(404).json({
        success: false,
        message: "Location not found or access denied",
      });
    }

    //  Get uploaded image URLs from middleware
    const newImageUrls = req.uploadedFiles?.images || [];
    console.log("New images uploaded:", newImageUrls);

    //  Handle image updates
    let finalImages = existingLocation.images || [];

    if (newImageUrls.length > 0) {
      // ✅ NEW: Intercept the cover image flag from the frontend
      if (
        updateData.isNewCoverIncluded === "true" ||
        updateData.isNewCoverIncluded === true
      ) {
        // Extract the very first uploaded image (which the frontend guaranteed is the cover)
        const newCoverUrl = newImageUrls.shift();

        // Construct the array: [New Cover] -> [All Existing Images] -> [New Gallery Images]
        finalImages = [newCoverUrl, ...finalImages, ...newImageUrls];
      } else {
        // Normal behavior: Just append new gallery photos to the end
        finalImages = [...finalImages, ...newImageUrls];
      }
    }
    //  If replace_images is true, replace all images
    if (
      updateData.replace_images === "true" ||
      updateData.replace_images === true
    ) {
      finalImages = newImageUrls;
    }

    const parsedNoOfPhotos =
      updateData.no_of_photos !== undefined &&
      updateData.no_of_photos !== null &&
      updateData.no_of_photos !== ""
        ? parseInt(updateData?.no_of_photos, 10)
        : null;
    //  Handle options properly (same as create)
    let finalOptions = existingLocation.options || {};

    if (updateData.options) {
      if (typeof updateData.options === "string") {
        console.log("Options is string, attempting to parse...");

        if (updateData.options === "[object Object]") {
          console.warn(
            "Received [object Object] string, keeping existing options",
          );
          finalOptions = existingLocation.options || {};
        } else if (updateData.options === "{}" || updateData.options === "") {
          console.log("Options is empty string or {}, using empty object");
          finalOptions = {};
        } else {
          try {
            finalOptions = JSON.parse(updateData.options);
            console.log("Successfully parsed options:", finalOptions);
          } catch (e) {
            console.error(
              "Failed to parse options string:",
              updateData.options,
              e,
            );
            finalOptions = existingLocation.options || {};
          }
        }
      } else if (
        typeof updateData.options === "object" &&
        updateData.options !== null
      ) {
        console.log("Options is already an object:", updateData.options);
        finalOptions = updateData.options;
      }
    }

    // console.log("Final options for update:", finalOptions);

    // ✅ Prepare update data with proper parsing
    // const dataToUpdate = {
    //   name: updateData.name || existingLocation.name,
    //   latitude: updateData.latitude && updateData.latitude !== 'null' ? parseFloat(updateData.latitude) : existingLocation.latitude,
    //   longitude: updateData.longitude && updateData.longitude !== 'null' ? parseFloat(updateData.longitude) : existingLocation.longitude,
    //   options: finalOptions, // ✅ Use processed options
    //   metadata: updateData.metadata || existingLocation.metadata,
    //   images: finalImages, // ✅ Now properly defined
    //   facility_company_id: updateData?.facility_company_id || existingLocation?.facility_company_id,
    //   no_of_photos: parsedNoOfPhotos || existingLocation?.no_of_photos
    // };

    let finalUsageCategory = existingLocation.usage_category || null;

    if (updateData.usage_category !== undefined) {
      if (
        updateData.usage_category === null ||
        updateData.usage_category === ""
      ) {
        console.log("Usage category is null or empty, setting to null");
        finalUsageCategory = null;
      } else if (typeof updateData.usage_category === "string") {
        console.log("Usage category is string, attempting to parse...");

        if (updateData.usage_category === "[object Object]") {
          console.warn(
            "Received [object Object] string, keeping existing usage_category",
          );
          finalUsageCategory = existingLocation.usage_category || null;
        } else if (updateData.usage_category === "{}") {
          console.log("Usage category is empty {}, setting to null");
          finalUsageCategory = null;
        } else {
          try {
            finalUsageCategory = JSON.parse(updateData.usage_category);
            console.log(
              "Successfully parsed usage_category:",
              finalUsageCategory,
            );
          } catch (e) {
            console.error(
              "Failed to parse usage_category string:",
              updateData.usage_category,
              e,
            );
            finalUsageCategory = existingLocation.usage_category || null;
          }
        }
      } else if (
        typeof updateData.usage_category === "object" &&
        updateData.usage_category !== null
      ) {
        console.log(
          "Usage category is already an object:",
          updateData.usage_category,
        );
        finalUsageCategory = updateData.usage_category;
      }
    }

    const locationCodeForUpdate =
      existingLocation.code || `wrm_${crypto.randomBytes(4).toString("hex")}`;
    const updatedQrSectionCodes = buildQrSectionCodes(
      finalUsageCategory,
      locationCodeForUpdate,
      existingLocation.qr_section_codes,
    );

    console.log("Final usage_category for update:", finalUsageCategory);

    let finalSchedule = existingLocation.schedule || null;

    if (updateData.schedule !== undefined) {
      try {
        if (updateData.schedule === null || updateData.schedule === "") {
          finalSchedule = null; // allow clearing schedule
        } else {
          finalSchedule = validateAndFormatSchedule(updateData.schedule);
        }
      } catch (error) {
        return res.status(400).json({
          success: false,
          error: error.message,
        });
      }
    }

    let finalIsPublic = existingLocation.is_public;

    if (updateData.is_public !== undefined) {
      finalIsPublic =
        updateData.is_public === "true" || updateData.is_public === true;
    }

    const dataToUpdate = {
      name: updateData.name || existingLocation.name,
      latitude:
        updateData.latitude && updateData.latitude !== "null"
          ? parseFloat(updateData.latitude)
          : existingLocation.latitude,
      longitude:
        updateData.longitude && updateData.longitude !== "null"
          ? parseFloat(updateData.longitude)
          : existingLocation.longitude,
      type_id:
        updateData?.type_id !== undefined
          ? updateData.type_id
          : existingLocation.type_id,
      address:
        updateData.address !== undefined
          ? updateData.address
          : existingLocation.address,
      city:
        updateData.city !== undefined ? updateData.city : existingLocation.city,
      state:
        updateData.state !== undefined
          ? updateData.state
          : existingLocation.state,
      dist:
        updateData.dist !== undefined ? updateData.dist : existingLocation.dist,
      pincode:
        updateData.pincode !== undefined
          ? updateData.pincode
          : existingLocation.pincode,
      options: finalOptions,
      usage_category: finalUsageCategory,
      qr_section_codes: updatedQrSectionCodes,
      code: locationCodeForUpdate,
      metadata: updateData.metadata || existingLocation.metadata,
      images: finalImages,
      facility_company_id:
        updateData?.facility_company_id ||
        existingLocation?.facility_company_id,
      no_of_photos: parsedNoOfPhotos || existingLocation?.no_of_photos,
      schedule: finalSchedule,
      is_public: finalIsPublic,
    };

    // Update parent_id and type_id if provided
    if (updateData.parent_id) {
      dataToUpdate.parent_id = BigInt(updateData.parent_id);
    }
    if (updateData.type_id) {
      dataToUpdate.type_id = BigInt(updateData.type_id);
    }

    console.log("Final data to update:", {
      ...dataToUpdate,
      options: JSON.stringify(dataToUpdate.options),
      usage_category: JSON.stringify(dataToUpdate.usage_category),
      imagesCount: finalImages.length,
    });

    // Update the location
    const updatedLocation = await prisma.locations.update({
      where: { id: Number(locationId) },
      data: dataToUpdate,
    });

    // Convert BigInts to strings for response
    const result = {
      ...updatedLocation,
      id: updatedLocation.id.toString(),
      parent_id: updatedLocation.parent_id?.toString() || null,
      company_id: updatedLocation.company_id?.toString() || null,
      type_id: updatedLocation.type_id?.toString() || null,
      facility_company_id:
        updatedLocation?.facility_company_id?.toString() || null,
      images: updatedLocation.images || [],
      usage_category: updatedLocation.usage_category || null,
    };

    console.log(result, "result");
    res.json({
      success: true,
      message: "Location updated successfully",
      data: result,
    });
  } catch (err) {
    console.error("Error updating location:", err);
    res.status(500).json({
      success: false,
      error: "Failed to update location",
      details: err.message, // Add error details for debugging
    });
  }
};

export const deleteLocationImage = async (req, res) => {
  try {
    const locationId = req.params.id;
    const { imageUrl } = req.body;
    const companyId = req.query.companyId;

    if (!imageUrl) {
      return res.status(400).json({
        success: false,
        message: "Image URL is required",
      });
    }

    const whereClause = { id: Number(locationId) };
    if (companyId) {
      whereClause.company_id = Number(companyId);
    }

    const location = await prisma.locations.findUnique({
      where: whereClause,
    });

    if (!location) {
      return res.status(404).json({
        success: false,
        message: "Location not found or access denied",
      });
    }

    // Remove the specific image URL
    const updatedImages = (location.images || []).filter(
      (img) => img !== imageUrl,
    );

    const updatedLocation = await prisma.locations.update({
      where: { id: Number(locationId) },
      data: { images: updatedImages },
    });

    res.json({
      success: true,
      message: "Image deleted successfully",
      data: {
        id: updatedLocation.id.toString(),
        images: updatedLocation.images || [],
      },
    });
  } catch (err) {
    console.error("Error deleting location image:", err);
    res.status(500).json({
      success: false,
      error: "Failed to delete image",
    });
  }
};

export const getAllToiletsForWeb = async (req, res) => {
  // console.log("get all toilets");

  try {
    const { company_id, type_id, include_unavailable } = req.query;
    // console.log("req.query ", req.query);
    // STEP 1: Build where clause only from query params
    const whereClause = {
      is_public: true,
    };

    // STEP 2: Company filter
    if (company_id) {
      whereClause.company_id = BigInt(company_id);
    }

    // STEP 3: Type filter
    if (type_id) {
      whereClause.type_id = BigInt(type_id);
    }

    // STEP 4: Status filter
    if (include_unavailable !== "true") {
      whereClause.OR = [{ status: true }, { status: null }];
    }

    // console.log("Final where clause:", whereClause);

    // STEP 5: Today's date range
    const today = new Date();
    const startOfDay = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      0,
      0,
      0,
      0,
    );
    const endOfDay = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      23,
      59,
      59,
      999,
    );

    // STEP 6: Query database
    const allLocations = await prisma.locations.findMany({
      where: Object.keys(whereClause).length ? whereClause : undefined,
      include: {
        hygiene_scores: {
          where: {
            created_at: {
              gte: startOfDay,
              lte: endOfDay,
            },
          },
          select: {
            score: true,
            created_at: true,
          },
          orderBy: {
            created_at: "desc",
          },
          take: 1,
        },
        cleaner_reviews: {
          select: {
            score: true,
          },
        },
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
          },
        },
        cleaner_assignments: {
          where: {
            deleted_at: null,
            cleaner_user: {
              role_id: 5,
            },
          },
          select: {
            id: true,
            status: true,
            assigned_on: true,
            cleaner_user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
          orderBy: {
            assigned_on: "desc",
          },
        },
      },
      orderBy: {
        created_at: "desc",
      },
    });

    // STEP 7: Format response
    const result = allLocations.map((loc) => {
      const hygieneScores = loc.cleaner_reviews.map((r) => Number(r.score));
      const ratingCount = hygieneScores.length;

      let averageRating = null;
      if (ratingCount > 0) {
        const sum = hygieneScores.reduce((a, b) => a + b, 0);
        averageRating = sum / ratingCount;
      }

      const currentScore =
        loc.hygiene_scores.length > 0
          ? Number(loc.hygiene_scores[0].score)
          : null;

      return {
        ...loc,
        id: loc.id.toString(),
        parent_id: loc.parent_id?.toString() || null,
        company_id: loc.company_id?.toString() || null,
        type_id: loc.type_id?.toString() || null,
        facility_company_id: loc?.facility_company_id?.toString() || null,
        images: loc.images || [],
        averageRating: averageRating
          ? parseFloat(averageRating.toFixed(2))
          : null,
        ratingCount,
        currentScore,
        hygiene_scores: undefined,
        location_types: loc.location_types
          ? {
              ...loc.location_types,
              id: loc.location_types.id.toString(),
            }
          : null,
        facility_companies: loc.facility_companies
          ? {
              ...loc.facility_companies,
              id: loc.facility_companies.id.toString(),
            }
          : null,
        cleaner_assignments: loc.cleaner_assignments.map((a) => ({
          ...a,
          id: a.id.toString(),
          cleaner_user: {
            ...a.cleaner_user,
            id: a.cleaner_user.id.toString(),
          },
        })),
      };
    });

    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).send("Error fetching toilet locations");
  }
};

////////////////////// new get locations with zone apis /////////////////////

export const getNearbyLocations = async (req, res) => {
  const { lat, lng, radius } = req.query;

  if (!lat || !lng) {
    return res.status(400).json({ error: "Missing lat or lng" });
  }

  const userLat = parseFloat(lat);
  const userLng = parseFloat(lng);
  const distance = parseFloat(radius || 1000); // default 1000 meters

  try {
    const result = await db.query(
      `
    SELECT 
      id,
      name,
      ST_AsText(geom) AS geo_location,
      ST_Distance(
        geom::geography,
        ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
      ) AS distance
    FROM locations
    WHERE ST_DWithin(
      geom::geography,
      ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
      $3
    )
    ORDER BY distance ASC
    LIMIT 50
  `,
      [parseFloat(lng), parseFloat(lat), parseInt(radius)],
    );

    // const updatedResults = result.map((item) => ({
    //   ...item,
    //   id:item.id.toString()
    // }));
    // console.log(result , "results");
    // res.json(updatedResults);
    console.log(result, "data");
    res.json(result);
  } catch (error) {
    console.error("Error fetching nearby locations:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

export const getZonesWithToilets = async (req, res) => {
  console.log("new zones with toilets from location_types & locations");
  try {
    const { company_id } = req.query;
    const companyId = company_id || req.user?.company_id;

    const whereClause = {};
    if (
      companyId &&
      companyId !== "all" &&
      companyId !== "null" &&
      companyId !== "undefined"
    ) {
      whereClause.company_id = BigInt(companyId);
    }

    // 1. Fetch hierarchy nodes (zones) from location_types
    const zones = await prisma.location_types.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        ui_type: true,
      },
      orderBy: { name: "asc" },
    });

    if (!zones.length) return res.json([]);

    const zoneIds = zones.map((z) => z.id);

    // 2. Fetch physical washrooms from locations whose type_id points to these zone/hierarchy IDs
    const toiletsWhere = {
      type_id: { in: zoneIds },
    };
    if (whereClause.company_id) {
      toiletsWhere.company_id = whereClause.company_id;
    }

    const toilets = await prisma.locations.findMany({
      where: toiletsWhere,
      select: {
        id: true,
        name: true,
        type_id: true,
        latitude: true,
        longitude: true,
        hygiene_scores: {
          orderBy: { inspected_at: "desc" },
          take: 1,
          select: { image_url: true },
        },
      },
    });

    // Group toilets by their hierarchy node (type_id)
    const toiletsByZone = {};
    toilets.forEach((toilet) => {
      const zoneId = toilet.type_id ? toilet.type_id.toString() : "";
      if (!toiletsByZone[zoneId]) toiletsByZone[zoneId] = [];

      toiletsByZone[zoneId].push({
        id: toilet.id.toString(),
        name: toilet.name,
        image_url: toilet.hygiene_scores[0]?.image_url || null,
        latitude: toilet.latitude,
        longitude: toilet.longitude,
      });
    });

    // Attach washrooms (toilets) to hierarchy nodes (zones)
    const result = zones.map((zone) => ({
      id: zone.id.toString(),
      name: zone.name,
      type_id: zone.id.toString(),
      ui_type: zone.ui_type || null,
      children: toiletsByZone[zone.id.toString()] || [],
    }));

    return res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error fetching zones and toilets" });
  }
};

/**
 * Builds the flat `locations.qr_section_codes` map from `usage_category` per
 * WEB_PORTAL_QR_AND_SECTION_SPEC.md, preserving any existing/custom QR values.
 * Key format: `<section_id>_<entity_id>_<1-based-index>` (lowercase)
 * Default value: `SAAF:<locationIdentifier>:<section_id>:<entity_id>:<1-based-index>`
 */
const buildQrSectionCodes = (
  usageCategory,
  locationIdentifier,
  existingQrSectionCodes = null,
) => {
  let parsedExisting = existingQrSectionCodes;
  if (typeof parsedExisting === "string") {
    try {
      parsedExisting = JSON.parse(parsedExisting);
    } catch (e) {
      parsedExisting = null;
    }
  }
  const existingFlat =
    parsedExisting && typeof parsedExisting === "object" && !Array.isArray(parsedExisting)
      ? parsedExisting
      : {};

  // Preserve any explicitly passed flat string values (e.g. custom QR mappings)
  const result = {};
  for (const [k, v] of Object.entries(existingFlat)) {
    if (typeof v === "string" && v.trim()) {
      result[k] = v.trim();
    }
  }

  if (
    !usageCategory ||
    typeof usageCategory !== "object" ||
    Array.isArray(usageCategory) ||
    Object.keys(usageCategory).length === 0
  ) {
    return Object.keys(result).length > 0 ? result : null;
  }

  const addFixtureKeys = (sectionRaw, entityRaw, countRaw) => {
    const count = parseInt(countRaw, 10);
    if (isNaN(count) || count <= 0) return;

    const sectionId = String(sectionRaw || "").trim().toLowerCase();
    const entityId = String(entityRaw || "").trim().toLowerCase();
    if (!sectionId || !entityId) return;

    for (let i = 1; i <= count; i++) {
      const fixtureKey = `${sectionId}_${entityId}_${i}`;
      if (!result[fixtureKey]) {
        result[fixtureKey] = `SAAF:${locationIdentifier}:${sectionId}:${entityId}:${i}`;
      }
    }
  };

  // Support schema-driven { type: "usage_category", categories: [...] } format
  if (Array.isArray(usageCategory.categories)) {
    for (const cat of usageCategory.categories) {
      const sectionId = cat?.id || cat?.code || cat?.label;
      if (!sectionId || !Array.isArray(cat?.entities)) continue;
      for (const entity of cat.entities) {
        const entityId = entity?.id || entity?.code || entity?.label;
        const count = entity?.count ?? entity?.value ?? entity?.defaultValue ?? 0;
        addFixtureKeys(sectionId, entityId, count);
      }
    }
  } else {
    // Standard { men: { wc: 2, urinals: 1 }, women: { wc: 1 } } format
    for (const [sectionKey, sectionVal] of Object.entries(usageCategory)) {
      if (
        !sectionVal ||
        typeof sectionVal !== "object" ||
        Array.isArray(sectionVal) ||
        ["type", "access_level", "open_area"].includes(sectionKey)
      ) {
        continue;
      }
      for (const [entityKey, entityVal] of Object.entries(sectionVal)) {
        if (entityKey.endsWith("_qr") || Array.isArray(entityVal)) continue;
        if (typeof entityVal === "object" && entityVal !== null) {
          addFixtureKeys(sectionKey, entityKey, entityVal.count ?? 0);
        } else {
          addFixtureKeys(sectionKey, entityKey, entityVal);
        }
      }
    }
  }

  return Object.keys(result).length > 0 ? result : null;
};

const escapeHtml = (unsafe) => {
  return (unsafe || "")
    .toString()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

const generateQRWithText = async (stringToEncode, topText, bottomText = "") => {
  const qrBuffer = await qrcode.toBuffer(stringToEncode, {
    width: 300,
    margin: 1,
  });

  const width = 400;
  const height = bottomText ? 500 : 450;

  let bottomTextSvg = "";
  if (bottomText) {
    bottomTextSvg = `<text x="50%" y="450" font-family="Arial, sans-serif" font-size="20" text-anchor="middle" fill="black">${escapeHtml(bottomText)}</text>`;
  }

  const svgText = `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="white" />
      <text x="50%" y="60" font-family="Arial, sans-serif" font-weight="bold" font-size="24" text-anchor="middle" fill="black">${escapeHtml(topText)}</text>
      ${bottomTextSvg}
    </svg>
  `;

  return require("sharp")(Buffer.from(svgText))
    .composite([{ input: qrBuffer, top: 100, left: 50 }])
    .png()
    .toBuffer();
};

export const downloadLocationQRs = async (req, res) => {
  try {
    const locationId = req.params.id;
    const { downloadType } = req.query;

    const location = await prisma.locations.findUnique({
      where: { id: BigInt(locationId) },
    });

    if (!location) {
      return res.status(404).json({ message: "Location not found." });
    }

    let locationCode = location.code;
    if (!locationCode) {
      locationCode = "wrm_" + crypto.randomBytes(4).toString("hex");
      await prisma.locations.update({
        where: { id: BigInt(locationId) },
        data: { code: locationCode },
      });
    }

    const isTadoba =
      location.company_id && location.company_id.toString() === "95";
    const formUrl = isTadoba
      ? "https://portal.saafai.in/feedback/tadoba"
      : "https://portal.saafai.in/feedback";
    let generatedUsageCodes = [];

    let usageCategoryObj = location.usage_category;
    if (typeof usageCategoryObj === "string") {
      try {
        usageCategoryObj = JSON.parse(usageCategoryObj);
      } catch (e) {}
    }

    if (downloadType === "usage_category_only" || downloadType === "both") {
      const isUsageEmpty =
        !usageCategoryObj ||
        typeof usageCategoryObj !== "object" ||
        Object.keys(usageCategoryObj).length === 0;

      if (downloadType === "usage_category_only" && isUsageEmpty) {
        return res
          .status(400)
          .json({ message: "No usage categories exist for this location." });
      }
    }

    if (downloadType === "washroom_only") {
      const stringToEncode = `${formUrl}?locationId=${location.id.toString()}${location.company_id ? `&companyId=${location.company_id.toString()}` : ""}`;
      const pngBuffer = await generateQRWithText(stringToEncode, location.name);

      res.setHeader("Content-Type", "image/png");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${location.name}_qr.png"`,
      );
      return res.send(pngBuffer);
    }

    if (downloadType === "usage_category_only" || downloadType === "both") {
      const archive = new ZipArchive({ zlib: { level: 9 } });

      archive.on("error", (err) => {
        throw err;
      });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${location.name}_qr.zip"`,
      );

      archive.pipe(res);

      if (downloadType === "both") {
        const stringToEncode = `${formUrl}?locationId=${location.id.toString()}${location.company_id ? `&companyId=${location.company_id.toString()}` : ""}`;
        const pngBuffer = await generateQRWithText(
          stringToEncode,
          location.name,
        );
        archive.append(pngBuffer, { name: `${location.name}_qr.png` });
      }

      const locationIdentifier = locationCode || location.id.toString();
      let syncedQrSectionCodes = null;
      if (
        usageCategoryObj &&
        typeof usageCategoryObj === "object" &&
        Object.keys(usageCategoryObj).length > 0
      ) {
        syncedQrSectionCodes = buildQrSectionCodes(
          usageCategoryObj,
          locationIdentifier,
          location.qr_section_codes,
        );

        const processUsageMap = async (obj, prefix = "") => {
          for (const [key, val] of Object.entries(obj || {})) {
            if (key.endsWith("_qr") || Array.isArray(val)) continue;
            if (val !== null && typeof val === "object") {
              await processUsageMap(val, `${prefix}${key}_`);
            } else {
              const numCount = parseInt(val, 10);
              if (isNaN(numCount) || numCount <= 0) continue;

              const categoryLabel = (prefix + key)
                .replace(/_/g, " ")
                .replace(/\b\w/g, (l) => l.toUpperCase());

              for (let i = 1; i <= numCount; i++) {
                const fixtureKey = `${prefix}${key}_${i}`.toLowerCase();
                const rawCode =
                  syncedQrSectionCodes?.[fixtureKey] ||
                  `SAAF:${locationIdentifier}:${prefix.replace(/_$/, "").toLowerCase()}:${key.toLowerCase()}:${i}`;
                generatedUsageCodes.push(rawCode);

                const pngBuffer = await generateQRWithText(
                  rawCode,
                  location.name,
                  `${categoryLabel} (${i})`,
                );
                archive.append(pngBuffer, {
                  name: `${prefix}${key}_${i}_${location.name}.png`,
                });
              }
            }
          }
        };
        await processUsageMap(usageCategoryObj);
      }

      if (generatedUsageCodes.length > 0 || syncedQrSectionCodes) {
        let currentMetadata = location.metadata || {};
        if (typeof currentMetadata === "string") {
          try {
            currentMetadata = JSON.parse(currentMetadata);
          } catch (e) {}
        }

        const updatedMetadata = {
          ...currentMetadata,
          usage_category_codes: [
            ...(currentMetadata.usage_category_codes || []),
            ...generatedUsageCodes,
          ],
        };

        // Deduplicate
        updatedMetadata.usage_category_codes = [
          ...new Set(updatedMetadata.usage_category_codes),
        ];

        await prisma.locations.update({
          where: { id: BigInt(locationId) },
          data: {
            metadata: updatedMetadata,
            ...(syncedQrSectionCodes
              ? { qr_section_codes: syncedQrSectionCodes }
              : {}),
          },
        });
      }

      await archive.finalize();
    } else {
      return res.status(400).json({ message: "Invalid downloadType." });
    }
  } catch (error) {
    console.error("Error generating QR codes:", error);
    if (!res.headersSent) {
      res.status(500).json({ message: "Internal server error." });
    }
  }
};

export const updateLocationQrSettings = async (req, res) => {
  try {
    const locationId = req.params.id;
    const {
      qr_photo_mode,
      qr_section_codes,
      auto_generate_fixtures,
    } = req.body || {};

    const location = await prisma.locations.findUnique({
      where: { id: BigInt(locationId) },
    });

    if (!location) {
      return res.status(404).json({
        status: "error",
        message: "Location not found.",
      });
    }

    const allowedModes = ["inherit", "enabled", "disabled"];
    if (qr_photo_mode !== undefined && !allowedModes.includes(qr_photo_mode)) {
      return res.status(400).json({
        status: "error",
        message: `Invalid qr_photo_mode. Must be one of: ${allowedModes.join(", ")}`,
      });
    }

    let locationCode = location.code;
    if (!locationCode) {
      locationCode = `wrm_${crypto.randomBytes(4).toString("hex")}`;
    }

    let existingCodes =
      location.qr_section_codes &&
      typeof location.qr_section_codes === "object" &&
      !Array.isArray(location.qr_section_codes)
        ? { ...location.qr_section_codes }
        : {};

    if (
      qr_section_codes &&
      typeof qr_section_codes === "object" &&
      !Array.isArray(qr_section_codes)
    ) {
      for (const [k, v] of Object.entries(qr_section_codes)) {
        if (typeof v === "string") {
          const trimmed = v.trim();
          if (trimmed) {
            existingCodes[k] = trimmed;
          } else {
            delete existingCodes[k];
          }
        }
      }
    }

    let finalQrSectionCodes = existingCodes;
    if (auto_generate_fixtures) {
      finalQrSectionCodes =
        buildQrSectionCodes(
          location.usage_category,
          locationCode || location.id.toString(),
          existingCodes,
        ) || existingCodes;
    }

    const updated = await prisma.locations.update({
      where: { id: BigInt(locationId) },
      data: {
        code: locationCode,
        ...(qr_photo_mode !== undefined ? { qr_photo_mode } : {}),
        qr_section_codes: finalQrSectionCodes,
        updated_at: new Date(),
      },
    });

    const jsonString = JSON.stringify(updated, (_, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );

    return res.json({
      status: "success",
      message: "QR settings updated successfully.",
      data: JSON.parse(jsonString),
    });
  } catch (error) {
    console.error("Error in updateLocationQrSettings:", error);
    return res.status(500).json({
      status: "error",
      message: "Failed to update QR settings.",
      details: error.message,
    });
  }
};
