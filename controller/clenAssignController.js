import prisma from "../config/prismaClient.mjs";
import RBACFilterService from "../utils/rbacFilterService.js";
import { serializeBigInt } from "../utils/serializer.js";

// export const getAllAssignments = async (req, res) => {
//   try {

//     const user = req.user;
//     // Fetch assignments with locations
//     console.log('hitting get assignment')
//     console.log('in get all assignment');
//     const { company_id, role_id } = req.query;

//     if (!company_id) {
//       return res.status(400).json({
//         status: "error",
//         message: "company_id query parameter is required."
//       });
//     }

//     let whereClause = {};

//     if (req.user.role_id === 3) {
//       console.log("Supervisor - excluding other supervisors");
//       whereClause.role_id = {
//         not: 3  // Exclude role_id 3 (supervisors)
//       };
//     }

//     console.log(req.query, "req query");
//     // console.log(req.user, "req user");
//     if (company_id) {
//       whereClause.company_id = company_id;
//     }

//     if (role_id && role_id !== 'undefined') {
//       const requestedRoleId = parseInt(role_id);

//       // If supervisor is filtering, make sure they can't override the exclusion
//       if (req.user.role_id === 3 && requestedRoleId === 3) {
//         console.log("Supervisor cannot filter to see other supervisors");
//         // Don't apply this filter - keep the NOT filter
//       } else {
//         whereClause.role_id = requestedRoleId;
//       }
//     }

//     const filteredLocationIds = await RBACFilterService.getLocationFilter(user, "cleaner_activity")
//     console.log(filteredLocationIds, "filteredlocations ")

//     whereClause = {
//       ...whereClause,
//       ...filteredLocationIds
//     }

//     console.log("final where cause", whereClause)

//     const assignments = await prisma.cleaner_assignments.findMany({
//       where: whereClause,
//       include: {
//         locations: true,
//         role: {
//           select: {
//             id: true,
//             name: true
//           }
//         }
//       },

//       orderBy: { id: "desc" },
//     });

//     console.log(company_id, "company_id");
//     // console.log(assignments, "in ass")
//     // Collect user IDs
//     const userIds = assignments.map((a) => a.cleaner_user_id);

//     // Fetch users
//     const users = await prisma.users.findMany({
//       where: { id: { in: userIds } },
//       select: { id: true, name: true, email: true }, // pick only what you need
//     });

//     // Map userId → user object
//     const userMap = Object.fromEntries(users.map((u) => [u.id.toString(), u]));

//     // Attach user to each assignment
//     const assignmentsWithUsers = assignments.map((a) => ({
//       ...a,
//       user: userMap[a.cleaner_user_id.toString()] || null,
//     }));

//     console.log(assignmentsWithUsers.length, "assignment with user length")
//     // console.log(assignmentsWithUsers, "assigned  users ");
//     res.status(200).json({
//       status: "success",
//       message: "Assignments retrieved successfully.",
//       data: serializeBigInt(assignmentsWithUsers),
//     });
//   } catch (error) {
//     console.error("Error fetching assignments:", error);
//     res.status(500).json({ status: "error", message: "Internal Server Error" });
//   }
// };

const ACTIVE_SECTION_SELECT = {
  where: { deleted_at: null, status: "assigned" },
  select: { id: true, section_name: true, status: true, assigned_at: true },
};

const normalizeSectionNames = (rawSections) => {
  if (!Array.isArray(rawSections) || rawSections.length === 0) return ["ALL"];
  const cleaned = [
    ...new Set(
      rawSections
        .map((s) => String(s || "").trim())
        .filter(Boolean),
    ),
  ];
  return cleaned.length > 0 ? cleaned : ["ALL"];
};

const attachSectionFields = (assignment) => {
  const sectionAssignments = Array.isArray(assignment.section_assignments)
    ? assignment.section_assignments
    : [];
  return {
    ...assignment,
    section_assignments: sectionAssignments,
    assigned_section_names:
      sectionAssignments.length > 0
        ? sectionAssignments.map((s) => s.section_name)
        : ["ALL"],
  };
};

const syncAssignmentSections = async (tx, assignmentId, companyId, rawSections) => {
  const now = new Date();
  await tx.cleaner_assignment_sections.updateMany({
    where: {
      assignment_id: BigInt(assignmentId),
      deleted_at: null,
    },
    data: {
      status: "released",
      released_at: now,
      deleted_at: now,
      updated_at: now,
    },
  });

  const sections = normalizeSectionNames(rawSections);
  await tx.cleaner_assignment_sections.createMany({
    data: sections.map((sectionName) => ({
      assignment_id: BigInt(assignmentId),
      company_id: BigInt(companyId),
      section_name: sectionName,
      status: "assigned",
      assigned_at: now,
    })),
  });
};

export const getAllAssignments = async (req, res) => {
  try {
    const user = req.user;

    // --- 1. PAGINATION ---
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 15;
    const skip = (page - 1) * limit;
    const { company_id, role_id } = req.query;

    if (!company_id) {
      return res
        .status(400)
        .json({ status: "error", message: "company_id required." });
    }

    let whereClause = { deleted_at: null }; // Ensure we only get active assignments

    if (req.user.role_id === 3) {
      whereClause.role_id = { not: 3 };
    }
    if (company_id) {
      whereClause.company_id = company_id;
    }
    if (role_id && role_id !== "undefined") {
      const requestedRoleId = parseInt(role_id);
      if (!(req.user.role_id === 3 && requestedRoleId === 3)) {
        whereClause.role_id = requestedRoleId;
      }
    }

    const filteredLocationIds = await RBACFilterService.getLocationFilter(
      user,
      "cleaner_activity",
    );
    whereClause = { ...whereClause, ...filteredLocationIds };

    // --- 2. COUNT & FETCH ---
    const totalRecords = await prisma.cleaner_assignments.count({
      where: whereClause,
    });

    const assignments = await prisma.cleaner_assignments.findMany({
      where: whereClause,
      skip,
      take: limit,
      orderBy: { id: "desc" },
      // SELECT ONLY WHAT IS NEEDED
      select: {
        id: true,
        status: true,
        assigned_on: true,
        assigned_sections: true,
        locations: {
          select: { name: true }, // Only get location name
        },
        role: {
          select: { name: true }, // Only get role name
        },
        cleaner_user: {
          select: { name: true, phone: true }, // Only get user name and phone
        },
        section_assignments: ACTIVE_SECTION_SELECT,
      },
    });

    // --- 3. LEAN MAP ---
    // Prisma returns the nested objects directly now, no extra mapping needed!
    const result = assignments.map((a) =>
      attachSectionFields({
        ...a,
        id: a.id.toString(),
        user: a.cleaner_user, // Directly map the user object from the relation
        locations: a.locations,
        role: a.role,
      }),
    );

    res.status(200).json({
      status: "success",
      data: serializeBigInt(result),
      pagination: {
        total: totalRecords,
        page,
        limit,
        last_page: Math.ceil(totalRecords / limit) || 1,
      },
    });
  } catch (error) {
    console.error("Error fetching assignments:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};

// export const getAllAssignments = async (req, res) => {
//   try {
//     const user = req.user;

//     // --- 1. EXTRACT PAGINATION PARAMS ---
//     const page = parseInt(req.query.page) || 1;
//     const limit = parseInt(req.query.limit) || 15;
//     const skip = (page - 1) * limit;

//     const { company_id, role_id } = req.query;

//     if (!company_id) {
//       return res.status(400).json({
//         status: "error",
//         message: "company_id query parameter is required."
//       });
//     }

//     // ✅ ADDED: Initialize whereClause to explicitly exclude soft-deleted records
//     let whereClause = { deleted_at: null };

//     if (req.user.role_id === 3) {
//       whereClause.role_id = { not: 3 };
//     }

//     if (company_id) {
//       whereClause.company_id = company_id;
//     }

//     if (role_id && role_id !== 'undefined') {
//       const requestedRoleId = parseInt(role_id);
//       if (!(req.user.role_id === 3 && requestedRoleId === 3)) {
//         whereClause.role_id = requestedRoleId;
//       }
//     }

//     const filteredLocationIds = await RBACFilterService.getLocationFilter(user, "cleaner_activity");

//     whereClause = {
//       ...whereClause,
//       ...filteredLocationIds
//     };

//     // --- 2. GET TOTAL COUNT (Now automatically respects deleted_at: null) ---
//     const totalRecords = await prisma.cleaner_assignments.count({
//       where: whereClause,
//     });

//     // --- 3. FETCH WITH SKIP & TAKE (Now automatically respects deleted_at: null) ---
//     const assignments = await prisma.cleaner_assignments.findMany({
//       where: whereClause,
//       skip: skip,
//       take: limit,
//       include: {
//         locations: true,
//         role: {
//           select: { id: true, name: true }
//         }
//       },
//       orderBy: { id: "desc" },
//     });

//     // Collect user IDs
//     const userIds = assignments.map((a) => a.cleaner_user_id);

//     // Fetch users
//     const users = await prisma.users.findMany({
//       where: { id: { in: userIds } },
//       select: { id: true, name: true, email: true },
//     });

//     // Map userId → user object
//     const userMap = Object.fromEntries(users.map((u) => [u.id.toString(), u]));

//     // Attach user to each assignment
//     const assignmentsWithUsers = assignments.map((a) => ({
//       ...a,
//       user: userMap[a.cleaner_user_id.toString()] || null,
//     }));

//     // --- 4. RETURN DATA AND PAGINATION METADATA ---
//     res.status(200).json({
//       status: "success",
//       message: "Assignments retrieved successfully.",
//       data: serializeBigInt(assignmentsWithUsers),
//       pagination: {
//         total: totalRecords,
//         page: page,
//         limit: limit,
//         last_page: Math.ceil(totalRecords / limit) || 1
//       }
//     });
//   } catch (error) {
//     console.error("Error fetching assignments:", error);
//     res.status(500).json({ status: "error", message: "Internal Server Error" });
//   }
// };

export const getAssignmentByCleanerUserId = async (req, res) => {
  try {
    // const cleanerUserId = parseInt(req.params.id);
    const { cleaner_user_id } = req.params;
    const cleanerUserId = parseInt(cleaner_user_id);

    if (isNaN(cleanerUserId)) {
      return res.status(400).json({
        status: "error",
        message: "Invalid cleaner_user_id provided.",
      });
    }

    console.log(cleanerUserId, "cleaner_user_id");

    const assignments = await prisma.cleaner_assignments.findMany({
      where: { cleaner_user_id: cleanerUserId },
      include: {
        locations: true,
        section_assignments: ACTIVE_SECTION_SELECT,
      },
      orderBy: { id: "asc" },
    });

    console.log(assignments.length, assignments.length === 0);
    if (assignments.length === 0) {
      return res.status(200).json({
        status: "success",
        message: "Query ran successfully but no assignments found.",
        data: [],
      });
    }

    res.status(200).json({
      status: "success",
      message: "Assignments retrieved successfully.",
      data: serializeBigInt(assignments.map(attachSectionFields)),
    });
  } catch (error) {
    console.error("Error fetching assignments by cleaner_user_id:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};

// controller/assignmentController.js (or wherever your assignment controllers are)

export const getAssignmentById = async (req, res) => {
  try {
    const { id } = req.params;
    const { company_id } = req.query;

    // Input validation
    if (!id || isNaN(id)) {
      return res.status(400).json({
        status: "error",
        message: "Invalid assignment ID provided",
      });
    }

    // Build where clause
    let whereClause = {
      id: BigInt(id),
    };

    // Add company filter if provided
    if (company_id) {
      whereClause.company_id = BigInt(company_id);
    }

    const assignment = await prisma.cleaner_assignments.findUnique({
      where: whereClause,
      include: {
        // Include user details
        cleaner_user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: {
              select: {
                name: true,
              },
            },
          },
        },
        // Include location details
        locations: {
          select: {
            id: true,
            name: true,
            latitude: true,
            longitude: true,
            location_types: {
              select: {
                name: true,
              },
            },
          },
        },
        // Include supervisor details
        supervisor: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        section_assignments: ACTIVE_SECTION_SELECT,
      },
    });

    if (!assignment) {
      return res.status(404).json({
        status: "error",
        message: "Assignment not found",
      });
    }

    // Serialize BigInt values
    const serializedAssignment = JSON.parse(
      JSON.stringify(assignment, (key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    );

    res.json({
      status: "success",
      data: attachSectionFields(serializedAssignment),
      message: "Assignment retrieved successfully",
    });
  } catch (error) {
    console.error("Get assignment by ID error:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to fetch assignment",
      detail:
        process.env.NODE_ENV === "development"
          ? error.message
          : "Internal server error",
    });
  }
};

// export const createAssignment = async (req, res) => {
//   console.log("in create assignments");
//   try {
//     const { cleaner_user_id, company_id, location_ids, status, role_id } = req.body;

//     console.log(req.body, "assignment create req body")
//     console.log('after req.body ');

//     // --- Validation ---
//     if (
//       !cleaner_user_id ||
//       !company_id ||
//       !location_ids ||
//       !Array.isArray(location_ids) ||
//       location_ids.length === 0
//     ) {
//       return res.status(400).json({
//         status: "error",
//         message:
//           "Missing required fields: cleaner_user_id, company_id, and a non-empty array of location_ids.",
//       });
//     }

//     // --- Fetch the locations ---
//     const locations = await prisma.locations.findMany({
//       where: {
//         id: { in: location_ids.map((id) => BigInt(id)) },
//       },
//       select: { id: true, name: true, type_id: true },
//     });

//     if (locations.length !== location_ids.length) {
//       return res.status(404).json({
//         status: "error",
//         message: "One or more selected locations could not be found.",
//       });
//     }

//     // ✅ Check for existing assignments
//     const existingAssignments = await prisma.cleaner_assignments.findMany({
//       where: {
//         cleaner_user_id: BigInt(cleaner_user_id),
//         location_id: { in: location_ids.map((id) => BigInt(id)) },
//         company_id: BigInt(company_id),
//         status: 'assigned'
//       },
//       select: { location_id: true },
//     });

//     const existingLocationIds = existingAssignments.map((a) => a.location_id.toString());

//     // Filter out locations that already have assignments
//     const locationsToAssign = locations.filter(
//       (loc) => !existingLocationIds.includes(loc.id.toString())
//     );

//     if (locationsToAssign.length === 0) {
//       return res.status(400).json({
//         status: "error",
//         message: "This cleaner is already assigned to all selected locations.",
//         existingAssignments: existingLocationIds,
//       });
//     }

//     // Prepare data for new assignments only
//     const assignmentsToCreate = locationsToAssign.map((location) => ({
//       name: location.name,
//       cleaner_user_id: BigInt(cleaner_user_id),
//       company_id: BigInt(company_id),
//       type_id: location.type_id,
//       location_id: location.id,
//       status: status || "unassigned",
//       role_id: role_id
//     }));

//     // --- Bulk insert ---
//     const result = await prisma.cleaner_assignments.createMany({
//       data: assignmentsToCreate,
//     });

//     console.log(result, "result");

//     // Prepare response message
//     const skippedCount = locations.length - locationsToAssign.length;
//     let message = `${result.count} assignment(s) created successfully.`;

//     if (skippedCount > 0) {
//       message += ` ${skippedCount} location(s) skipped (already assigned).`;
//     }

//     res.status(201).json({
//       status: "success",
//       message: message,
//       data: {
//         created: result.count,
//         skipped: skippedCount,
//         skippedLocationIds: existingLocationIds,
//       },
//     });
//   } catch (error) {
//     console.error("Error creating assignments:", error);
//     res.status(500).json({
//       status: "error",
//       message: "Internal Server Error",
//       detail: process.env.NODE_ENV === 'development' ? error.message : undefined
//     });
//   }
// };

export const createAssignment = async (req, res) => {
  try {
    const {
      cleaner_user_id,
      company_id,
      location_ids,
      type_ids,
      type_id,
      status,
      role_id,
      assigned_sections,
      location_sections_map,
      sections,
      location_sections,
    } = req.body;
    const caller = req.user;

    if (!cleaner_user_id || !company_id || !role_id) {
      return res
        .status(400)
        .json({ status: "error", message: "Missing required fields." });
    }

    const typesArray =
      type_ids ||
      (type_id ? (Array.isArray(type_id) ? type_id : [type_id]) : []);
    const hasLocations =
      location_ids && Array.isArray(location_ids) && location_ids.length > 0;
    const hasTypes =
      typesArray && Array.isArray(typesArray) && typesArray.length > 0;

    if (!hasLocations && !hasTypes)
      return res.status(400).json({
        status: "error",
        message: "Provide location_ids OR type_ids.",
      });
    if (hasLocations && hasTypes)
      return res
        .status(400)
        .json({ status: "error", message: "Cannot provide both." });

    const parsedRoleId = parseInt(role_id);

    // --- 🚨 SECURITY AUTHORIZATION CHECK 🚨 ---
    // (Existing RBAC logic remains untouched)
    if (caller.role_id !== 1 && caller.role_id !== 2) {
      const callerAllowedBigInts =
        await RBACFilterService.getAuthorizedLocationIds(
          caller.id,
          caller.company_id,
        );
      const callerAllowedIds = callerAllowedBigInts.map((id) => id.toString());
      if (
        hasLocations &&
        location_ids.some(
          (reqLocId) => !callerAllowedIds.includes(reqLocId.toString()),
        )
      ) {
        return res.status(403).json({
          status: "error",
          message: "Forbidden: Unauthorized location.",
        });
      }
      if (hasTypes)
        return res.status(403).json({
          status: "error",
          message: "Forbidden: Broad access restricted.",
        });
    }

    // --- 🚨 RELATIONSHIP LIMIT CHECK (MAX_WASHROOMS_PER_CLEANER) 🚨 ---
    const cleanerAssignedCount = await prisma.cleaner_assignments.count({
      where: {
        cleaner_user_id: BigInt(cleaner_user_id),
        status: "assigned",
        deleted_at: null,
      },
    });

    const maxPerCleanerLimit = await prisma.system_limits.findFirst({
      where: {
        limit_key: "MAX_WASHROOMS_PER_CLEANER",
        company_id: BigInt(company_id),
        is_enabled: true,
      },
    });

    const newItemsCount = hasLocations
      ? location_ids.length
      : typesArray.length;

    if (
      maxPerCleanerLimit &&
      cleanerAssignedCount + newItemsCount > maxPerCleanerLimit.limit_value
    ) {
      return res.status(403).json({
        status: "error",
        message: `Limit Exceeded: This cleaner can only handle ${maxPerCleanerLimit.limit_value} assignments.`,
      });
    }

    // --- SCENARIO A: TYPE-BASED ASSIGNMENT ---
    if (hasTypes) {
      const existingTypeAssignments = await prisma.cleaner_assignments.findMany(
        {
          where: {
            cleaner_user_id: BigInt(cleaner_user_id),
            type_id: { in: typesArray.map((id) => BigInt(id)) },
            company_id: BigInt(company_id),
            status: "assigned",
          },
        },
      );

      const existingTypeIds = existingTypeAssignments.map((a) =>
        a.type_id.toString(),
      );
      const typesToAssign = typesArray.filter(
        (id) => !existingTypeIds.includes(id.toString()),
      );

      if (typesToAssign.length === 0)
        return res
          .status(400)
          .json({ status: "error", message: "User is already assigned." });

      const zoneRecords = await prisma.location_types.findMany({
        where: { id: { in: typesToAssign.map((id) => BigInt(id)) } },
        select: { id: true, name: true },
      });

      const assignmentsToCreate = typesToAssign.map((typeId) => {
        const matchingZone = zoneRecords.find(
          (z) => z.id.toString() === typeId.toString(),
        );
        return {
          name: matchingZone ? matchingZone.name : "Zone Assignment",
          cleaner_user_id: BigInt(cleaner_user_id),
          company_id: BigInt(company_id),
          type_id: BigInt(typeId),
          location_id: null,
          status: status || "assigned",
          role_id: parsedRoleId,
        };
      });

      const result = await prisma.cleaner_assignments.createMany({
        data: assignmentsToCreate,
      });
      return res.status(201).json({
        status: "success",
        message: `${result.count} zone assignment(s) created.`,
        data: { created: result.count },
      });
    }

    // --- SCENARIO B: LOCATION-BASED ASSIGNMENT ---
    const locations = await prisma.locations.findMany({
      where: { id: { in: location_ids.map((id) => BigInt(id)) } },
      select: { id: true, name: true },
    });

    const existingAssignments = await prisma.cleaner_assignments.findMany({
      where: {
        cleaner_user_id: BigInt(cleaner_user_id),
        location_id: { in: location_ids.map((id) => BigInt(id)) },
        company_id: BigInt(company_id),
        status: "assigned",
      },
      select: { location_id: true },
    });

    const existingLocationIds = existingAssignments.map((a) =>
      a.location_id.toString(),
    );
    const locationsToAssign = locations.filter(
      (loc) => !existingLocationIds.includes(loc.id.toString()),
    );

    if (locationsToAssign.length === 0)
      return res
        .status(400)
        .json({ status: "error", message: "Already assigned." });

    const createdCount = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const location of locationsToAssign) {
        let legacySections = [];
        if (location_sections_map && location_sections_map[location.id.toString()]) {
          legacySections = location_sections_map[location.id.toString()];
        } else if (Array.isArray(assigned_sections)) {
          legacySections = assigned_sections;
        }

        const created = await tx.cleaner_assignments.create({
          data: {
            name: location.name,
            cleaner_user_id: BigInt(cleaner_user_id),
            company_id: BigInt(company_id),
            type_id: null,
            location_id: location.id,
            assigned_sections: Array.isArray(legacySections)
              ? legacySections.map((s) => Number(s)).filter((n) => !isNaN(n))
              : [],
            status: status || "assigned",
            role_id: parsedRoleId,
          },
        });

        const dynamicSections =
          (location_sections && location_sections[location.id.toString()]) ||
          sections ||
          ["ALL"];
        await syncAssignmentSections(tx, created.id, company_id, dynamicSections);
        count += 1;
      }
      return count;
    });

    res.status(201).json({
      status: "success",
      message: `${createdCount} location assignment(s) created.`,
      data: { created: createdCount },
    });
  } catch (error) {
    console.error("Error creating assignments:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};

export const updateAssignment = async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res
        .status(400)
        .json({ status: "error", message: "Invalid ID provided." });
    }

    const { name, cleaner_user_id, company_id, type_id, location_id, status, assigned_sections, sections } =
      req.body;

    const updatedAssignment = await prisma.$transaction(async (tx) => {
      const updated = await tx.cleaner_assignments.update({
        where: { id },
        data: {
          name,
          cleaner_user_id: cleaner_user_id
            ? parseInt(cleaner_user_id)
            : undefined,
          company_id: company_id ? parseInt(company_id) : undefined,
          type_id: type_id ? parseInt(type_id) : undefined,
          location_id: location_id ? parseInt(location_id) : undefined,
          assigned_sections: Array.isArray(assigned_sections)
            ? assigned_sections.map((s) => Number(s)).filter((n) => !isNaN(n))
            : undefined,
          status,
          updated_at: new Date(),
        },
      });

      if (Array.isArray(sections)) {
        await syncAssignmentSections(tx, updated.id, updated.company_id, sections);
      }

      return tx.cleaner_assignments.findUnique({
        where: { id: updated.id },
        include: { section_assignments: ACTIVE_SECTION_SELECT },
      });
    });

    res.status(200).json({
      status: "success",
      message: "Assignment updated successfully.",
      data: serializeBigInt(attachSectionFields(updatedAssignment)),
    });
  } catch (error) {
    // Handle cases where the record to update doesn't exist
    if (error.code === "P2025") {
      return res
        .status(404)
        .json({ status: "error", message: "Assignment not found." });
    }
    console.error("Error updating assignment:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};

export const deleteAssignment = async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res
        .status(400)
        .json({ status: "error", message: "Invalid ID provided." });
    }

    await prisma.cleaner_assignments.delete({
      where: { id },
    });

    res
      .status(200)
      .json({ status: "success", message: "Assignment deleted successfully." });
  } catch (error) {
    // Handle cases where the record to delete doesn't exist
    if (error.code === "P2025") {
      return res
        .status(404)
        .json({ status: "error", message: "Assignment not found." });
    }
    console.error("Error deleting assignment:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};

// export const createAssignmentsForLocation = async (req, res) => {
//   console.log("in create assignments for location", req.body);
//   try {
//     const { location_id, cleaner_user_ids, company_id, status, role_id } = req.body;
//     console.log(req.body, "req.body");
//     // --- Validation ---
//     if (
//       !location_id ||
//       !company_id ||
//       !cleaner_user_ids ||
//       !Array.isArray(cleaner_user_ids) ||
//       cleaner_user_ids.length === 0 ||
//       !role_id // ✅ Validate role_id
//     ) {
//       return res.status(400).json({
//         status: "error",
//         message:
//           "Missing required fields: location_id, company_id, and a non-empty array of cleaner_user_ids.",
//       });
//     }

//     // --- Fetch the location ---
//     const location = await prisma.locations.findUnique({
//       where: { id: BigInt(location_id) },
//       select: { id: true, name: true, type_id: true },
//     });

//     if (!location) {
//       return res.status(404).json({
//         status: "error",
//         message: "Location not found.",
//       });
//     }

//     // ✅ Check for existing assignments
//     const existingAssignments = await prisma.cleaner_assignments.findMany({
//       where: {
//         location_id: BigInt(location_id),
//         cleaner_user_id: { in: cleaner_user_ids.map((id) => BigInt(id)) },
//         company_id: BigInt(company_id),
//       },
//       select: { cleaner_user_id: true },
//     });

//     const existingCleanerIds = existingAssignments.map((a) => a.cleaner_user_id.toString());

//     // Filter out cleaners who are already assigned
//     const cleanersToAssign = cleaner_user_ids.filter(
//       (cleanerId) => !existingCleanerIds.includes(cleanerId.toString())
//     );

//     if (cleanersToAssign.length === 0) {
//       return res.status(400).json({
//         status: "error",
//         message: "All selected cleaners are already assigned to this location.",
//         existingAssignments: existingCleanerIds,
//       });
//     }

//     // Prepare assignments for new cleaners only
//     const assignmentsToCreate = cleanersToAssign.map((cleanerId) => ({
//       name: location.name,
//       cleaner_user_id: BigInt(cleanerId),
//       company_id: BigInt(company_id),
//       type_id: location.type_id,
//       location_id: location.id,
//       role_id: role_id, // ✅ Store role_id
//       status: status || "assigned",
//     }));

//     // --- Bulk insert ---
//     const result = await prisma.cleaner_assignments.createMany({
//       data: assignmentsToCreate,
//     });

//     // Prepare response message
//     const skippedCount = cleaner_user_ids.length - cleanersToAssign.length;
//     let message = `${result.count} cleaner(s) assigned successfully.`;

//     if (skippedCount > 0) {
//       message += ` ${skippedCount} cleaner(s) skipped (already assigned).`;
//     }

//     res.status(201).json({
//       status: "success",
//       message: message,
//       data: {
//         created: result.count,
//         skipped: skippedCount,
//         skippedCleanerIds: existingCleanerIds,
//       },
//     });
//   } catch (error) {
//     console.error("Error creating assignments for location:", error);
//     res.status(500).json({
//       status: "error",
//       message: "Internal Server Error",
//       detail: process.env.NODE_ENV === 'development' ? error.message : undefined
//     });
//   }
// };

export const createAssignmentsForLocation = async (req, res) => {
  try {
    const {
      location_id,
      cleaner_user_ids,
      company_id,
      status,
      role_id,
      assigned_sections,
      cleaner_sections_map,
      sections,
      cleaner_sections,
    } = req.body;
    const caller = req.user;

    // --- 1. Validation ---
    if (
      !location_id ||
      !company_id ||
      !cleaner_user_ids ||
      !Array.isArray(cleaner_user_ids) ||
      cleaner_user_ids.length === 0 ||
      !role_id
    ) {
      return res
        .status(400)
        .json({ status: "error", message: "Missing required fields." });
    }

    const parsedRoleId = parseInt(role_id);

    // --- 2. 🚨 SECURITY AUTHORIZATION CHECK 🚨 ---
    if (caller.role_id !== 1 && caller.role_id !== 2) {
      const callerAllowedBigInts =
        await RBACFilterService.getAuthorizedLocationIds(
          caller.id,
          caller.company_id,
        );
      const callerAllowedIds = callerAllowedBigInts.map((id) => id.toString());

      if (!callerAllowedIds.includes(location_id.toString())) {
        return res.status(403).json({
          status: "error",
          message:
            "Forbidden: You are trying to assign users to a location you do not manage.",
        });
      }
    }

    const location = await prisma.locations.findUnique({
      where: { id: BigInt(location_id) },
      select: { id: true, name: true },
    });

    if (!location) {
      return res
        .status(404)
        .json({ status: "error", message: "Location not found." });
    }

    const existingAssignments = await prisma.cleaner_assignments.findMany({
      where: {
        location_id: BigInt(location_id),
        cleaner_user_id: { in: cleaner_user_ids.map((id) => BigInt(id)) },
        company_id: BigInt(company_id),
        status: "assigned",
      },
      select: { cleaner_user_id: true },
    });

    const existingCleanerIds = existingAssignments.map((a) =>
      a.cleaner_user_id.toString(),
    );
    const cleanersToAssign = cleaner_user_ids.filter(
      (id) => !existingCleanerIds.includes(id.toString()),
    );

    if (cleanersToAssign.length === 0) {
      return res.status(400).json({
        status: "error",
        message: "All selected users are already assigned to this location.",
        existingAssignments: existingCleanerIds,
      });
    }

    // --- 🚨 3. LIMIT CHECKS 🚨 ---

    // Check A: MAX_CLEANERS_PER_WASHROOM
    const maxPerWashroomLimit = await prisma.system_limits.findFirst({
      where: {
        limit_key: "MAX_CLEANERS_PER_WASHROOM",
        company_id: BigInt(company_id),
        is_enabled: true,
      },
    });

    if (maxPerWashroomLimit) {
      const currentCleanersAtLocation = await prisma.cleaner_assignments.count({
        where: {
          location_id: BigInt(location_id),
          status: "assigned",
          deleted_at: null,
        },
      });

      if (
        currentCleanersAtLocation + cleanersToAssign.length >
        maxPerWashroomLimit.limit_value
      ) {
        return res.status(403).json({
          status: "error",
          message: `Limit Exceeded: This washroom can only have a maximum of ${maxPerWashroomLimit.limit_value} cleaners assigned. Currently has ${currentCleanersAtLocation}.`,
        });
      }
    }

    // Check B: MAX_WASHROOMS_PER_CLEANER (Check for each cleaner individually)
    const maxPerCleanerLimit = await prisma.system_limits.findFirst({
      where: {
        limit_key: "MAX_WASHROOMS_PER_CLEANER",
        company_id: BigInt(company_id),
        is_enabled: true,
      },
    });

    if (maxPerCleanerLimit) {
      for (const cleanerId of cleanersToAssign) {
        const cleanerAssignedCount = await prisma.cleaner_assignments.count({
          where: {
            cleaner_user_id: BigInt(cleanerId),
            status: "assigned",
            deleted_at: null,
          },
        });

        if (cleanerAssignedCount + 1 > maxPerCleanerLimit.limit_value) {
          return res.status(403).json({
            status: "error",
            message: `Limit Exceeded: User ID ${cleanerId} has already reached their maximum limit of ${maxPerCleanerLimit.limit_value} washrooms.`,
          });
        }
      }
    }
    // --- END LIMIT CHECKS ---

    const createdCount = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const cleanerId of cleanersToAssign) {
        let legacySections = [];
        if (cleaner_sections_map && cleaner_sections_map[cleanerId.toString()]) {
          legacySections = cleaner_sections_map[cleanerId.toString()];
        } else if (Array.isArray(assigned_sections)) {
          legacySections = assigned_sections;
        }

        const created = await tx.cleaner_assignments.create({
          data: {
            name: location.name,
            cleaner_user_id: BigInt(cleanerId),
            company_id: BigInt(company_id),
            type_id: null,
            location_id: location.id,
            assigned_sections: Array.isArray(legacySections)
              ? legacySections.map((s) => Number(s)).filter((n) => !isNaN(n))
              : [],
            role_id: parsedRoleId,
            status: status || "assigned",
          },
        });

        const dynamicSections =
          (cleaner_sections && cleaner_sections[cleanerId.toString()]) ||
          sections ||
          ["ALL"];
        await syncAssignmentSections(tx, created.id, company_id, dynamicSections);
        count += 1;
      }
      return count;
    });

    const skippedCount = cleaner_user_ids.length - cleanersToAssign.length;
    let message = `${createdCount} user(s) assigned successfully.`;
    if (skippedCount > 0)
      message += ` ${skippedCount} user(s) skipped (already assigned).`;

    res.status(201).json({
      status: "success",
      message: message,
      data: {
        created: createdCount,
        skipped: skippedCount,
        skippedCleanerIds: existingCleanerIds,
      },
    });
  } catch (error) {
    console.error("Error creating assignments for location:", error);
    res.status(500).json({ status: "error", message: "Internal Server Error" });
  }
};
export const getAssignmentsByLocation = async (req, res) => {
  try {
    const { location_id } = req.params;
    const { company_id, role_id } = req.query;

    console.log("Fetching assignments for location:", location_id);
    console.log(req.query, "query");

    if (!location_id) {
      return res.status(400).json({
        status: "error",
        message: "Location ID is required",
      });
    }

    // Build where clause
    const whereClause = {
      location_id: BigInt(location_id),
    };

    if (company_id) {
      whereClause.company_id = BigInt(company_id);
    }

    if (role_id) {
      whereClause.role_id = parseInt(role_id);
    }

    // Fetch assignments with user details
    const assignments = await prisma.cleaner_assignments.findMany({
      where: whereClause,
      include: {
        cleaner_user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            age: true,
            created_at: true,
            role: {
              select: {
                id: true,
                name: true,
                description: true,
              },
            },
          },
        },
        // supervisor: {
        //   select: {
        //     id: true,
        //     name: true,
        //     email: true,
        //     phone: true
        //   }
        // },
        locations: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
          },
        },
        section_assignments: ACTIVE_SECTION_SELECT,
      },
      orderBy: { assigned_on: "desc" },
    });

    // Serialize BigInt
    const serializedAssignments = assignments.map((assignment) => ({
      ...assignment,
      id: assignment.id.toString(),
      cleaner_user_id: assignment.cleaner_user_id.toString(),
      company_id: assignment.company_id.toString(),
      type_id: assignment.type_id?.toString(),
      location_id: assignment.location_id?.toString(),
      supervisor_id: assignment.supervisor_id?.toString(),
      cleaner_user: assignment.cleaner_user
        ? {
            ...assignment.cleaner_user,
            id: assignment.cleaner_user.id.toString(),
          }
        : null,
      // supervisor: assignment.supervisor ? {
      //   ...assignment.supervisor,
      //   id: assignment.supervisor.id.toString()
      // } : null,
      locations: assignment.locations
        ? {
            ...assignment.locations,
            id: assignment.locations.id.toString(),
          }
        : null,
      section_assignments: assignment.section_assignments || [],
      assigned_section_names:
        assignment.section_assignments &&
        assignment.section_assignments.length > 0
          ? assignment.section_assignments.map((s) => s.section_name)
          : ["ALL"],
    }));

    res.status(200).json({
      status: "success",
      message: "Assignments retrieved successfully",
      data: serializedAssignments,
    });
  } catch (error) {
    console.error("Error fetching assignments by location:", error);
    res.status(500).json({
      status: "error",
      message: "Internal Server Error",
      detail:
        process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

// In your assignments controller
export const getAssignmentsByCleanerId = async (req, res) => {
  console.log("hit the get assignemnt by cleaner id ");
  try {
    const { cleaner_user_id } = req.params;
    const { company_id, include_all_statuses } = req.query; // Add include_all_statuses
    console.log("cleaner_user_id", cleaner_user_id);
    console.log("company_id", company_id);
    console.log("include_all_statuses", include_all_statuses);

    if (!cleaner_user_id) {
      return res.status(400).json({
        status: "error",
        message: "Cleaner user ID is required",
      });
    }

    const whereClause = {
      cleaner_user_id: BigInt(cleaner_user_id),
    };

    if (company_id) {
      whereClause.company_id = BigInt(company_id);
    }

    // By default, only show assigned locations
    // Unless explicitly requested to include all statuses
    if (include_all_statuses !== "true") {
      whereClause.status = "assigned";
    }

    const assignments = await prisma.cleaner_assignments.findMany({
      where: whereClause,
      include: {
        locations: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            latitude: true,
            longitude: true,
          },
        },
        supervisor: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
          },
        },
        section_assignments: ACTIVE_SECTION_SELECT,
      },
      orderBy: { assigned_on: "desc" },
    });

    const serialized = assignments.map((a) =>
      attachSectionFields({
        ...a,
        id: a.id.toString(),
        cleaner_user_id: a.cleaner_user_id.toString(),
        company_id: a.company_id.toString(),
        type_id: a.type_id?.toString(),
        location_id: a.location_id?.toString(),
        supervisor_id: a.supervisor_id?.toString(),
        locations: a.locations
          ? {
              ...a.locations,
              id: a.locations.id.toString(),
            }
          : null,
        supervisor: a.supervisor
          ? {
              ...a.supervisor,
              id: a.supervisor.id.toString(),
            }
          : null,
      }),
    );

    res.status(200).json({
      status: "success",
      data: serialized,
    });
  } catch (error) {
    console.error("Error fetching assignments by cleaner:", error);
    res.status(500).json({
      status: "error",
      message: "Internal Server Error",
    });
  }
};
