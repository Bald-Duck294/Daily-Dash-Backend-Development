import { getMessaging } from "firebase-admin/messaging";
import { getApps } from "firebase-admin/app";
import prisma from "../config/prismaClient.mjs";
import { resolveEffectiveWashroomSLA } from "./slaConfigurationService.js";
import {
  persistInAppNotifications,
  filterPushEligibleUserIds,
  getTokenFreshnessCutoff,
} from "./notificationService.js";

/**
 * Checks if a rating breaches the washroom's SLA threshold.
 * Strictly verifies parent organization SLA:
 * - If org SLA is disabled -> no breach alerts are triggered.
 * - If washroom has custom active SLA -> uses washroom threshold.
 * - If washroom has no custom SLA -> falls back to parent company threshold.
 * If breached, dispatches a push notification to assigned cleaners and supervisors on the cleaner app.
 */
export const checkAndTriggerWashroomSlaBreach = async ({
    locationId,
    score,
    reviewId = null,
    reviewType = "cleaner_review"
}) => {
    try {
        // Disabled: SLA breach notifications are not sent for user reviews
        if (reviewType === "user_review") {
            return { breached: false, reason: "SLA_NOTIFICATIONS_DISABLED_FOR_USER_REVIEWS" };
        }

        if (!locationId || score === undefined || score === null) {
            return { breached: false, reason: "Missing locationId or score" };
        }

        const locIdBigInt = BigInt(locationId);

        // 1. Resolve effective SLA (checks org master switch & washroom fallback)
        const effectiveSla = await resolveEffectiveWashroomSLA(locIdBigInt);

        if (!effectiveSla || !effectiveSla.enabled) {
            return {
                breached: false,
                reason: effectiveSla?.reason || "SLA not active for this washroom or company"
            };
        }

        const threshold = Number(effectiveSla.threshold ?? 7);
        const numericScore = Number(score);

        if (isNaN(numericScore)) {
            return { breached: false, reason: "Invalid score" };
        }

        // 2. Verify threshold condition (Breach occurs when score < threshold)
        if (numericScore >= threshold) {
            return { breached: false, reason: "Score complies with SLA threshold" };
        }

        const locationName = effectiveSla.location_name || "Washroom";

        console.log(
            `🚨 [SLA BREACH (${effectiveSla.source})] Washroom "${locationName}" (ID: ${locIdBigInt}) score ${numericScore.toFixed(1)} is below threshold ${threshold}! Shooting push notification...`
        );

        // 4. Find assigned cleaners and supervisors for this washroom
        const locationRecord = await prisma.locations.findUnique({
            where: { id: locIdBigInt },
            select: { id: true, parent_id: true, type_id: true, company_id: true }
        });

        const relevantLocationIds = [locIdBigInt];
        let currentParentId = locationRecord?.parent_id;
        while (currentParentId) {
            relevantLocationIds.push(currentParentId);
            const parentLoc = await prisma.locations.findUnique({
                where: { id: currentParentId },
                select: { id: true, parent_id: true }
            });
            currentParentId = parentLoc?.parent_id || null;
        }

        const assignmentConditions = [
            { location_id: { in: relevantLocationIds } }
        ];
        if (locationRecord?.type_id) {
            assignmentConditions.push({ type_id: locationRecord.type_id });
        }

        const assignments = await prisma.cleaner_assignments.findMany({
            where: {
                OR: assignmentConditions,
                deleted_at: null
            },
            include: {
                cleaner_user: {
                    select: {
                        id: true,
                        name: true,
                        role_id: true,
                        fcm_token: true,
                        role: { select: { id: true, name: true } }
                    }
                },
                supervisor: {
                    select: { id: true, name: true, role_id: true, fcm_token: true }
                }
            }
        });

        const shouldNotifyCleaner = effectiveSla.configuration?.notify_cleaner !== false;
        const shouldNotifySupervisor = effectiveSla.configuration?.notify_supervisor !== false;

        const targetUserIds = new Set();
        const fallbackTokens = new Set();

        for (const a of assignments) {
            const isSupervisor =
                a.role_id === 3 ||
                a.role_id === 7 ||
                a.cleaner_user?.role_id === 3 ||
                a.cleaner_user?.role_id === 7 ||
                ["supervisor", "Supervisor", "SUPERVISOR", "facility_supv", "facility_supervisor", "Facility Supervisor"].includes(a.cleaner_user?.role?.name);

            if (shouldNotifySupervisor) {
                if (a.supervisor?.id) {
                    targetUserIds.add(a.supervisor.id);
                    if (a.supervisor.fcm_token) fallbackTokens.add(a.supervisor.fcm_token);
                }
                if (isSupervisor && a.cleaner_user?.id) {
                    targetUserIds.add(a.cleaner_user.id);
                    if (a.cleaner_user.fcm_token) fallbackTokens.add(a.cleaner_user.fcm_token);
                }
            }

            if (shouldNotifyCleaner && !isSupervisor && a.cleaner_user?.id) {
                targetUserIds.add(a.cleaner_user.id);
                if (a.cleaner_user.fcm_token) fallbackTokens.add(a.cleaner_user.fcm_token);
            }
        }

        // ✅ Also notify all Super Admins
        const superAdmins = await prisma.users.findMany({
            where: {
                OR: [
                    { role_id: 1 },
                    { role: { name: { in: ["super_admin", "Super Admin", "superadmin", "SUPER_ADMIN"] } } }
                ]
            },
            select: { id: true, fcm_token: true }
        });
        superAdmins.forEach(sa => {
            targetUserIds.add(sa.id);
            if (sa.fcm_token) fallbackTokens.add(sa.fcm_token);
        });

        const pushEligibleIds = await filterPushEligibleUserIds({
            companyId: locationRecord?.company_id,
            userIds: Array.from(targetUserIds),
            category: "sla_breach",
        });

        const targetTokens = new Set();

        if (pushEligibleIds.length > 0) {
            const [activeTokenRecords, eligibleUsers] = await Promise.all([
                prisma.user_fcm_tokens.findMany({
                    where: {
                        user_id: { in: pushEligibleIds },
                        is_active: true,
                        updated_at: { gte: getTokenFreshnessCutoff() },
                    },
                    select: { fcm_token: true }
                }),
                prisma.users.findMany({
                    where: { id: { in: pushEligibleIds }, deleted_at: null },
                    select: { fcm_token: true }
                })
            ]);
            activeTokenRecords.forEach(r => {
                if (r.fcm_token) targetTokens.add(r.fcm_token);
            });
            eligibleUsers.forEach(u => {
                if (u.fcm_token) targetTokens.add(u.fcm_token);
            });
        }

        let cleanerName = "Cleaner";
        if (reviewId) {
            const rev = await prisma.cleaner_review.findUnique({
                where: { id: BigInt(reviewId) },
                select: {
                    cleaner_user: { select: { name: true } }
                }
            });
            if (rev?.cleaner_user?.name) {
                cleanerName = rev.cleaner_user.name;
            }
        }

        const notificationTitle = `Cleaning Alert - ${locationName}`;
        const notificationBody = `${cleanerName} cleaned ${locationName} with ${numericScore.toFixed(1)} score, which is below threshold ${threshold}. Needs re-cleaning.`;

        // Persist in-app Bell notification for all target users
        if (locationRecord?.company_id && targetUserIds.size > 0) {
            await persistInAppNotifications({
                companyId: locationRecord.company_id,
                userIds: Array.from(targetUserIds),
                category: "sla_breach",
                title: notificationTitle,
                body: notificationBody,
                linkUrl: "/sla-logs",
                metadata: {
                    locationId: locIdBigInt.toString(),
                    reviewId: reviewId ? reviewId.toString() : null,
                    score: numericScore,
                    threshold,
                },
            });
        }

        if (targetTokens.size === 0) {
            console.log("ℹ️ [SLA BREACH] No active FCM tokens found for assigned staff or superadmins of this washroom.");
            return { breached: true, notifiedCount: 0, reason: "No FCM tokens registered" };
        }

        // 5. Send push notification to all target devices via Firebase Admin
        if (getApps().length === 0) {
            console.warn("⚠️ [SLA BREACH] Firebase Admin is not initialized. Cannot dispatch push notifications.");
            return { breached: true, notifiedCount: 0, reason: "Firebase Admin not initialized" };
        }

        const messaging = getMessaging();
        let successCount = 0;

        for (const token of targetTokens) {
            try {
                const message = {
                    token,
                    notification: {
                        title: notificationTitle,
                        body: notificationBody,
                    },
                    data: {
                        title: notificationTitle,
                        body: notificationBody,
                        type: "sla_breach",
                        taskId: reviewId ? reviewId.toString() : "",
                        reviewId: reviewId ? reviewId.toString() : "",
                        locationId: locIdBigInt.toString(),
                        score: numericScore.toString(),
                        threshold: threshold.toString()
                    },
                    // 📱 Force Android devices to wake up from sleep mode immediately
                    android: {
                        priority: "high",
                        notification: {
                            sound: "default",
                            channelId: "sla_alerts_channel",
                            priority: "max"
                        }
                    },
                    // 🍎 Force iOS devices to ring immediately
                    apns: {
                        headers: {
                            "apns-priority": "10"
                        },
                        payload: {
                            aps: {
                                sound: "default",
                                badge: 1
                            }
                        }
                    }
                };

                await messaging.send(message);
                successCount++;
            } catch (fcmError) {
                console.error(`❌ [SLA BREACH] Error sending push notification to token (${token.slice(0, 10)}...):`, fcmError.message);

                if (
                    fcmError.code === "messaging/registration-token-not-registered" ||
                    fcmError.code === "messaging/invalid-registration-token" ||
                    fcmError.message?.includes("not registered")
                ) {
                    await prisma.user_fcm_tokens.updateMany({
                        where: { fcm_token: token },
                        data: { is_active: false }
                    }).catch(() => {});
                }
            }
        }

        console.log(`✅ [SLA BREACH] Successfully sent ${successCount}/${targetTokens.size} notifications for washroom "${locationName}".`);
        return { breached: true, notifiedCount: successCount };
    } catch (error) {
        console.error("❌ [SLA BREACH] Error in checkAndTriggerWashroomSlaBreach:", error);
        return { breached: false, error: error.message };
    }
};
