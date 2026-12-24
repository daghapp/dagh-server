import { prisma } from "../config/index.js";
import { canDatingInteract, oppositeGenderPreference } from "../helpers/dating-gender.js";
import type { ClientPlatform } from "../helpers/client-platform.js";
import {
  buildInviteLink,
  chunkValues,
  contactUserSelect,
  findContactUsers,
  getContactSyncConsent,
  getContactSyncConsentWithCapabilities,
  persistContactMatches,
  refreshContactMatches,
  upsertContactConsentWithoutHashes,
  type ContactInput,
  type ContactUser,
} from "../modules/contacts/contacts.service.js";

export interface DatingContactMatch {
  userId: string;
  fullName: string;
  headline: string | null;
  photos: string[];
  profileImageUrl: string | null;
  hasDatingProfile: boolean;
}

/**
 * Structured empty-state discriminator for the "From Your Contacts" surface.
 * Frontends must never infer "no contacts on the app" from `matchedCount === 0`
 * alone: the opposite-gender dating rule hides same-gender contacts even when
 * they are already on Diaspora Sync.
 */
export type DatingContactEmptyStateCode =
  "CONTACTS_FOUND" | "ALL_CONTACTS_FILTERED_BY_GENDER" | "NO_CONTACTS_ON_APP";

export interface DatingContactSyncResult {
  matchedCount: number;
  contactsOnAppCount: number;
  filteredByGenderCount: number;
  emptyStateCode: DatingContactEmptyStateCode;
  totalContacts: number;
  unmatchedCount: number;
  matches: DatingContactMatch[];
  banner: string;
  invite: Awaited<ReturnType<typeof buildInviteLink>> | null;
}

export interface DatingContactSummary {
  matches: DatingContactMatch[];
  matchedCount: number;
  contactsOnAppCount: number;
  filteredByGenderCount: number;
  emptyStateCode: DatingContactEmptyStateCode;
  totalContacts: number;
  unmatchedCount: number;
  banner: string;
}

export function resolveDatingContactEmptyState(params: {
  matchedCount: number;
  contactsOnAppCount: number;
}): DatingContactEmptyStateCode {
  if (params.matchedCount > 0) return "CONTACTS_FOUND";
  if (params.contactsOnAppCount > 0) return "ALL_CONTACTS_FILTERED_BY_GENDER";
  return "NO_CONTACTS_ON_APP";
}

const datingContactUserSelect = { ...contactUserSelect, gender: true } as const;
type DatingContactUser = ContactUser & { gender: string | null };

/**
 * Display copy for contact matches. Distinguishes "none of your contacts have
 * joined yet" from "they joined, but none pass the opposite-gender dating
 * filter", so the dating screen never contradicts the general contact book.
 */
export function buildDatingContactBanner(params: {
  matchedCount: number;
  contactsOnAppCount: number;
  firstName?: string | null;
}): string {
  const { matchedCount, contactsOnAppCount, firstName } = params;
  if (matchedCount > 0) {
    const name = firstName || "someone";
    return matchedCount === 1
      ? `1 person in your contact list (${name}) is on Diaspora Sync. Tap to connect.`
      : `${matchedCount} people in your contact list (including ${name}) are on Diaspora Sync. Tap to connect.`;
  }
  if (contactsOnAppCount > 0) {
    return contactsOnAppCount === 1
      ? "1 of your contacts is on Diaspora Sync but isn't in your dating preferences. Switch to People to see them."
      : `${contactsOnAppCount} of your contacts are on Diaspora Sync but none match your dating preferences. Switch to People to see them.`;
  }
  return "No contacts found on Diaspora Sync yet. Invite them to join.";
}

function toPublicMatch(user: ContactUser): DatingContactMatch {
  return {
    userId: user.id,
    fullName: user.fullName,
    headline: user.datingProfile?.headline ?? null,
    photos: user.datingProfile?.photos ?? [],
    profileImageUrl:
      user.profile?.bio_profile_image_url ??
      user.profileImageUrl ??
      user.profile?.profileUrl ??
      null,
    hasDatingProfile: user.datingProfile !== null,
  };
}

/**
 * Match hashed phone numbers against active platform accounts (dating profile or
 * not) and persist every match. Raw contact values are hashed in memory and
 * never written to the database. Dating responses show only opposite-gender
 * contacts; the general contact book remains unfiltered.
 *
 * The caller must have an active contact-sync consent on record (or pass
 * `consent: true` on the first sync).
 */
export async function syncDatingContacts(
  userId: string,
  contacts: Array<ContactInput | string>,
  consent?: boolean,
  platform?: ClientPlatform,
): Promise<DatingContactSyncResult> {
  let existingGranted = false;
  try {
    const existingConsent = await getContactSyncConsent(userId);
    existingGranted = existingConsent?.granted === true;
  } catch {
    // consent table may be unavailable before migration; require explicit consent this call
  }

  const granted = consent === true || existingGranted;
  if (!granted) {
    throw new Error("CONTACT_CONSENT_REQUIRED");
  }

  const { users, totalContacts, lookupHashes } = await findContactUsers(userId, contacts);

  if (totalContacts > 0) {
    await persistContactMatches(userId, users, totalContacts, lookupHashes);
  }

  const viewer = await prisma.user.findUnique({
    where: { id: userId },
    select: { gender: true },
  });
  const genderRows: Array<{ id: string; gender: string | null }> = [];
  for (const chunk of chunkValues(users.map((user) => user.id))) {
    const rows = await prisma.user.findMany({
      where: { id: { in: chunk } },
      select: { id: true, gender: true },
    });
    genderRows.push(...rows);
  }
  const compatibleIds = new Set(
    genderRows.filter((row) => canDatingInteract(viewer?.gender, row.gender)).map((row) => row.id),
  );
  const compatibleUsers = users.filter((user) => compatibleIds.has(user.id));
  const publicMatches = compatibleUsers.map(toPublicMatch);
  const unmatchedCount = Math.max(totalContacts - publicMatches.length, 0);
  const contactsOnAppCount = users.length;
  const banner = buildDatingContactBanner({
    matchedCount: publicMatches.length,
    contactsOnAppCount,
    firstName: publicMatches[0]?.fullName || "someone",
  });

  let invite: Awaited<ReturnType<typeof buildInviteLink>> | null = null;
  try {
    invite = await buildInviteLink(userId, platform);
  } catch (error) {
    console.warn("[dating.contacts] failed to build invite link", { userId, error });
  }

  return {
    matchedCount: publicMatches.length,
    contactsOnAppCount,
    filteredByGenderCount: contactsOnAppCount - publicMatches.length,
    emptyStateCode: resolveDatingContactEmptyState({
      matchedCount: publicMatches.length,
      contactsOnAppCount,
    }),
    totalContacts,
    unmatchedCount,
    matches: publicMatches,
    banner,
    invite,
  };
}

/**
 * Persisted contact matches, including contacts without a dating profile.
 * Returns every matched account by default; pass `allGenders: false` for the
 * opposite-gender dating list.
 */
export async function getDatingContactMatches(
  userId: string,
  options: { allGenders?: boolean } = {},
): Promise<DatingContactMatch[]> {
  try {
    await refreshContactMatches(userId);
  } catch (error) {
    console.warn("[dating.contacts] failed to refresh contact matches", { userId, error });
  }

  const includeAllGenders = options.allGenders !== false;

  try {
    let allowedGenders: ReturnType<typeof oppositeGenderPreference> | undefined;
    if (!includeAllGenders) {
      const viewer = await prisma.user.findUnique({
        where: { id: userId },
        select: { gender: true },
      });
      allowedGenders = oppositeGenderPreference(viewer?.gender);
      if (allowedGenders.length === 0) return [];
    }

    const rows = await prisma.contactMatch.findMany({
      where: {
        userId,
        matchedUser: {
          ...(allowedGenders ? { gender: { in: allowedGenders } } : {}),
          isDeleted: false,
          accountStatus: {
            notIn: ["SUSPENDED" as const, "TERMINATED" as const, "DEACTIVATED" as const] as (
              "SUSPENDED" | "TERMINATED" | "DEACTIVATED"
            )[],
          },
          blockedUsers: { none: { blockedId: userId } },
          blockedBy: { none: { blockerId: userId } },
        },
      },
      orderBy: { createdAt: "desc" },
      select: { matchedUser: { select: contactUserSelect } },
      take: 2000,
    });

    return rows
      .filter((row) => row.matchedUser !== null)
      .map((row) => toPublicMatch(row.matchedUser));
  } catch (error) {
    console.warn("[dating.contacts] failed to read contact matches", { userId, error });
    return [];
  }
}

/**
 * Like {@link getDatingContactMatches}, but also reports how many synced
 * contacts are on the platform at all, so callers can tell "nobody joined yet"
 * apart from "nobody matches your dating preferences".
 *
 * Every matched contact is returned by default (the contact book / "People You
 * May Know" surface). Pass `allGenders: false` for the dating-only,
 * opposite-gender list.
 */
export async function getDatingContactSummary(
  userId: string,
  options: { allGenders?: boolean } = {},
): Promise<DatingContactSummary> {
  try {
    await refreshContactMatches(userId);
  } catch (error) {
    console.warn("[dating.contacts] failed to refresh contact matches", { userId, error });
  }

  const includeAllGenders = options.allGenders === true;
  let contactsOnAppCount = 0;
  let matches: DatingContactMatch[] = [];

  try {
    const viewer = includeAllGenders
      ? null
      : await prisma.user.findUnique({ where: { id: userId }, select: { gender: true } });

    const rows = await prisma.contactMatch.findMany({
      where: {
        userId,
        matchedUser: {
          isDeleted: false,
          accountStatus: {
            notIn: ["SUSPENDED" as const, "TERMINATED" as const, "DEACTIVATED" as const] as (
              "SUSPENDED" | "TERMINATED" | "DEACTIVATED"
            )[],
          },
          blockedUsers: { none: { blockedId: userId } },
          blockedBy: { none: { blockerId: userId } },
        },
      },
      orderBy: { createdAt: "desc" },
      select: { matchedUser: { select: datingContactUserSelect } },
      take: 2000,
    });

    const users = rows
      .map((row) => row.matchedUser)
      .filter((user): user is DatingContactUser => user !== null);
    contactsOnAppCount = users.length;
    const visible = includeAllGenders
      ? users
      : users.filter((user) => canDatingInteract(viewer?.gender, user.gender));
    matches = visible.map(toPublicMatch);
  } catch (error) {
    console.warn("[dating.contacts] failed to read contact matches", { userId, error });
  }

  let totalContacts = 0;
  try {
    const consent = await getContactSyncConsent(userId);
    totalContacts = consent?.contactCount ?? 0;
  } catch {
    // consent table may be unavailable before migration
  }

  const firstName = matches.map((match) => match.fullName).find(Boolean) ?? null;
  return {
    matches,
    matchedCount: matches.length,
    contactsOnAppCount,
    filteredByGenderCount: includeAllGenders ? 0 : contactsOnAppCount - matches.length,
    emptyStateCode: resolveDatingContactEmptyState({
      matchedCount: matches.length,
      contactsOnAppCount: includeAllGenders ? 0 : contactsOnAppCount,
    }),
    totalContacts,
    unmatchedCount: Math.max(totalContacts - matches.length, 0),
    banner: buildDatingContactBanner({
      matchedCount: matches.length,
      contactsOnAppCount,
      firstName,
    }),
  };
}

/** User ids in the caller's synced contacts that are on the platform. */
export async function getDatingContactUserIds(userId: string): Promise<Set<string>> {
  try {
    await refreshContactMatches(userId);
  } catch (error) {
    console.warn("[dating.contacts] failed to refresh contact ids", { userId, error });
  }

  try {
    const rows = await prisma.contactMatch.findMany({
      where: { userId },
      select: { matchedUserId: true },
      take: 5000,
    });
    return new Set(rows.map((row) => row.matchedUserId));
  } catch {
    return new Set();
  }
}

export async function getContactSyncStatus(userId: string): Promise<{
  granted: boolean;
  grantedAt: Date | null;
  lastSyncedAt: Date | null;
  contactCount: number;
  matchedCount: number;
}> {
  try {
    const [consent, matchedCount] = await Promise.all([
      getContactSyncConsent(userId),
      prisma.contactMatch.count({ where: { userId } }),
    ]);

    return {
      granted: consent?.granted ?? false,
      grantedAt: consent?.grantedAt ?? null,
      lastSyncedAt: consent?.lastSyncedAt ?? null,
      contactCount: consent?.contactCount ?? 0,
      matchedCount,
    };
  } catch {
    return {
      granted: false,
      grantedAt: null,
      lastSyncedAt: null,
      contactCount: 0,
      matchedCount: 0,
    };
  }
}

/** Revoke contact access and delete every derived match. */
export async function revokeDatingContactConsent(userId: string): Promise<void> {
  const { consent, supportsLookupHashes } = await getContactSyncConsentWithCapabilities(userId);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.contactMatch.deleteMany({ where: { userId } });
    if (supportsLookupHashes) {
      await tx.contactSyncConsent.upsert({
        where: { userId },
        create: { userId, granted: false, revokedAt: now, lookupHashes: [] },
        update: {
          granted: false,
          revokedAt: now,
          contactCount: 0,
          lookupHashes: [],
        },
      });
    } else {
      await upsertContactConsentWithoutHashes(tx, userId, {
        granted: false,
        grantedAt: consent?.grantedAt ?? null,
        revokedAt: now,
        lastSyncedAt: consent?.lastSyncedAt ?? null,
        contactCount: 0,
      });
    }
  });
}
