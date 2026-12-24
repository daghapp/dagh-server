import express from "express";
import rateLimit from "express-rate-limit";
import protectedRoute from "../middleware/protected.js";
import { requireAdult } from "../middleware/require-adult.js";
import { validate } from "../middleware/validation.js";
import {
  datingContactSyncSchema,
  datingLocationSchema,
  datingProfileSchema,
  discoveryPreferenceSchema,
  swipeSchema,
} from "../validator/datingValidation.js";
import {
  getMyDatingProfile,
  initDatingProfile,
  updateDatingProfile,
  deactivateDatingProfile,
  getDatingProfileById,
  getDatingProfileByUsername,
  getDatingProfileSuggestions,
  getDatingProfileShare,
  getDatingProfileStatus,
  getDiscoveryPreference,
  updateDiscoveryPreference,
  updateDatingLocation,
  getHeritageOptions,
} from "../modules/dating/dating.controller.js";
import {
  deleteContactsForDating,
  getContactsForDating,
  getContactsForDatingStatus,
  syncContactsForDating,
} from "../modules/dating/dating-contacts.controller.js";
import {
  recordSwipe,
  getRecommendations,
  getMyMatches,
  getLikesReceived,
  unmatchUser,
  getLikesSent,
  getRelationshipStatus,
} from "../modules/dating/swipe.controller.js";

const router = express.Router();

// Swipe limiter: e.g. max 200 swipes per 15 min per IP (anti-spam).
const swipeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { success: false, error: "Too many swipes, please slow down" },
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(protectedRoute);

// Dating is 18+. The picker check is client-side and skippable; this rejects
// under-18 accounts (and accounts with no date of birth) server-side.
//
// Profile setup (`POST /profile/init` and `PATCH /profile`) is exempt here:
// the account with no stored date of birth has to be able to submit the form
// that supplies one. Those two routes run the same gate after validation, with
// `allowDateOfBirthFromBody`, and the handler persists the value.
const profileSetupRoutes = new Set(["POST /profile/init", "PATCH /profile"]);
const adultGate = requireAdult("dating");
const profileAdultGate = requireAdult("dating", { allowDateOfBirthFromBody: true });

function normalizedRoutePath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

router.use((req, res, next) => {
  if (profileSetupRoutes.has(`${req.method} ${normalizedRoutePath(req.path)}`)) {
    return next();
  }
  return adultGate(req, res, next);
});

/**
 * @swagger
 * /dating/heritage-options:
 *   get:
 *     summary: Tiered heritage catalog for profile and discovery pickers
 *     description: >
 *       Returns the primary heritage identities, the full Ghanaian heritage
 *       groups and the diaspora roots. Clients should render from this catalog
 *       instead of hardcoding values, so a stored value is always one the
 *       server accepts.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Heritage catalog
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     primaryHeritage:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           value:
 *                             type: string
 *                           label:
 *                             type: string
 *                     ghanaianHeritage:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           group:
 *                             type: string
 *                           options:
 *                             type: array
 *                             items:
 *                               type: object
 *                               properties:
 *                                 value:
 *                                   type: string
 *                                 label:
 *                                   type: string
 *                     diasporaRoots:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           value:
 *                             type: string
 *                           label:
 *                             type: string
 *       401:
 *         description: Unauthorized
 */
router.get("/heritage-options", getHeritageOptions);

/**
 * @swagger
 * /dating/profile:
 *   get:
 *     summary: Get the authenticated user's dating profile
 *     description: Returns the dating profile with discovery preferences. `dateOfBirth` is the account-level value and is included at the top level as well as on `user`.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: The user's dating profile with discovery preferences and account-level dateOfBirth
 *       404:
 *         description: Dating profile not found
 *       500:
 *         description: Internal server error
 */
router.get("/profile", getMyDatingProfile);

/**
 * @swagger
 * /dating/profile/init:
 *   post:
 *     summary: Initialize the authenticated user's dating profile
 *     description: Accepts the full profile-creation payload so every field from the creation form is saved in one call. Idempotent.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               headline:
 *                 type: string
 *               about:
 *                 type: string
 *               photos:
 *                 type: array
 *                 items:
 *                   type: string
 *               heightCm:
 *                 type: integer
 *               interests:
 *                 type: array
 *                 items:
 *                   type: string
 *               lookingFor:
 *                 type: string
 *                 enum: [LONG_TERM_PARTNER, SHORT_TERM, FRIENDSHIP, NOT_SURE, MARRIAGE, LIFE_PARTNER, CASUAL]
 *               location:
 *                 type: string
 *               degree:
 *                 type: string
 *               university:
 *                 type: string
 *               profession:
 *                 type: string
 *               industry:
 *                 type: string
 *               workLocation:
 *                 type: string
 *               languages:
 *                 type: array
 *                 items:
 *                   type: string
 *               religion:
 *                 type: string
 *               hometown:
 *                 type: string
 *               fullName:
 *                 type: string
 *               gender:
 *                 type: string
 *                 enum: [MALE, FEMALE, OTHER, NON_BINARY, PREFER_NOT_TO_SAY]
 *               dateOfBirth:
 *                 type: string
 *                 format: date
 *               ethnicity:
 *                 type: string
 *                 enum: [African, Asian, Black_African_American, Caribbean, Caucassian_White, Hispanic_Latino, Middle_Eastern, Mixed, Native_American_Indigenous, Pacific_Islander, Other]
 *               heritageIdentities:
 *                 type: array
 *                 description: Tier-1 heritage identities. Empty defaults to "Open to All".
 *                 items:
 *                   type: string
 *                   enum: [GHANAIAN, AFRICAN_DIASPORA, CONTINENTAL_AFRICAN, OPEN_TO_ALL]
 *               ghanaianHeritage:
 *                 type: array
 *                 description: Tier-2 Ghanaian heritage groups from GET /dating/heritage-options
 *                 items:
 *                   type: string
 *               diasporaRoots:
 *                 type: array
 *                 description: Tier-2 diaspora roots from GET /dating/heritage-options
 *                 items:
 *                   type: string
 *     responses:
 *       201:
 *         description: Dating profile created
 *       200:
 *         description: Dating profile already exists
 *       500:
 *         description: Internal server error
 */
router.post("/profile/init", validate(datingProfileSchema), profileAdultGate, initDatingProfile);

/**
 * @swagger
 * /dating/profile:
 *   patch:
 *     summary: Update the authenticated user's dating profile
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               headline:
 *                 type: string
 *                 maxLength: 80
 *               about:
 *                 type: string
 *                 maxLength: 2000
 *               photos:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: uri
 *                 maxItems: 9
 *               heightCm:
 *                 type: integer
 *                 minimum: 120
 *                 maximum: 250
 *               interests:
 *                 type: array
 *                 items:
 *                   type: string
 *                 maxItems: 20
 *               lookingFor:
 *                 type: string
 *                 enum: [LONG_TERM_PARTNER, SHORT_TERM, FRIENDSHIP, NOT_SURE, MARRIAGE, LIFE_PARTNER, CASUAL]
 *               location:
 *                 type: string
 *                 description: Basic Info - current location
 *               degree:
 *                 type: string
 *                 description: Education & Career - degree
 *               university:
 *                 type: string
 *                 description: Education & Career - university
 *               profession:
 *                 type: string
 *                 description: Education & Career - profession
 *               industry:
 *                 type: string
 *                 description: Education & Career - industry
 *               workLocation:
 *                 type: string
 *                 description: Education & Career - work location
 *               languages:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Cultural Background - languages spoken
 *               religion:
 *                 type: string
 *                 description: Cultural Background - religion
 *               hometown:
 *                 type: string
 *                 description: Cultural Background - hometown / ancestral village
 *               fullName:
 *                 type: string
 *                 description: Account - full name (saved on the user's account)
 *               gender:
 *                 type: string
 *                 enum: [MALE, FEMALE, OTHER, NON_BINARY, PREFER_NOT_TO_SAY]
 *                 description: Account - gender (saved on the user's account)
 *               dateOfBirth:
 *                 type: string
 *                 format: date
 *                 description: Account - date of birth (saved on the user's account)
 *               ethnicity:
 *                 type: string
 *                 enum: [African, Asian, Black_African_American, Caribbean, Caucassian_White, Hispanic_Latino, Middle_Eastern, Mixed, Native_American_Indigenous, Pacific_Islander, Other]
 *                 description: Account - ethnicity (saved on the user's account)
 *               heritageIdentities:
 *                 type: array
 *                 description: Tier-1 heritage identities. Empty defaults to "Open to All".
 *                 items:
 *                   type: string
 *                   enum: [GHANAIAN, AFRICAN_DIASPORA, CONTINENTAL_AFRICAN, OPEN_TO_ALL]
 *               ghanaianHeritage:
 *                 type: array
 *                 description: Tier-2 Ghanaian heritage groups from GET /dating/heritage-options
 *                 items:
 *                   type: string
 *               diasporaRoots:
 *                 type: array
 *                 description: Tier-2 diaspora roots from GET /dating/heritage-options
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Dating profile updated
 *       404:
 *         description: Dating profile not found
 *       500:
 *         description: Internal server error
 */
router.patch("/profile", validate(datingProfileSchema), profileAdultGate, updateDatingProfile);

/**
 * @swagger
 * /dating/profile/deactivate:
 *   delete:
 *     summary: Deactivate the authenticated user's dating profile
 *     description: Removes the dating profile and discovery preferences. The user can re-initialize later.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dating profile deactivated
 *       404:
 *         description: Dating profile not found
 *       500:
 *         description: Internal server error
 */
router.delete("/profile/deactivate", deactivateDatingProfile);

/**
 * @swagger
 * /dating/profile/status:
 *   get:
 *     summary: Get dating profile status (used to skip onboarding for returning users)
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile existence and completion status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     hasProfile:
 *                       type: boolean
 *                     profileStatus:
 *                       type: string
 *                       enum: [INCOMPLETE, COMPLETE]
 *                     profile:
 *                       type: object
 *                       nullable: true
 *                       description: The dating profile (with discovery preferences) when present, otherwise null
 *       500:
 *         description: Internal server error
 */
router.get("/profile/status", getDatingProfileStatus);

/**
 * @swagger
 * /dating/profile/{userId}:
 *   get:
 *     summary: Get a public dating profile by user id
 *     description: |
 *       Opposite-gender profiles are returned normally. Same-gender dating
 *       profiles are always rejected, even when the target is in the caller's
 *       synced contacts (e.g. the “People You May Know” list). Contacts without
 *       a dating profile get a basic fallback card built from their account
 *       data, flagged with `hasDatingProfile: false`,
 *       `isContactFallback: true`, `notOnDatingPlatform: true`, and
 *       `profileStatus: "NOT_ON_DATING_PLATFORM"`; the response message states
 *       that the contact is not on the dating platform yet.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: The public dating profile, or a basic contact fallback profile
 *       403:
 *         description: |
 *           Profile not viewable. Same-gender (or unmatchable-gender) views
 *           return a specific explanation with `details.code:
 *           "DATING_GENDER_MISMATCH"`. Blocked views stay generic
 *           ("Couldn't load profile.") with `details.code: "PROFILE_UNAVAILABLE"`
 *           so block status is never revealed.
 *       404:
 *         description: Profile not found
 *       500:
 *         description: Internal server error
 */
router.get("/profile/search", getDatingProfileByUsername);
router.get("/profile/suggestions", getDatingProfileSuggestions);
router.get("/profile/share", getDatingProfileShare);
router.get("/profile/:userId", getDatingProfileById);

/**
 * @swagger
 * /dating/preferences:
 *   get:
 *     summary: Get the authenticated user's discovery preferences
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Discovery preferences
 *       404:
 *         description: Discovery preferences not set
 *       500:
 *         description: Internal server error
 */
router.get("/preferences", getDiscoveryPreference);

/**
 * @swagger
 * /dating/preferences:
 *   put:
 *     summary: Create or update the authenticated user's discovery preferences
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               lookingFor:
 *                 type: string
 *                 enum: [LONG_TERM_PARTNER, SHORT_TERM, FRIENDSHIP, NOT_SURE, MARRIAGE, LIFE_PARTNER, CASUAL]
 *               genderPreference:
 *                 type: array
 *                 description: Stored but ignored by the server-side opposite-gender rule
 *                 items:
 *                   type: string
 *                   enum: [MALE, FEMALE, OTHER, NON_BINARY, PREFER_NOT_TO_SAY]
 *               minAge:
 *                 type: integer
 *                 minimum: 18
 *               maxAge:
 *                 type: integer
 *                 maximum: 99
 *               maxDistanceKm:
 *                 type: integer
 *                 minimum: 1
 *               globalDiscovery:
 *                 type: boolean
 *                 description: Master switch. True (default) discovers across Ghana and the global diaspora; false applies the scope fields below.
 *               countryCode:
 *                 type: string
 *                 nullable: true
 *                 description: ISO 3166-1 alpha-2 code, applied only when globalDiscovery is false
 *               region:
 *                 type: string
 *                 nullable: true
 *                 description: Ghana region or international region, applied only when globalDiscovery is false
 *               city:
 *                 type: string
 *                 nullable: true
 *                 description: City or diaspora hub, applied only when globalDiscovery is false
 *               heritagePreference:
 *                 type: array
 *                 description: Tier-1 heritage filter. Empty or OPEN_TO_ALL (default) means no filter.
 *                 items:
 *                   type: string
 *                   enum: [GHANAIAN, AFRICAN_DIASPORA, CONTINENTAL_AFRICAN, OPEN_TO_ALL]
 *               locationLat:
 *                 type: number
 *                 nullable: true
 *                 minimum: -90
 *                 maximum: 90
 *               locationLng:
 *                 type: number
 *                 nullable: true
 *                 minimum: -180
 *                 maximum: 180
 *               locationName:
 *                 type: string
 *                 nullable: true
 *               showProfile:
 *                 type: boolean
 *               showOnlineStatus:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Discovery preferences updated
 *       404:
 *         description: Dating profile not found
 *       500:
 *         description: Internal server error
 */
router.put("/preferences", validate(discoveryPreferenceSchema), updateDiscoveryPreference);

/**
 * @swagger
 * /dating/location:
 *   put:
 *     summary: Refresh the caller's dating location
 *     description: Used as a location heartbeat for proximity alerts. Only locations refreshed within the last 12 hours are considered.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               locationLat:
 *                 type: number
 *               locationLng:
 *                 type: number
 *               locationName:
 *                 type: string
 *                 nullable: true
 *               countryCode:
 *                 type: string
 *                 nullable: true
 *                 description: ISO 3166-1 alpha-2 code for the saved scope
 *               region:
 *                 type: string
 *                 nullable: true
 *               city:
 *                 type: string
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Location updated
 *       400:
 *         description: Invalid coordinates
 *       404:
 *         description: Dating profile not found
 *       500:
 *         description: Internal server error
 */
router.put("/location", validate(datingLocationSchema), updateDatingLocation);

/**
 * @swagger
 * /dating/contacts/sync:
 *   post:
 *     summary: Sync device contacts for dating discovery
 *     description: |
 *       Requires OS contact permission and explicit `consent: true` on the first
 *       sync. Contacts are hashed in memory; only SHA-256 phone hashes are compared.
 *       Every matched contact is persisted, but dating responses include only
 *       opposite-gender active accounts, not just dating users.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               contacts:
 *                 type: array
 *                 maxItems: 5000
 *                 items:
 *                   oneOf:
 *                     - type: string
 *                       example: "+233201234567"
 *                     - type: object
 *                       properties:
 *                         name:
 *                           type: string
 *                         phone:
 *                           type: string
 *                         email:
 *                           type: string
 *                           format: email
 *                           description: Optional; lets social/Apple/Google sign-ups match without a phone hash.
 *               consent:
 *                 type: boolean
 *                 description: Must be true on the first sync (OS contact permission granted)
 *     responses:
 *       200:
 *         description: Contacts synced
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: "#/components/schemas/DatingContactSyncResult"
 *       400:
 *         description: No contacts supplied
 *       403:
 *         description: Contact permission not granted
 *       500:
 *         description: Internal server error
 */
router.post("/contacts/sync", validate(datingContactSyncSchema), syncContactsForDating);

/**
 * @swagger
 * /dating/contacts/matches:
 *   get:
 *     summary: List contacts who are on the platform
 *     description: |
 *       Returns matched active accounts, applying the opposite-gender dating
 *       rule by default, so “From Your Contacts” only shows people the viewer
 *       can actually date. When contacts exist but are excluded by gender,
 *       `matchedCount` is 0 while `contactsOnAppCount` > 0,
 *       `filteredByGenderCount` > 0, `emptyStateCode` is
 *       `ALL_CONTACTS_FILTERED_BY_GENDER`, and `banner` explains why — do not
 *       render the "no contacts on Diaspora Sync" empty state in that case.
 *       Pass `scope=people` (or `allGenders=true`) for the full contact book,
 *       including same-gender contacts and contacts whose gender is not set.
 *       Dating fields are null when the user has no dating profile.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: allGenders
 *         schema:
 *           type: boolean
 *         description: Set to true for the full contact book. Defaults to false (opposite-gender dating list).
 *       - in: query
 *         name: scope
 *         schema:
 *           type: string
 *           enum: [people, dating]
 *         description: Use `dating` (default) for opposite-gender matches or `people` for the full contact book.
 *     responses:
 *       200:
 *         description: Contact matches
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     matchedCount:
 *                       type: integer
 *                     contactsOnAppCount:
 *                       type: integer
 *                       description: Synced contacts on the platform, regardless of gender.
 *                     filteredByGenderCount:
 *                       type: integer
 *                       description: Contacts hidden by the opposite-gender dating rule.
 *                     emptyStateCode:
 *                       type: string
 *                       enum: [CONTACTS_FOUND, ALL_CONTACTS_FILTERED_BY_GENDER, NO_CONTACTS_ON_APP]
 *                       description: Use this to select the From Your Contacts empty state.
 *                     totalContacts:
 *                       type: integer
 *                     unmatchedCount:
 *                       type: integer
 *                     banner:
 *                       type: string
 *                     matches:
 *                       type: array
 *                       items:
 *                         $ref: "#/components/schemas/DatingContactMatch"
 *       500:
 *         description: Internal server error
 */
router.get("/contacts/matches", getContactsForDating);

/**
 * @swagger
 * /dating/contacts/status:
 *   get:
 *     summary: Get contact-sync permission and match status
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Contact sync status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: "#/components/schemas/DatingContactStatus"
 *       500:
 *         description: Internal server error
 */
router.get("/contacts/status", getContactsForDatingStatus);

/**
 * @swagger
 * /dating/contacts:
 *   delete:
 *     summary: Revoke contact permission and delete derived matches
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Contact access revoked
 *       500:
 *         description: Internal server error
 */
router.delete("/contacts", deleteContactsForDating);

/**
 * @swagger
 * /dating/swipe:
 *   post:
 *     summary: Record a swipe (LIKE, SUPER_LIKE, or PASS). A mutual LIKE creates a match and a conversation.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - targetId
 *               - direction
 *             properties:
 *               targetId:
 *                 type: string
 *                 format: uuid
 *               direction:
 *                 type: string
 *                 enum: [LIKE, SUPER_LIKE, PASS]
 *     responses:
 *       201:
 *         description: Swipe recorded (match included when mutual)
 *       400:
 *         description: Cannot swipe on yourself
 *       403:
 *         description: Cannot swipe on a blocked user
 *       404:
 *         description: Target has no dating profile
 *       409:
 *         description: Already swiped on this user
 *       500:
 *         description: Internal server error
 */
router.post("/swipe", swipeLimiter, validate(swipeSchema), recordSwipe);

/**
 * @swagger
 * /dating/recommendations:
 *   get:
 *     summary: Get ranked discovery candidates for the current user
 *     description: |
 *       Returns candidates enriched with relationshipStatus and canSendInterest fields.
 *       Requires completed KYC verification. Optionally pass `tourRequestId` to filter
 *       candidates by schedule overlap and proximity to the trip's geofence.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 50
 *       - in: query
 *         name: offset
 *         schema:
 *           type: integer
 *           default: 0
 *       - in: query
 *         name: tourRequestId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Tour request id to derive the trip geofence and date window
 *       - in: query
 *         name: contactsOnly
 *         schema:
 *           type: boolean
 *         description: When true, only candidates from the caller's synced contacts are returned
 *     responses:
 *       200:
 *         description: Ranked list of candidates with relationship state
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       userId:
 *                         type: string
 *                       fullName:
 *                         type: string
 *                       profile:
 *                         type: object
 *                       relationshipStatus:
 *                         type: string
 *                         enum: [NONE, INTEREST_SENT, INTEREST_RECEIVED, MATCHED, PASSED, BLOCKED]
 *                       canSendInterest:
 *                         type: boolean
 *                       heritageIdentities:
 *                         type: array
 *                         items:
 *                           type: string
 *                       ghanaianHeritage:
 *                         type: array
 *                         items:
 *                           type: string
 *                       diasporaRoots:
 *                         type: array
 *                         items:
 *                           type: string
 *                       isContactMatch:
 *                         type: boolean
 *                         description: True when the candidate is in the caller's synced contacts
 *                       familiar:
 *                         type: boolean
 *                         description: Alias of isContactMatch for frontend display
 *                       reasons:
 *                         type: array
 *                         items:
 *                           type: string
 *                         description: Labels explaining the recommendation (for example, In your contacts)
 *                       scheduleOverlapDays:
 *                         type: integer
 *                       withinGeofence:
 *                         type: boolean
 *       403:
 *         description: KYC verification required to use dating
 *       500:
 *         description: Internal server error
 */
router.get("/recommendations", getRecommendations);

/**
 * @swagger
 * /dating/matches:
 *   get:
 *     summary: Get all active matches for the current user
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of matches with partner profiles
 *       500:
 *         description: Internal server error
 */
router.get("/matches", getMyMatches);

/**
 * @swagger
 * /dating/likes-received:
 *   get:
 *     summary: List users who liked the current user
 *     description: Returns the count of likes received. Paid-tier users also receive full swiper profiles.
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Likes received
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     count:
 *                       type: integer
 *                     profiles:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           fullName:
 *                             type: string
 *                           gender:
 *                             type: string
 *                           dateOfBirth:
 *                             type: string
 *                             format: date-time
 *                           ethnicity:
 *                             type: string
 *                           profile:
 *                             type: object
 *                             properties:
 *                               bio_profile_image_url:
 *                                 type: string
 *                               profileUrl:
 *                                 type: string
 *                           datingProfile:
 *                             type: object
 *                             properties:
 *                               headline:
 *                                 type: string
 *                               photos:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *                               about:
 *                                 type: string
 *                               heightCm:
 *                                 type: integer
 *                               interests:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *                               lookingFor:
 *                                 type: string
 *                                 enum: [LONG_TERM_PARTNER, SHORT_TERM, FRIENDSHIP, NOT_SURE, MARRIAGE, LIFE_PARTNER, CASUAL]
 *                               location:
 *                                 type: string
 *                               degree:
 *                                 type: string
 *                               university:
 *                                 type: string
 *                               profession:
 *                                 type: string
 *                               industry:
 *                                 type: string
 *                               workLocation:
 *                                 type: string
 *                               languages:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *                               religion:
 *                                 type: string
 *                               hometown:
 *                                 type: string
 *                               heritageIdentities:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *                               ghanaianHeritage:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *                               diasporaRoots:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *       500:
 *         description: Internal server error
 */
router.get("/likes-received", getLikesReceived);

/**
 * @swagger
 * /dating/likes-sent:
 *   get:
 *     summary: List outgoing interests sent by the current user
 *     description: Returns a cursor-paginated list of outgoing likes/super-likes with target user profiles and current status (PENDING or MATCHED).
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 50
 *       - in: query
 *         name: cursor
 *         schema:
 *           type: string
 *         description: Cursor (ID of the last item) for pagination
 *     responses:
 *       200:
 *         description: Sent interests retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                             description: Interest/swipe ID
 *                           targetUserId:
 *                             type: string
 *                           direction:
 *                             type: string
 *                             enum: [LIKE, SUPER_LIKE]
 *                           status:
 *                             type: string
 *                             enum: [PENDING, MATCHED, DECLINED, EXPIRED, CANCELLED]
 *                             description: "PENDING: awaiting response. MATCHED: mutual like. DECLINED/EXPIRED/CANCELLED: if supported."
 *                           createdAt:
 *                             type: string
 *                             format: date-time
 *                           targetUser:
 *                             type: object
 *                             properties:
 *                               id:
 *                                 type: string
 *                               profile:
 *                                 type: object
 *                                 properties:
 *                                   fullName:
 *                                     type: string
 *                                   photos:
 *                                     type: array
 *                                     items:
 *                                       type: string
 *                     nextCursor:
 *                       type: string
 *                       nullable: true
 *       500:
 *         description: Internal server error
 */
router.get("/likes-sent", getLikesSent);

/**
 * @swagger
 * /dating/relationship-status/{userId}:
 *   get:
 *     summary: Get relationship status with a specific user
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Relationship status retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     userId:
 *                       type: string
 *                     relationshipStatus:
 *                       type: string
 *                       enum: [NONE, INTEREST_SENT, INTEREST_RECEIVED, MATCHED, PASSED, BLOCKED]
 *                     canSendInterest:
 *                       type: boolean
 *                     interestId:
 *                       type: string
 *                       nullable: true
 *                       description: Swipe ID if interest was sent
 *                     sentAt:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *       500:
 *         description: Internal server error
 */
router.get("/relationship-status/:userId", getRelationshipStatus);

/**
 * @swagger
 * /dating/matches/{matchId}:
 *   delete:
 *     summary: Unmatch a user (soft-remove the match)
 *     tags: [Dating]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: matchId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Unmatched successfully
 *       404:
 *         description: Match not found
 *       500:
 *         description: Internal server error
 */
router.delete("/matches/:matchId", unmatchUser);

export { router };
