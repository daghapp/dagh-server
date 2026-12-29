import { prisma } from "../config/index.js";
import {
  VERIFICATION_STEPS,
  getCompletedVerificationSteps,
  inferCurrentStep,
  isFullyVerified,
} from "../helpers/verification-status.js";
import { getMemberVerification } from "./member-verification.service.js";

// ─────────────────────────────────────────
// KYC verification gate for tour-to-dating.
// The dating module (casual dating during a tour) is only unlocked once the
// user has completed every mandatory verification step (phone, profile image,
// documents). Unverified users are flagged and blocked from matching.
// ─────────────────────────────────────────

export class KYCVerificationError extends Error {
  statusCode: number;
  code: string;
  currentStep: string | null;
  details: { completedSteps: string[]; requiredSteps: readonly string[]; nextStep: string | null };

  constructor(
    message: string,
    currentStep: string | null = null,
    details: {
      completedSteps: string[];
      requiredSteps: readonly string[];
      nextStep: string | null;
    } = {
      completedSteps: [],
      requiredSteps: VERIFICATION_STEPS,
      nextStep: currentStep,
    },
  ) {
    super(message);
    this.name = "KYCVerificationError";
    this.statusCode = 403;
    this.code = "KYC_VERIFICATION_REQUIRED";
    this.currentStep = currentStep;
    this.details = details;
  }
}

export interface KYCVerdict {
  verified: boolean;
  profileExists: boolean;
  currentStep: string | null;
  completedSteps: string[];
}

/**
 * Resolve the authenticated user's verification state for dating.
 *
 * Uses the shared member-verification predicate so Dating and Community agree:
 * profile KYC (derived isFullyVerified), an approved legacy IdentityVerification,
 * or an approved unexpired vault card all satisfy verification. Revoked/flagged
 * cards override everything.
 */
export async function getKYCVerificationState(userId: string): Promise<KYCVerdict> {
  const v = await getMemberVerification(userId);

  const kycRecord = v.kyc?.record ?? null;
  const profileKycVerified = v.kyc?.isFullyVerified ?? false;

  // When verification is satisfied by a legacy source (identity/card) rather than
  // profile KYC, report all KYC steps as complete so the app doesn't show a stale
  // "incomplete" step state alongside an isVerified=true verdict.
  const verifiedByLegacySource = v.verified && !profileKycVerified;

  return {
    verified: v.verified,
    profileExists: v.profileExists,
    currentStep: verifiedByLegacySource
      ? null
      : inferCurrentStep(
          kycRecord,
          (kycRecord as { validationStep?: string | null } | null)?.validationStep ?? null,
        ),
    completedSteps: verifiedByLegacySource
      ? [...VERIFICATION_STEPS]
      : getCompletedVerificationSteps(kycRecord),
  };
}

/**
 * Verify the user is verified for dating. Throws KYCVerificationError (HTTP 403)
 * when not verified, which the controller converts into a block response.
 */
export async function requireKYCVerification(userId: string): Promise<KYCVerdict> {
  const verdict = await getKYCVerificationState(userId);

  if (!verdict.verified) {
    throw new KYCVerificationError(
      "Complete identity verification to unlock casual dating on your tour.",
      verdict.currentStep,
      {
        completedSteps: verdict.completedSteps,
        requiredSteps: VERIFICATION_STEPS,
        nextStep: verdict.currentStep,
      },
    );
  }

  return verdict;
}
