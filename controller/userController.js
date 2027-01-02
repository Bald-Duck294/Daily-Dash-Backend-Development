import prisma from "../config/prismaClient.mjs";
import bcrypt from "bcryptjs";
import express from "express";
import RBACFilterService from "../utils/rbacFilterService.js";
import {
  ROLE_IDS,
  enforceEntityLimit,
  enforceAssignmentLimits,
  syncCompanyLimitCache,
} from "../services/systemLimitService.js";

// export async function getUser(req, res) {

//   try {

//     const { companyId } = req.query;

//     console.log(companyId, "companyId")
//     const users = await prisma.users.findMany({
//       where: {
//         company_id: companyId,
//       },

//       include: {
//         role: true
//       }
//     });
//     // console.log(users, "users");

//     // Convert BigInt to string
//     const usersWithStringIds = users.map((user) => ({
//       ...user,
//       id: user.id.toString(),
//       company_id: user.company_id?.toString() || null,
//     }));

//     console.log(usersWithStringIds, "ids");
//     res.json(usersWithStringIds);
//   } catch (err) {
//     console.error(err);
//     res.status(500).send({ msg: "Error fetching users", err });
//   }
// }

export async function getclientUser(req, res) {
  try {
    const { companyId, roleId, page = 1, limit = 15, search } = req.query;
    const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
    const parsedLimit = Math.max(parseInt(limit, 10) || 15, 1);
    const skip = (parsedPage - 1) * parsedLimit;

    const loggedInUserId = BigInt(req.user.id);
    const loggedInUserRole = Number(req.user.role_id);

    // 1. Get Base RBAC Filter
    const userFilter = await RBACFilterService.getUserFilter(
      req.user,
      "getUser",
    );

    const hiddenRoles =
      loggedInUserRole === 1 || loggedInUserRole === 2 ? [6] : [2, 6];

    // 2. Base Where
    const baseWhere = {
      deleted_at: null,
      role_id: { notIn: hiddenRoles },
      AND: [{ id: { not: loggedInUserId } }],
    };

    if (companyId) {
      baseWhere.company_id = BigInt(companyId);
    }

    if (loggedInUserRole === 3 || loggedInUserRole === 8) {
      baseWhere.AND.push({
        OR: [userFilter, { created_by: loggedInUserId }],
      });
    } else {
      if (Object.keys(userFilter).length > 0) {
        baseWhere.AND.push(userFilter);
      }
    }

    // 3. Main Where
    const mainWhere = { ...baseWhere };
    mainWhere.AND = [...baseWhere.AND];

    if (roleId && roleId !== "all") {
      mainWhere.AND.push({ role_id: Number(roleId) });
    }

    if (search) {
      mainWhere.AND.push({
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          { phone: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    if (mainWhere.AND.length === 0) delete mainWhere.AND;
    if (baseWhere.AND && baseWhere.AND.length === 0) delete baseWhere.AND;

    // 4. Execute Queries
    const [users, totalCount, roleCountsRaw] = await prisma.$transaction([
      prisma.users.findMany({
        where: mainWhere,
        skip: skip,
        take: parsedLimit,
        include: {
          role: true,
          cleaner_assignments_as_cleaner: {
            where: {
              deleted_at: null,
              status: "assigned",
            },
            select: {
              id: true,
              name: true,
              location_id: true,
              type_id: true,
              status: true,
              locations: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
        orderBy: { id: "desc" },
      }),
      prisma.users.count({
        where: mainWhere,
      }),
      prisma.users.groupBy({
        by: ["role_id"],
        where: baseWhere,
        _count: { _all: true },
      }),
    ]);

    // Format role counts safely
    const roleCounts = roleCountsRaw.reduce((acc, item) => {
      if (item.role_id) acc[item.role_id.toString()] = Number(item._count._all);
      return acc;
    }, {});

    // Map clean assignments list onto each user
    const usersWithAssignments = users.map((u) => {
      const assignments = (u.cleaner_assignments_as_cleaner || []).map((a) => ({
        id: a.id,
        location_id: a.location_id,
        type_id: a.type_id,
        name: a.locations?.name || a.name || "Assigned Location",
        status: a.status || "assigned",
      }));
      return {
        ...u,
        assignments,
      };
    });

    // --- 🚨 THE BULLETPROOF FIX 🚨 ---
    // This helper recursively finds ANY BigInt in an object/array and makes it a String
    const serializeBigInt = (obj) => {
      if (typeof obj === "bigint") return obj.toString();
      if (Array.isArray(obj)) return obj.map(serializeBigInt);
      if (obj !== null && typeof obj === "object") {
        // Handle Date objects safely so they don't get destroyed
        if (obj instanceof Date) return obj.toISOString();
        return Object.fromEntries(
          Object.entries(obj).map(([key, value]) => [
            key,
            serializeBigInt(value),
          ]),
        );
      }
      return obj;
    };

    // Serialize everything before sending
    const safeData = serializeBigInt({
      data: usersWithAssignments,
      roleCounts: roleCounts,
      meta: {
        totalCount: totalCount,
        totalPages: Math.ceil(totalCount / parsedLimit),
        currentPage: parsedPage,
        itemsPerPage: parsedLimit,
      },
    });

    // Return Data
    res.status(200).json(safeData);
  } catch (error) {
    console.error("Error fetching users with RBAC and Pagination:", error);
    res.status(500).json({
      status: "error",
      message: "Internal Server Error fetching users.",
    });
  }
}

// export async function getclientUser(req, res) {
//   try {
//     const { companyId, roleId, page = 1, limit = 15, search } = req.query;
//     const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
//     const parsedLimit = Math.max(parseInt(limit, 10) || 15, 1);
//     const skip = (parsedPage - 1) * parsedLimit;

//     // 1. Get Base RBAC Filter
//     const userFilter = await RBACFilterService.getUserFilter(req.user, "getUser");

//     // 2. Base Where (used for grouping all available roles)
//     const baseWhere = { ...userFilter, deleted_at: null };
//     if (companyId) {
//       baseWhere.company_id = BigInt(companyId);
//     }

//     // 3. Main Where (used for the table list and total pagination count)
//     const mainWhere = { ...baseWhere };
//     if (roleId && roleId !== "all") {
//       mainWhere.role_id = Number(roleId);
//     }

//     if (search) {
//       mainWhere.OR = [
//         { name: { contains: search, mode: 'insensitive' } },
//         { email: { contains: search, mode: 'insensitive' } },
//         { phone: { contains: search, mode: 'insensitive' } }
//       ];
//     }

//     // 4. THE FIX: Added the groupBy query back into the transaction array!
//     const [users, totalCount, roleCountsRaw] = await prisma.$transaction([
//       // Query 1: Get the actual user rows
//       prisma.users.findMany({
//         where: mainWhere,
//         skip: skip,
//         take: parsedLimit,
//         include: { role: true },
//         orderBy: { id: "desc" },
//       }),
//       // Query 2: Get total count for pagination
//       prisma.users.count({
//         where: mainWhere
//       }),
//       // Query 3: Get the individual role counts for the top cards
//       prisma.users.groupBy({
//         by: ['role_id'],
//         where: baseWhere, // Use baseWhere so cards show ALL counts, regardless of search
//         _count: { _all: true }
//       })
//     ]);

//     // Format role counts for frontend cards safely
//     const roleCounts = roleCountsRaw.reduce((acc, item) => {
//       if (item.role_id) acc[item.role_id.toString()] = item._count._all;
//       return acc;
//     }, {});

//     // Format user IDs
//     const formattedUsers = users.map((user) => ({
//       ...user,
//       id: user.id.toString(),
//       company_id: user.company_id?.toString() || null,
//     }));

//     // Return Data
//     res.status(200).json({
//       data: formattedUsers,
//       roleCounts: roleCounts, // Now this will successfully pass to the frontend
//       meta: {
//         totalCount: totalCount,
//         totalPages: Math.ceil(totalCount / parsedLimit),
//         currentPage: parsedPage,
//         itemsPerPage: parsedLimit,
//       },
//     });

//   } catch (error) {
//     console.error("Error fetching users with RBAC and Pagination:", error);
//     res.status(500).json({
//       status: "error",
//       message: "Internal Server Error fetching users."
//     });
//   }
// }

export async function getUser(req, res) {
  try {
    // 1. Extract 'search' from the query parameters
    const { companyId, roleId, page = 1, limit = 10, search } = req.query;
    const parsedPage = parseInt(page, 10);
    const parsedLimit = parseInt(limit, 10);
    const skip = (parsedPage - 1) * parsedLimit;
    const currentUser = req.user;

    const userFilter = await RBACFilterService.getUserFilter(
      currentUser,
      "getUser",
    );

    const whereClause = { ...userFilter, deleted_at: null };
    if (companyId) whereClause.company_id = BigInt(companyId);
    if (roleId) whereClause.role_id = Number(roleId);

    // 2. Add the search logic
    if (search) {
      whereClause.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ];
    }

    // Run both queries in one transaction
    const [users, totalCount] = await prisma.$transaction([
      prisma.users.findMany({
        where: whereClause,
        skip: skip,
        take: parsedLimit,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          company_id: true,
          companies: { 
            select: {
              id: true,
              name: true,
            },
          },
          role: true, 
          cleaner_assignments_as_cleaner: {
            where: { deleted_at: null },
            select: { name: true, locations: { select: { name: true } } },
          },
        },
        orderBy: { id: "desc" },
      }),
      prisma.users.count({ where: whereClause }),
    ]);

    const responsePayload = JSON.stringify(
      {
        data: users,
        meta: {
          totalCount: Number(totalCount),
          totalPages: Math.ceil(Number(totalCount) / parsedLimit),
          currentPage: parsedPage,
          itemsPerPage: parsedLimit,
        },
      },
      (key, value) => (typeof value === "bigint" ? value.toString() : value)
    );

    res.setHeader("Content-Type", "application/json");
    res.status(200).send(responsePayload);
    
  } catch (err) {
    console.error(err);
    res.status(500).send({ msg: "Error fetching users", err });
  }
}

export async function getUsersCount(req, res) {
  try {
    const { roleId, companyId } = req.query;
    const currentUser = req.user;

    // Use your existing RBAC service
    const userFilter = await RBACFilterService.getUserFilter(
      currentUser,
      "getUser",
    );

    const whereClause = { ...userFilter, deleted_at: null };
    if (companyId) whereClause.company_id = BigInt(companyId);
    if (roleId) whereClause.role_id = Number(roleId);

    // Get the total count across ALL pages
    const totalCount = await prisma.users.count({ where: whereClause });

    res.json({ totalCount, success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error fetching user count" });
  }
}

// export async function getUserById(req, res) {
//   try {
//     const { id } = req.params;
//     console.log('Getting user by ID:', id);

//     const user = await prisma.users.findUnique({
//       where: { id: BigInt(id) },
//       include: {
//         role: {
//           select: {
//             id: true,
//             name: true,
//             description: true
//           }
//         },
//         companies: {
//           select: {
//             id: true,
//             name: true,
//             description: true
//           }
//         },
//         location_assignments: {
//           where: { is_active: true },
//           include: {
//             location: {
//               select: {
//                 id: true,
//                 name: true,
//                 latitude: true,
//                 longitude: true
//               }
//             }
//           }
//         },
//         // Include other relationships if needed
//         cleaner_assignments_as_cleaner: {
//           include: {
//             locations: {
//               select: { id: true, name: true }
//             }
//           }
//         },
//         cleaner_assignments_as_supervisor: {
//           include: {
//             locations: {
//               select: { id: true, name: true }
//             }
//           }
//         }
//       }
//     });

//     console.log(user, "user")
//     if (!user) {
//       return res.status(404).json({ message: "User not found" });
//     }

//     // Convert BigInt to string and format response
//     const safeUser = {
//       ...user,
//       id: user.id.toString(),
//       company_id: user.company_id?.toString() || null,
//       location_assignments: user.location_assignments?.map(assignment => ({
//         ...assignment,
//         id: assignment.id.toString(),
//         location_id: assignment.location_id.toString(),
//         user_id: assignment.user_id.toString(),
//         location: {
//           ...assignment.location,
//           id: assignment.location.id.toString()
//         }
//       })) || [],
//       cleaner_assignments_as_cleaner: user.cleaner_assignments_as_cleaner?.map(assignment => ({
//         ...assignment,
//         id: assignment.id.toString(),
//         cleaner_user_id: assignment.cleaner_user_id.toString(),
//         location_id: assignment.location_id?.toString() || null,
//         locations: assignment.locations ? {
//           ...assignment.locations,
//           id: assignment.locations.id.toString()
//         } : null
//       })) || [],
//       cleaner_assignments_as_supervisor: user.cleaner_assignments_as_supervisor?.map(assignment => ({
//         ...assignment,
//         id: assignment.id.toString(),
//         supervisor_id: assignment.supervisor_id?.toString() || null,
//         location_id: assignment.location_id?.toString() || null,
//         locations: assignment.locations ? {
//           ...assignment.locations,
//           id: assignment.locations.id.toString()
//         } : null
//       })) || []
//     };

//     console.log('User found:', safeUser.name);
//     res.json(safeUser);
//   } catch (err) {
//     console.error('Error in getUserById:', err);
//     res.status(500).json({ message: "Error fetching user", error: err.message });
//   }
// }

export async function getUserById(req, res) {
  try {
    const { id } = req.params;
    console.log("Getting user by ID:", id);

    const user = await prisma.users.findUnique({
      where: { id: BigInt(id) },
      include: {
        role: true,
        companies: true,
        cleaner_assignments_as_cleaner: {
          where: {
            deleted_at: null,
          },
          select: {
            id: true,
            name: true,
            status: true,
            assigned_on: true,
            location_id: true,
            locations: {
              select: {
                id: true,
                name: true,
                address: true,
                city: true,
                state: true,
                latitude: true,
                longitude: true,
                pincode: true,
                type_id: true,
              },
            },
          },
        },
        cleaner_assignments_as_supervisor: {
          where: {
            deleted_at: null,
          },
          select: {
            id: true,
            name: true,
            status: true,
            assigned_on: true,
            location_id: true,
            locations: {
              select: {
                id: true,
                name: true,
                address: true,
                city: true,
                state: true,
                latitude: true,
                longitude: true,
                pincode: true,
                type_id: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // console.log(user, "single user");
    // console.log(JSON.stringify(user, null, 2), "single strigny useer"); // Pretty printed JSON

    console.dir(user, { depth: null, colors: true });
    console.log("--- single user ---");

    // Combine cleaner and supervisor assignments, deduplicating by location_id
    const rawAssignments = [
      ...(user?.cleaner_assignments_as_cleaner || []),
      ...(user?.cleaner_assignments_as_supervisor || []),
    ];
    const seenLocIds = new Set();
    const combinedAssignments = [];
    for (const item of rawAssignments) {
      const locIdStr = item?.location_id ? item.location_id.toString() : item?.id?.toString();
      if (locIdStr && !seenLocIds.has(locIdStr)) {
        seenLocIds.add(locIdStr);
        combinedAssignments.push({
          ...item,
          id: item?.id?.toString(),
          location_id: locIdStr,
          is_active: item?.status === "assigned",
          locations: item?.locations
            ? {
                ...item.locations,
                id: item?.locations?.id?.toString(),
                type_id: item?.locations?.type_id ? item.locations.type_id.toString() : null,
              }
            : null,
        });
      }
    }

    // ✅ Manual conversion with proper handling
    const safeUser = {
      id: user.id.toString(),
      name: user.name,
      email: user.email,
      phone: user.phone,
      company_id: user.company_id?.toString() || null,
      age: user.age,
      birthdate: user.birthdate,
      role_id: user.role_id,
      created_at: user.created_at,
      updated_at: user.updated_at,

      // Role data
      role: user.role
        ? {
            id: user.role.id,
            name: user.role.name,
            description: user.role.description,
          }
        : null,

      // Company data
      companies: user.companies
        ? {
            id: user.companies.id.toString(), // ✅ Convert company BigInt
            name: user.companies.name,
            description: user.companies.description,
          }
        : null,

      location_assignments: combinedAssignments,
    };

    // console.log('User found:', safeUser.name);
    console.log(safeUser, "safe usere");
    res.json(safeUser);
  } catch (err) {
    console.error("Error in getUserById:", err);
    res
      .status(500)
      .json({ message: "Error fetching user", error: err.message });
  }
}

// // Handles POST /api/users

export const createUser = async (req, res) => {
  try {
    const { password, location_ids = [], company_id, ...data } = req.body;

    if (!password)
      return res.status(400).json({ message: "Password is required" });

    // Check if the user being created is a superadmin
    const isCreatingSuperAdmin = parseInt(data.role_id) === 1;

    // Enforce company_id requirement if they are NOT a superadmin
    if (!company_id && !isCreatingSuperAdmin) {
      return res.status(400).json({ message: "Company ID is required" });
    }

    // Fix for Age
    if (data.age === "") {
      data.age = null;
    } else if (data.age) {
      data.age = parseInt(data.age, 10);
    }

    // 🆕 Fix for Email (Convert empty string to null to prevent P2002 duplicate errors)
    if (data.email === "") {
      data.email = null;
    }

    const currentUser = req.user;

    // Check multiple possible locations for role_id
    const currentRoleId =
      currentUser?.role_id ||
      currentUser?.role?.id ||
      currentUser?.user?.role_id;

    console.log("3. Extracted Role ID:", currentRoleId);

    const isSupervisor = parseInt(currentRoleId) === 3;

    const hashedPassword = await bcrypt.hash(password, 10);

    const serializeBigInt = (obj) => {
      return JSON.parse(
        JSON.stringify(obj, (key, value) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
      );
    };

    const currentUserId = currentUser?.id || currentUser?.user?.id;

    // 🔥 WRAPPED IN TRANSACTION FOR LIMIT CHECKS 🔥
    const newUser = await prisma.$transaction(async (tx) => {
      // --- 🚨 LIMIT CHECKS FOR USERS 🚨 ---
      if (company_id && !isCreatingSuperAdmin) {
        const roleIdInt = parseInt(data.role_id, 10);

        if (roleIdInt !== ROLE_IDS.SUPER_ADMIN) {
          await enforceEntityLimit(tx, company_id, "MAX_USERS", 1, "users");
        }
        if (roleIdInt === ROLE_IDS.COMPANY_ADMIN) {
          await enforceEntityLimit(tx, company_id, "MAX_ADMINS", 1, "users");
        } else if (roleIdInt === ROLE_IDS.CLEANER) {
          await enforceEntityLimit(tx, company_id, "MAX_CLEANERS", 1, "users");
        } else if (roleIdInt === ROLE_IDS.SUPERVISOR) {
          await enforceEntityLimit(tx, company_id, "MAX_SUPERVISORS", 1, "users");
        }
      }
      // --- END LIMIT CHECKS ---

      // Create the user
      const createdUser = await tx.users.create({
        data: {
          ...data,
          password: hashedPassword,
          ...(company_id && { company_id: BigInt(company_id) }),
          facility_company_id:
            data.facility_company_id &&
            String(data.facility_company_id).trim() !== ""
              ? BigInt(data.facility_company_id)
              : null,
          birthdate: data?.birthdate ? new Date(data.birthdate) : null,
          ...(isSupervisor &&
            currentUserId && { created_by: BigInt(currentUserId) }),
        },
        include: {},
      });

      // ✅ Assign locations if provided
      if (Array.isArray(location_ids) && location_ids.length > 0) {
        const finalCompanyId = company_id
          ? BigInt(company_id)
          : createdUser.company_id;

        if (Number(createdUser.role_id) === ROLE_IDS.CLEANER && finalCompanyId) {
          const pairs = location_ids
            .filter(Boolean)
            .map((locId) => ({ cleanerUserId: createdUser.id, locationId: locId }));
          await enforceAssignmentLimits(tx, finalCompanyId, pairs);
        }

        for (const locId of location_ids) {
          if (locId) {
            await tx.cleaner_assignments.create({
              data: {
                name: `${createdUser.name || "Staff"} Assignment`,
                cleaner_user_id: createdUser.id,
                company_id: finalCompanyId,
                location_id: BigInt(locId),
                role_id: createdUser.role_id,
                status: "assigned",
                assigned_on: new Date(),
              },
            });
          }
        }
      }

      if (company_id) {
        await syncCompanyLimitCache(tx, company_id, [
          "MAX_USERS",
          "MAX_ADMINS",
          "MAX_CLEANERS",
          "MAX_SUPERVISORS",
        ]);
      }

      return createdUser;
    });

    const safeUser = serializeBigInt({
      ...newUser,
      id: newUser.id.toString(),
      ...(newUser.company_id && { company_id: newUser.company_id.toString() }),
      ...(newUser.created_by && { created_by: newUser.created_by.toString() }),
    });

    res.status(201).json(safeUser);
  } catch (error) {
    console.error("Error in createUser:", error);

    if (error.code === "LIMIT_REACHED") {
      return res.status(403).json(error.payload);
    }

    // 🆕 Catch the Prisma Unique Constraint error gracefully
    if (error.code === "P2002") {
      const target = error.meta?.target || [];
      if (target.includes("email")) {
        return res
          .status(400)
          .json({ message: "A user with this email already exists." });
      }
      if (target.includes("phone")) {
        return res
          .status(400)
          .json({ message: "A user with this phone number already exists." });
      }
      return res
        .status(400)
        .json({ message: "A record with this information already exists." });
    }

    res
      .status(500)
      .json({ message: "Error creating user", error: error.message });
  }
};

export const updateUser = async (req, res) => {
  const userId = BigInt(req.params.id);
  try {
    const { password, location_ids, ...data } = req.body;

    if (password && password.trim().length > 0) {
      data.password = await bcrypt.hash(password, 10);
    } else {
      delete data.password;
    }

    if (data.birthdate) {
      data.birthdate = new Date(data.birthdate);
    }

    // 🆕 Fix for Email: Convert empty or whitespace string to null
    if (data.email === "" || (typeof data.email === "string" && !data.email.trim())) {
      data.email = null;
    }

    // Fix for company_id, role_id, and facility_company_id types
    if (data.company_id) {
      data.company_id = BigInt(data.company_id);
    }
    if (data.role_id) {
      data.role_id = parseInt(data.role_id, 10);
    }
    if ("facility_company_id" in data) {
      data.facility_company_id =
        data.facility_company_id &&
        String(data.facility_company_id).trim() !== ""
          ? BigInt(data.facility_company_id)
          : null;
    }

    const updatedUser = await prisma.$transaction(async (tx) => {
      const existingUser = await tx.users.findUnique({
        where: { id: userId },
        select: { id: true, company_id: true, role_id: true },
      });

      if (!existingUser) {
        const notFoundErr = new Error("User not found");
        notFoundErr.code = "P2025";
        throw notFoundErr;
      }

      const effectiveCompanyId = data.company_id ?? existingUser.company_id;
      const oldRoleId = Number(existingUser.role_id);
      const newRoleId =
        data.role_id !== undefined ? Number(data.role_id) : oldRoleId;

      if (effectiveCompanyId) {
        const isOldSuperAdmin = oldRoleId === ROLE_IDS.SUPER_ADMIN;
        const isNewSuperAdmin = newRoleId === ROLE_IDS.SUPER_ADMIN;
        if (isOldSuperAdmin && !isNewSuperAdmin) {
          await enforceEntityLimit(tx, effectiveCompanyId, "MAX_USERS", 1, "users");
        }
        if (newRoleId !== oldRoleId) {
          if (newRoleId === ROLE_IDS.COMPANY_ADMIN) {
            await enforceEntityLimit(tx, effectiveCompanyId, "MAX_ADMINS", 1, "users");
          } else if (newRoleId === ROLE_IDS.CLEANER) {
            await enforceEntityLimit(tx, effectiveCompanyId, "MAX_CLEANERS", 1, "users");
          } else if (newRoleId === ROLE_IDS.SUPERVISOR) {
            await enforceEntityLimit(tx, effectiveCompanyId, "MAX_SUPERVISORS", 1, "users");
          }
        }
      }

      // ✅ Update user info
      const user = await tx.users.update({
        where: { id: userId },
        data,
      });

      // ✅ Handle location assignments if provided
      if (location_ids !== undefined) {
        // Only update if explicitly provided
        // First, deactivate all existing assignments for this user
        await tx.cleaner_assignments.updateMany({
          where: { cleaner_user_id: userId },
          data: { status: "unassigned", role_id: user?.role_id }, // Mark as unassigned instead of deleting
        });

        // Then, create/update new assignments
        if (Array.isArray(location_ids) && location_ids.length > 0) {
          const companyIdToUse =
            user?.company_id || (data?.company_id ? BigInt(data.company_id) : null);

          if (newRoleId === ROLE_IDS.CLEANER && companyIdToUse) {
            const pairs = location_ids
              .filter(Boolean)
              .map((locId) => ({ cleanerUserId: userId, locationId: locId }));
            await enforceAssignmentLimits(tx, companyIdToUse, pairs);
          }

          for (const locId of location_ids) {
            if (locId) {
              const locationBigInt = BigInt(locId);

              // Check if assignment record already exists for this user and location
              const existingAssignment = await tx.cleaner_assignments.findFirst({
                where: {
                  cleaner_user_id: userId,
                  location_id: locationBigInt,
                  deleted_at: null,
                },
              });

              if (existingAssignment) {
                await tx.cleaner_assignments.update({
                  where: { id: existingAssignment.id },
                  data: {
                    status: "assigned",
                    role_id: user?.role_id,
                    updated_at: new Date(),
                  },
                });
              } else {
                await tx.cleaner_assignments.create({
                  data: {
                    cleaner_user_id: userId,
                    location_id: locationBigInt,
                    company_id: companyIdToUse,
                    name: `${user?.name || data?.name || "Staff"} Assignment`,
                    role_id: user?.role_id,
                    status: "assigned",
                    assigned_on: new Date(),
                  },
                });
              }
            }
          }
        }
      }

      if (effectiveCompanyId) {
        await syncCompanyLimitCache(tx, effectiveCompanyId, [
          "MAX_USERS",
          "MAX_ADMINS",
          "MAX_CLEANERS",
          "MAX_SUPERVISORS",
        ]);
      }

      return user;
    });

    // ✅ Serialize BigInt values
    const safeUser = JSON.parse(
      JSON.stringify(updatedUser, (key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    );

    res.status(200).json({
      ...safeUser,
      birthdate: safeUser?.birthdate ? new Date(safeUser.birthdate) : null,
      message: "User updated successfully",
    });
  } catch (error) {
    console.error("Error in updateUser:", error);

    if (error.code === "LIMIT_REACHED") {
      return res.status(403).json(error.payload);
    }

    if (error.code === "P2002") {
      return res.status(409).json({
        message: `User with this ${error.meta.target.join(", ")} already exists.`,
      });
    }

    if (error.code === "P2025") {
      return res.status(404).json({
        message: "User or assignment not found",
      });
    }

    res.status(500).json({
      message: "Error updating user",
      error: error.message,
    });
  }
};

// --- DELETE USER ---
// Handles DELETE /api/users/:id (Hard Delete)

// export const deleteUser = async (req, res) => {
//   let userId;
//   try {
//     userId = BigInt(req.params.id);
//   } catch {
//     return res.status(400).json({ message: "Invalid user ID" });
//   }

//   if (req.user?.id && BigInt(req.user.id) === userId) {
//     return res
//       .status(400)
//       .json({ message: "You cannot delete your own account" });
//   }

//   try {
//     // 🔥 WRAPPED IN TRANSACTION TO CLEAN UP RELATIONS, HARD-DELETE USER, AND DECREMENT LIMITS 🔥
//     await prisma.$transaction(async (tx) => {
//       // 1. Fetch user to know their role and company before deleting
//       const userToDelete = await tx.users.findUnique({
//         where: { id: userId },
//         select: { company_id: true, role_id: true },
//       });

//       if (!userToDelete) {
//         throw new Error("USER_NOT_FOUND");
//       }

//       // 2. Clean up / unlink non-cascading foreign key references
//       await tx.cleaner_assignments.deleteMany({
//         where: { cleaner_user_id: userId },
//       });
//       await tx.cleaner_assignments.updateMany({
//         where: { supervisor_id: userId },
//         data: { supervisor_id: null },
//       });
//       await tx.activity_logs.deleteMany({
//         where: { user_id: userId },
//       });
//       await tx.sessions.deleteMany({
//         where: { user_id: userId },
//       });
//       await tx.users.updateMany({
//         where: { created_by: userId },
//         data: { created_by: null },
//       });
//       await tx.hygiene_scores.updateMany({
//         where: { created_by: userId },
//         data: { created_by: null },
//       });
//       await tx.cleaner_review.updateMany({
//         where: { cleaner_user_id: userId },
//         data: { cleaner_user_id: null },
//       });
//       await tx.user_review.updateMany({
//         where: { user_id: userId },
//         data: { user_id: null },
//       });
//       await tx.user_review_qr.updateMany({
//         where: { user_id: userId },
//         data: { user_id: null },
//       });
//       await tx.sla_escalations.updateMany({
//         where: { cleaner_user_id: userId },
//         data: { cleaner_user_id: null },
//       });
//       await tx.sla_escalation_logs.updateMany({
//         where: { actor_user_id: userId },
//         data: { actor_user_id: null },
//       });
//       await tx.sla_rule_books.updateMany({
//         where: { approved_by: userId },
//         data: { approved_by: null },
//       });
//       await tx.sla_rule_books.updateMany({
//         where: { created_by: userId },
//         data: { created_by: null },
//       });
//       await tx.cleaner_penalties.updateMany({
//         where: { approver_user_id: userId },
//         data: { approver_user_id: null },
//       });
//       await tx.cleaner_penalties.updateMany({
//         where: { assigned_approver_id: userId },
//         data: { assigned_approver_id: null },
//       });
//       await tx.cleaner_penalty_logs.updateMany({
//         where: { actor_user_id: userId },
//         data: { actor_user_id: null },
//       });
//       await tx.cleaning_requests.updateMany({
//         where: { assigned_cleaner_id: userId },
//         data: { assigned_cleaner_id: null },
//       });
//       await tx.cleaning_requests.updateMany({
//         where: { supervisor_id: userId },
//         data: { supervisor_id: null },
//       });
//       await tx.cleaning_requests.updateMany({
//         where: { user_id: userId },
//         data: { user_id: null },
//       });

//       // 3. Soft delete the user (intercepted by prismaClient extension)
//       await tx.users.delete({ where: { id: userId } });

//       // 4. Sync Limits Cache
//       if (userToDelete.company_id) {
//         await syncCompanyLimitCache(tx, userToDelete.company_id, [
//           "MAX_USERS",
//           "MAX_CLEANERS",
//           "MAX_SUPERVISORS",
//         ]);
//       }
//     });

//     res.status(200).json({ message: "User deleted successfully" });
//   } catch (error) {
//     if (error.message === "USER_NOT_FOUND") {
//       return res.status(404).json({ message: "User not found" });
//     }
//     console.log("Error in deleteUser:", error);
//     res
//       .status(500)
//       .json({ message: "Error deleting user", error: error.message });
//   }
// };

export const deleteUser = async (req, res) => {
  let userId;
  try {
    userId = BigInt(req.params.id);
  } catch {
    return res.status(400).json({ message: "Invalid user ID" });
  }

  if (req.user?.id && BigInt(req.user.id) === userId) {
    return res
      .status(400)
      .json({ message: "You cannot delete your own account" });
  }

  const deleteMode =
    String(req.query?.mode || req.body?.mode || "hard").toLowerCase() === "soft"
      ? "soft"
      : "hard";

  try {
    const deletedUser = await prisma.$transaction(
      async (tx) => {
        // 1. Fetch user to know their role and company before deleting
        const userToDelete = await tx.users.findUnique({
          where: { id: userId },
          select: { company_id: true, role_id: true, deleted_at: true },
        });

        if (!userToDelete || userToDelete.deleted_at) {
          throw new Error("USER_NOT_FOUND");
        }

        if (deleteMode === "soft") {
          // Soft delete: mark deleted_at, revoke sessions/tokens, keep activity & logs intact
          await tx.sessions.deleteMany({ where: { user_id: userId } });
          await tx.refresh_tokens.deleteMany({ where: { user_id: userId } });
          await tx.cleaner_assignments.updateMany({
            where: { cleaner_user_id: userId, deleted_at: null },
            data: { deleted_at: new Date(), status: "unassigned" },
          });
          await tx.cleaner_assignments.updateMany({
            where: { supervisor_id: userId, deleted_at: null },
            data: { supervisor_id: null },
          });
          await tx.users.update({
            where: { id: userId },
            data: { deleted_at: new Date() },
          });
        } else {
          // 2. Clean up / unlink non-cascading foreign key references
          await tx.cleaner_assignments.deleteMany({
            where: { cleaner_user_id: userId },
          });
          await tx.cleaner_assignments.updateMany({
            where: { supervisor_id: userId },
            data: { supervisor_id: null },
          });
          await tx.activity_logs.deleteMany({
            where: { user_id: userId },
          });
          await tx.sessions.deleteMany({
            where: { user_id: userId },
          });
          await tx.users.updateMany({
            where: { created_by: userId },
            data: { created_by: null },
          });
          await tx.hygiene_scores.updateMany({
            where: { created_by: userId },
            data: { created_by: null },
          });
          await tx.cleaner_review.updateMany({
            where: { cleaner_user_id: userId },
            data: { cleaner_user_id: null },
          });
          await tx.user_review.updateMany({
            where: { user_id: userId },
            data: { user_id: null },
          });
          await tx.user_review_qr.updateMany({
            where: { user_id: userId },
            data: { user_id: null },
          });
          await tx.sla_escalations.updateMany({
            where: { cleaner_user_id: userId },
            data: { cleaner_user_id: null },
          });
          await tx.sla_escalation_logs.updateMany({
            where: { actor_user_id: userId },
            data: { actor_user_id: null },
          });
          await tx.sla_rule_books.updateMany({
            where: { approved_by: userId },
            data: { approved_by: null },
          });
          await tx.sla_rule_books.updateMany({
            where: { created_by: userId },
            data: { created_by: null },
          });
          await tx.cleaner_penalties.updateMany({
            where: { approver_user_id: userId },
            data: { approver_user_id: null },
          });
          await tx.cleaner_penalties.updateMany({
            where: { assigned_approver_id: userId },
            data: { assigned_approver_id: null },
          });
          await tx.cleaner_penalty_logs.updateMany({
            where: { actor_user_id: userId },
            data: { actor_user_id: null },
          });
          await tx.cleaning_requests.updateMany({
            where: { assigned_cleaner_id: userId },
            data: { assigned_cleaner_id: null },
          });
          await tx.cleaning_requests.updateMany({
            where: { supervisor_id: userId },
            data: { supervisor_id: null },
          });
          await tx.cleaning_requests.updateMany({
            where: { user_id: userId },
            data: { user_id: null },
          });

          // 3. Hard delete the user (cascades shift_assignments, refresh_tokens, saved_locations, etc.)
          await tx.users.delete({ where: { id: userId } });
        }

        return userToDelete;
      },
      { maxWait: 10000, timeout: 20000 },
    );

    // Best-effort cache sync AFTER commit
    if (deletedUser?.company_id) {
      await syncCompanyLimitCache(prisma, deletedUser.company_id, [
        "MAX_USERS",
        "MAX_ADMINS",
        "MAX_CLEANERS",
        "MAX_SUPERVISORS",
      ]).catch((err) => console.error("Limit cache sync failed:", err));
    }

    res.status(200).json({ message: "User deleted successfully" });
  } catch (error) {
    if (error.message === "USER_NOT_FOUND") {
      return res.status(404).json({ message: "User not found" });
    }
    console.log("Error in deleteUser:", error);
    res
      .status(500)
      .json({ message: "Error deleting user", error: error.message });
  }
};


export const updateProfile = async (req, res) => {
  try {
    // 🔐 userId MUST come from auth middleware
    const userId = BigInt(req.user.id);

    const { name, email, phone, currentPassword, newPassword } = req.body;

    const updateData = {
      updated_at: new Date(),
    };

    if (name) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone; 

    // Handle Email Update
    if (email) {
      const existingUser = await prisma.users.findUnique({
        where: { email },
        select: { id: true }
      });

      if (existingUser && existingUser.id !== userId) {
        return res.status(400).json({
          success: false,
          message: "This email is already in use by another account.",
        });
      }
      updateData.email = email;
    }

    // Handle Password Update
    const isChangingPassword = currentPassword || newPassword;

    if (isChangingPassword) {
      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          message: "Current password and new password are required to change password.",
        });
      }

      if (newPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: "Password must be at least 6 characters long.",
        });
      }

      const user = await prisma.users.findUnique({
        where: { id: userId },
        select: { password: true },
      });

      if (!user || !user.password) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      // bcryptjs compare works identically
      const isValid = await bcrypt.compare(currentPassword, user.password);
      if (!isValid) {
        return res.status(401).json({
          success: false,
          message: "Current password is incorrect.",
        });
      }

      // bcryptjs hash works identically
      updateData.password = await bcrypt.hash(newPassword, 10);
    }

    const updatedUser = await prisma.users.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role_id: true,
      },
    });

    const safeUser = {
      ...updatedUser,
      id: updatedUser.id.toString(),
    };

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: safeUser,
    });

  } catch (error) {
    console.error("updateProfile Error:", error);
    return res.status(500).json({
      success: false,
      message: "An error occurred while updating the profile.",
    });
  }
};