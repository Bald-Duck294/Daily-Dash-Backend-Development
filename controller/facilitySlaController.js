import prisma from "../config/prismaClient.mjs";
import {
  DEFAULT_SCORE_BANDS,
  DEFAULT_FREQUENCY_BANDS,
  calibrateContractBudgets,
} from "../services/facilitySlaBudgetService.js";
import {
  computeFacilityShadowBill,
  finalizeMonthlyBill,
} from "../services/facilitySlaBillingService.js";
import { buildShadowBillPdfBuffer } from "../services/facilitySlaPdfService.js";
import {
  listFacilityBills,
  listFacilityDisputes,
  createFacilityDispute,
  resolveFacilityDispute,
  withdrawFacilityDispute,
} from "../services/facilitySlaDisputeService.js";

const ADMIN_ROLE_IDS = new Set([1, 2]);
const FACILITY_ROLE_IDS = new Set([7, 8]);

const resolveCompanyId = (req, candidateCompanyId) => {
  const isSuperAdmin = Number(req.user?.role_id) === 1;
  if (isSuperAdmin && candidateCompanyId) {
    return String(candidateCompanyId);
  }
  return req.user?.company_id ? String(req.user.company_id) : null;
};

const resolveActorContext = async (req) => {
  const roleId = Number(req.user?.role_id);
  const isAdmin = ADMIN_ROLE_IDS.has(roleId);
  const isFacilityRole = FACILITY_ROLE_IDS.has(roleId);

  let facilityCompanyId = null;
  if (isFacilityRole && req.user?.id) {
    const dbUser = await prisma.users.findUnique({
      where: { id: BigInt(req.user.id) },
      select: { facility_company_id: true },
    });
    facilityCompanyId = dbUser?.facility_company_id
      ? dbUser.facility_company_id.toString()
      : null;
  }

  return { roleId, isAdmin, isFacilityRole, facilityCompanyId };
};

const serializeContract = (c) => ({
  id: c.id.toString(),
  company_id: c.company_id.toString(),
  facility_company_id: c.facility_company_id
    ? c.facility_company_id.toString()
    : null,
  facility_company_name: c.facility_company?.name || null,
  name: c.name,
  total_monthly_budget: Number(c.total_monthly_budget),
  is_shadow_mode: c.is_shadow_mode,
  allocation_mode: c.allocation_mode,
  cap_at_100_percent: c.cap_at_100_percent,
  require_completed_for_score: c.require_completed_for_score,
  score_bands: c.score_bands,
  frequency_bands: c.frequency_bands,
  breach_rules: Array.isArray(c.breach_rules) ? c.breach_rules : [],
  is_active: c.is_active,
  created_at: c.created_at,
  updated_at: c.updated_at,
  budget_allocations: (c.budget_allocations || []).map((a) => ({
    id: a.id.toString(),
    location_id: a.location_id.toString(),
    location_name: a.location?.name || null,
    manual_budget: a.manual_budget !== null ? Number(a.manual_budget) : null,
    calibrated_budget: Number(a.calibrated_budget),
    seat_count: a.seat_count,
    urinal_count: a.urinal_count,
    basin_count: a.basin_count,
    area_sqft: a.area_sqft,
    block_name: a.block_name,
    is_active: a.is_active,
  })),
});

export const getContractsHandler = async (req, res) => {
  try {
    const companyId = resolveCompanyId(req, req.query.company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const actor = await resolveActorContext(req);
    const where = { company_id: BigInt(companyId), deleted_at: null };
    if (actor.isFacilityRole && actor.facilityCompanyId) {
      where.OR = [
        { facility_company_id: BigInt(actor.facilityCompanyId) },
        { facility_company_id: null },
      ];
    }

    const contracts = await prisma.facility_sla_contracts.findMany({
      where,
      include: {
        facility_company: { select: { id: true, name: true } },
        budget_allocations: {
          include: { location: { select: { id: true, name: true } } },
        },
      },
      orderBy: { created_at: "desc" },
    });

    return res.status(200).json({
      success: true,
      data: contracts.map(serializeContract),
    });
  } catch (error) {
    console.error("[FACILITY_SLA] getContractsHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch contracts" });
  }
};

export const saveContractHandler = async (req, res) => {
  try {
    const actor = await resolveActorContext(req);
    if (!actor.isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Only Admin or Super Admin can manage SLA contracts",
      });
    }

    const {
      id,
      company_id,
      facility_company_id = null,
      name,
      total_monthly_budget = 0,
      is_shadow_mode = false,
      allocation_mode = "PER_WASHROOM",
      cap_at_100_percent = false,
      require_completed_for_score = true,
      score_bands = DEFAULT_SCORE_BANDS,
      frequency_bands = DEFAULT_FREQUENCY_BANDS,
      breach_rules = [],
      overrides = [],
    } = req.body || {};

    const companyId = resolveCompanyId(req, company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    if (!name || !String(name).trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Contract name is required" });
    }

    let contract;
    if (id) {
      const existing = await prisma.facility_sla_contracts.findFirst({
        where: { id: BigInt(id), company_id: BigInt(companyId), deleted_at: null },
      });
      if (!existing) {
        return res
          .status(404)
          .json({ success: false, message: "Contract not found" });
      }
      contract = await prisma.facility_sla_contracts.update({
        where: { id: existing.id },
        data: {
          facility_company_id: facility_company_id
            ? BigInt(facility_company_id)
            : null,
          name: String(name).trim(),
          total_monthly_budget: Number(total_monthly_budget || 0),
          is_shadow_mode: Boolean(is_shadow_mode),
          allocation_mode,
          cap_at_100_percent: Boolean(cap_at_100_percent),
          require_completed_for_score: Boolean(require_completed_for_score),
          score_bands,
          frequency_bands,
          breach_rules: Array.isArray(breach_rules) ? breach_rules : [],
        },
      });
    } else {
      contract = await prisma.facility_sla_contracts.create({
        data: {
          company_id: BigInt(companyId),
          facility_company_id: facility_company_id
            ? BigInt(facility_company_id)
            : null,
          name: String(name).trim(),
          total_monthly_budget: Number(total_monthly_budget || 0),
          is_shadow_mode: Boolean(is_shadow_mode),
          allocation_mode,
          cap_at_100_percent: Boolean(cap_at_100_percent),
          require_completed_for_score: Boolean(require_completed_for_score),
          score_bands,
          frequency_bands,
          breach_rules: Array.isArray(breach_rules) ? breach_rules : [],
        },
      });
    }

    const calibrated = await calibrateContractBudgets({
      contractId: contract.id,
      allocationMode: allocation_mode,
      totalMonthlyBudget: Number(total_monthly_budget || 0),
      isShadowMode: Boolean(is_shadow_mode),
      overrides,
    });

    return res.status(id ? 200 : 201).json({
      success: true,
      data: serializeContract(calibrated),
    });
  } catch (error) {
    console.error("[FACILITY_SLA] saveContractHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to save SLA contract" });
  }
};

export const calibrateBudgetsHandler = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      allocation_mode,
      total_monthly_budget,
      is_shadow_mode,
      overrides = [],
    } = req.body || {};

    const companyId = resolveCompanyId(req, req.body?.company_id);
    const existing = await prisma.facility_sla_contracts.findFirst({
      where: {
        id: BigInt(id),
        ...(companyId ? { company_id: BigInt(companyId) } : {}),
        deleted_at: null,
      },
    });

    if (!existing) {
      return res
        .status(404)
        .json({ success: false, message: "Contract not found" });
    }

    const updated = await calibrateContractBudgets({
      contractId: existing.id,
      allocationMode: allocation_mode,
      totalMonthlyBudget: total_monthly_budget,
      isShadowMode: is_shadow_mode,
      overrides,
    });

    return res.status(200).json({
      success: true,
      data: serializeContract(updated),
    });
  } catch (error) {
    console.error("[FACILITY_SLA] calibrateBudgetsHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to calibrate budgets" });
  }
};

export const getExclusionsHandler = async (req, res) => {
  try {
    const companyId = resolveCompanyId(req, req.query.company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const { start_date, end_date, location_id } = req.query;
    const where = {
      company_id: BigInt(companyId),
      ...(location_id ? { location_id: BigInt(location_id) } : {}),
      ...(start_date && end_date
        ? {
            exclusion_date: {
              gte: new Date(`${start_date}T00:00:00.000Z`),
              lte: new Date(`${end_date}T23:59:59.999Z`),
            },
          }
        : {}),
    };

    const items = await prisma.washroom_exclusion_days.findMany({
      where,
      include: { location: { select: { id: true, name: true } } },
      orderBy: { exclusion_date: "desc" },
    });

    return res.status(200).json({
      success: true,
      data: items.map((e) => ({
        id: e.id.toString(),
        company_id: e.company_id.toString(),
        location_id: e.location_id.toString(),
        location_name: e.location?.name || null,
        exclusion_date: e.exclusion_date.toISOString().slice(0, 10),
        reason: e.reason,
        notes: e.notes,
      })),
    });
  } catch (error) {
    console.error("[FACILITY_SLA] getExclusionsHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch exclusion days" });
  }
};

export const createExclusionHandler = async (req, res) => {
  try {
    const {
      company_id,
      location_ids = [],
      location_id,
      exclusion_dates = [],
      exclusion_date,
      reason = "CLOSED",
      notes = null,
    } = req.body || {};

    const companyId = resolveCompanyId(req, company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const locList = location_ids.length
      ? location_ids
      : location_id
        ? [location_id]
        : [];
    const dateList = exclusion_dates.length
      ? exclusion_dates
      : exclusion_date
        ? [exclusion_date]
        : [];

    if (locList.length === 0 || dateList.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one location_id and exclusion_date are required",
      });
    }

    const approvedBy = req.user?.id ? BigInt(req.user.id) : null;
    const created = [];

    for (const locId of locList) {
      for (const dtStr of dateList) {
        const dt = new Date(`${dtStr}T00:00:00.000Z`);
        const row = await prisma.washroom_exclusion_days.upsert({
          where: {
            location_id_exclusion_date: {
              location_id: BigInt(locId),
              exclusion_date: dt,
            },
          },
          update: { reason, notes, approved_by: approvedBy },
          create: {
            company_id: BigInt(companyId),
            location_id: BigInt(locId),
            exclusion_date: dt,
            reason,
            notes,
            approved_by: approvedBy,
          },
        });
        created.push({
          id: row.id.toString(),
          location_id: row.location_id.toString(),
          exclusion_date: row.exclusion_date.toISOString().slice(0, 10),
          reason: row.reason,
        });
      }
    }

    return res.status(201).json({ success: true, data: created });
  } catch (error) {
    console.error("[FACILITY_SLA] createExclusionHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to log exclusion days" });
  }
};

export const deleteExclusionHandler = async (req, res) => {
  try {
    const { id } = req.params;
    const companyId = resolveCompanyId(req, req.query.company_id);

    const existing = await prisma.washroom_exclusion_days.findFirst({
      where: {
        id: BigInt(id),
        ...(companyId ? { company_id: BigInt(companyId) } : {}),
      },
    });
    if (!existing) {
      return res
        .status(404)
        .json({ success: false, message: "Exclusion day not found" });
    }

    await prisma.washroom_exclusion_days.delete({ where: { id: existing.id } });
    return res.status(200).json({ success: true, message: "Exclusion removed" });
  } catch (error) {
    console.error("[FACILITY_SLA] deleteExclusionHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to remove exclusion day" });
  }
};

export const getShadowBillHandler = async (req, res) => {
  try {
    const companyId = resolveCompanyId(req, req.query.company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const now = new Date();
    const defaultStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    )
      .toISOString()
      .slice(0, 10);
    const defaultEnd = now.toISOString().slice(0, 10);

    const actor = await resolveActorContext(req);
    const startDate = req.query.start || defaultStart;
    const endDate = req.query.end || defaultEnd;
    const facilityCompanyId = actor.isFacilityRole
      ? actor.facilityCompanyId
      : req.query.facility_company_id || null;
    const contractId = req.query.contract_id || null;
    const overrideShadowMode =
      req.query.shadow_mode !== undefined
        ? req.query.shadow_mode === "true"
        : null;

    const data = await computeFacilityShadowBill({
      companyId,
      facilityCompanyId,
      contractId,
      startDate,
      endDate,
      user: req.user,
      overrideShadowMode,
    });

    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("[FACILITY_SLA] getShadowBillHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to compute shadow bill" });
  }
};

export const finalizeBillHandler = async (req, res) => {
  try {
    const actor = await resolveActorContext(req);
    if (!actor.isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Only Admin or Super Admin can finalize monthly bills",
      });
    }

    const {
      company_id,
      facility_company_id = null,
      contract_id = null,
      start,
      end,
      shadow_mode = null,
    } = req.body || {};

    const companyId = resolveCompanyId(req, company_id);
    if (!companyId || !start || !end) {
      return res.status(400).json({
        success: false,
        message: "company_id, start, and end dates are required",
      });
    }

    const result = await finalizeMonthlyBill({
      companyId,
      facilityCompanyId: facility_company_id,
      contractId: contract_id,
      startDate: start,
      endDate: end,
      user: req.user,
      overrideShadowMode: shadow_mode,
    });

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    console.error("[FACILITY_SLA] finalizeBillHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to finalize monthly bill" });
  }
};

export const getShadowBillPdfHandler = async (req, res) => {
  try {
    const companyId = resolveCompanyId(req, req.query.company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const now = new Date();
    const startDate =
      req.query.start ||
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
        .toISOString()
        .slice(0, 10);
    const actor = await resolveActorContext(req);
    const endDate = req.query.end || now.toISOString().slice(0, 10);
    const facilityCompanyId = actor.isFacilityRole
      ? actor.facilityCompanyId
      : req.query.facility_company_id || null;
    const contractId = req.query.contract_id || null;
    const overrideShadowMode =
      req.query.shadow_mode !== undefined
        ? req.query.shadow_mode === "true"
        : null;

    const [billData, company, facilityCompany] = await Promise.all([
      computeFacilityShadowBill({
        companyId,
        facilityCompanyId,
        contractId,
        startDate,
        endDate,
        user: req.user,
        overrideShadowMode,
      }),
      prisma.companies.findUnique({
        where: { id: BigInt(companyId) },
        select: { name: true, logo_url: true },
      }),
      facilityCompanyId
        ? prisma.facility_companies.findUnique({
            where: { id: BigInt(facilityCompanyId) },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);

    const pdfBuffer = await buildShadowBillPdfBuffer({
      companyName: company?.name,
      companyLogoUrl: company?.logo_url || null,
      facilityCompanyName: facilityCompany?.name,
      billData,
    });

    const fileName = `SaafAI_Shadow_Bill_${startDate}_to_${endDate}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    return res.status(200).send(pdfBuffer);
  } catch (error) {
    console.error("[FACILITY_SLA] getShadowBillPdfHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to generate Shadow Bill PDF" });
  }
};

export const getBillsHandler = async (req, res) => {
  try {
    const companyId = resolveCompanyId(req, req.query.company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const actor = await resolveActorContext(req);
    if (actor.isFacilityRole && !actor.facilityCompanyId) {
      return res.status(200).json({ success: true, data: [] });
    }

    const facilityCompanyId = actor.isFacilityRole
      ? actor.facilityCompanyId
      : req.query.facility_company_id || null;

    const bills = await listFacilityBills({ companyId, facilityCompanyId });
    return res.status(200).json({ success: true, data: bills });
  } catch (error) {
    console.error("[FACILITY_SLA] getBillsHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch finalized bills" });
  }
};

export const getDisputesHandler = async (req, res) => {
  try {
    const companyId = resolveCompanyId(req, req.query.company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const actor = await resolveActorContext(req);
    if (actor.isFacilityRole && !actor.facilityCompanyId) {
      return res.status(200).json({ success: true, data: [] });
    }

    const facilityCompanyId = actor.isFacilityRole
      ? actor.facilityCompanyId
      : req.query.facility_company_id || null;

    const disputes = await listFacilityDisputes({
      companyId,
      facilityCompanyId,
      billId: req.query.bill_id || null,
      status: req.query.status || null,
    });

    return res.status(200).json({ success: true, data: disputes });
  } catch (error) {
    console.error("[FACILITY_SLA] getDisputesHandler error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch disputes" });
  }
};

export const createDisputeHandler = async (req, res) => {
  try {
    const actor = await resolveActorContext(req);
    if (!actor.isAdmin && !actor.isFacilityRole) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to raise a facility bill dispute",
      });
    }

    const { billId } = req.params;
    const {
      company_id,
      line_item_id = null,
      reason_category,
      description,
      evidence_urls = [],
      requested_exclusion_dates = [],
    } = req.body || {};

    const companyId = resolveCompanyId(req, company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const dispute = await createFacilityDispute({
      billId,
      companyId,
      userFacilityCompanyId: actor.facilityCompanyId,
      isFacilityRole: actor.isFacilityRole,
      userId: req.user.id,
      lineItemId: line_item_id,
      reasonCategory: reason_category,
      description,
      evidenceUrls: evidence_urls,
      requestedExclusionDates: requested_exclusion_dates,
    });

    return res.status(201).json({ success: true, data: dispute });
  } catch (error) {
    console.error("[FACILITY_SLA] createDisputeHandler error:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, message: error.message || "Failed to create dispute" });
  }
};

export const resolveDisputeHandler = async (req, res) => {
  try {
    const actor = await resolveActorContext(req);
    if (!actor.isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Only Admin or Super Admin can approve or reject disputes",
      });
    }

    const { disputeId } = req.params;
    const {
      company_id,
      resolution,
      waived_amount = null,
      reviewer_notes = "",
    } = req.body || {};

    const companyId = resolveCompanyId(req, company_id);
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const dispute = await resolveFacilityDispute({
      disputeId,
      companyId,
      reviewerId: req.user.id,
      resolution,
      waivedAmount: waived_amount,
      reviewerNotes: reviewer_notes,
    });

    return res.status(200).json({ success: true, data: dispute });
  } catch (error) {
    console.error("[FACILITY_SLA] resolveDisputeHandler error:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, message: error.message || "Failed to resolve dispute" });
  }
};

export const withdrawDisputeHandler = async (req, res) => {
  try {
    const actor = await resolveActorContext(req);
    if (!actor.isAdmin && !actor.isFacilityRole) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to withdraw this dispute",
      });
    }

    const { disputeId } = req.params;
    const companyId = resolveCompanyId(
      req,
      req.body?.company_id || req.query.company_id,
    );
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "company_id is required" });
    }

    const dispute = await withdrawFacilityDispute({
      disputeId,
      companyId,
      userFacilityCompanyId: actor.facilityCompanyId,
      isFacilityRole: actor.isFacilityRole,
    });

    return res.status(200).json({ success: true, data: dispute });
  } catch (error) {
    console.error("[FACILITY_SLA] withdrawDisputeHandler error:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, message: error.message || "Failed to withdraw dispute" });
  }
};
