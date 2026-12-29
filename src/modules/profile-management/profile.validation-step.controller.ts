import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import { ok, fail } from "../../helpers/response.js";
import {
  STEP_PHONE_NUMBER_VERIFICATION,
  VERIFICATION_STEPS,
  buildVerificationSteps,
  getCompletedVerificationSteps,
  getRejectionReason,
  getStatusForStep,
  inferCurrentStep,
  isFullyVerified,
  type VerificationStepStatus,
} from "../../helpers/verification-status.js";
import { getMemberVerification } from "../../services/member-verification.service.js";

type CurrentStepResponse = {
  current_step: string;
  status: string;
  verification_message?: string | null;
};

export type VerificationStatusResponse = {
  profileExists: boolean;
  verificationProfileExists: boolean;
  datingProfileExists: boolean;
  isVerified: boolean;
  currentStep: string;
  verificationMessage: string | null;
  steps: Record<string, { status: VerificationStepStatus; verificationMessage: string | null }>;
  completedSteps: string[];
  /** Which record satisfied verification (optional, for support/debugging). */
  source?: "PROFILE_KYC" | "IDENTITY" | "CARD" | null;
};

/**
 * Comprehensive verification status for the authenticated user.
 * Returns the state of every verification step (phone, profile image, documents),
 * the current/inferred step, and whether the profile exists at all — so the
 * frontend can decide whether to start the flow or skip it for returning users.
 *
 * `isVerified` is driven by the shared member-verification predicate so it agrees
 * with the Dating and Community gates (profile KYC, legacy IdentityVerification,
 * or an approved unexpired vault card; fraud signals override everything).
 */
export async function getVerificationStatus(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    if (!userId) {
      return fail(res, 401, "Unauthorized");
    }

    const [userProfile, datingProfile, memberVerification] = await Promise.all([
      prisma.userProfile.findUnique({ where: { userId } }),
      prisma.datingProfile.findUnique({ where: { userId }, select: { id: true } }),
      getMemberVerification(userId),
    ]);

    if (!userProfile) {
      // No KYC profile yet, but the member may still be verified via a legacy
      // identity/card record. Report the shared verdict so gates and status agree.
      const legacyVerified = memberVerification.verified;
      const steps = legacyVerified
        ? (Object.fromEntries(
            VERIFICATION_STEPS.map((s) => [
              s,
              { status: "VERIFIED" as const, verificationMessage: null },
            ]),
          ) as Record<
            string,
            { status: VerificationStepStatus; verificationMessage: string | null }
          >)
        : buildVerificationSteps(null);

      return ok(
        res,
        {
          profileExists: false,
          verificationProfileExists: false,
          datingProfileExists: !!datingProfile,
          isVerified: legacyVerified,
          currentStep: legacyVerified
            ? STEP_PHONE_NUMBER_VERIFICATION
            : STEP_PHONE_NUMBER_VERIFICATION,
          verificationMessage: null,
          steps,
          completedSteps: legacyVerified ? [...VERIFICATION_STEPS] : [],
          source: memberVerification.source,
        },
        "Verification status retrieved successfully.",
      );
    }

    const verification = memberVerification.kyc?.record ?? null;
    const kycFullyVerified =
      memberVerification.kyc?.isFullyVerified ?? isFullyVerified(verification);
    const verifiedByLegacySource = memberVerification.verified && !kycFullyVerified;

    // When a legacy source verifies the member, present all KYC steps as VERIFIED so
    // the app doesn't show a stale incomplete state alongside isVerified=true.
    const steps = verifiedByLegacySource
      ? (Object.fromEntries(
          VERIFICATION_STEPS.map((s) => [
            s,
            { status: "VERIFIED" as const, verificationMessage: null },
          ]),
        ) as Record<string, { status: VerificationStepStatus; verificationMessage: string | null }>)
      : buildVerificationSteps(verification);

    const completedSteps = verifiedByLegacySource
      ? [...VERIFICATION_STEPS]
      : getCompletedVerificationSteps(verification);

    const currentStep = verifiedByLegacySource
      ? STEP_PHONE_NUMBER_VERIFICATION
      : inferCurrentStep(
          verification,
          (verification as { validationStep?: string } | null)?.validationStep,
        );

    const payload: VerificationStatusResponse = {
      profileExists: true,
      verificationProfileExists: true,
      datingProfileExists: !!datingProfile,
      isVerified: memberVerification.verified,
      currentStep,
      verificationMessage:
        verification?.verification_message ?? getRejectionReason(currentStep, verification) ?? null,
      steps,
      completedSteps,
      source: memberVerification.source,
    };

    return ok(res, payload, "Verification status retrieved successfully.");
  } catch (error) {
    console.error("[getVerificationStatus]", error);
    return fail(res, 500, "Failed to retrieve verification status.");
  }
}

export async function getValidationStepStatus(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    const stepQuery = typeof req.query.step === "string" ? req.query.step : null;
    const requestedStep = stepQuery ?? null;

    if (!userId) {
      return fail(res, 401, "Unauthorized");
    }

    const userProfile = await prisma.userProfile.findUnique({
      where: { userId },
      include: { user: false },
    });

    if (!userProfile) {
      return fail(res, 404, "Profile not found");
    }

    const userVerification = await prisma.profileVerification.findUnique({
      where: { userProfileId: userProfile.id },
    });

    // If validationStep exists on ProfileVerification, use it.
    // If not, determine a default based on which fields are verified.
    // `validationStep` field exists in schema, but may not be reflected in generated Prisma types
    // until `prisma generate` is re-run. Access it safely.
    // If the caller provided ?step=..., respect it; otherwise use stored/inferred current step.
    const inferredCurrentStep = inferCurrentStep(
      userVerification,
      (userVerification as { validationStep?: string } | null)?.validationStep,
    );

    const validationStep = requestedStep ?? inferredCurrentStep;

    const status = getStatusForStep(validationStep, userVerification);

    const payload: CurrentStepResponse = {
      current_step: validationStep,
      status,
    };

    if (status === "REJECTED") {
      payload.verification_message = getRejectionReason(validationStep, userVerification);
    }

    return ok(res, payload, "Current validation step retrieved successfully.");
  } catch (error) {
    console.error("[getCurrentValidationStep]", error);
    return fail(res, 500, "Failed to retrieve current validation step.");
  }
}
