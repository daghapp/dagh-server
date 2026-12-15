import { z } from "zod";
import { TourType, DayType, SiteCategory, TransitProfile } from "../../generated/prisma/client.js";
import { GHANA_REGIONS } from "../helpers/itinerary-routing.js";
import type { TravelNote } from "../helpers/transit-profile.js";

export type { TravelNote };

const regionEnum = z.enum(GHANA_REGIONS, {
  message: "startRegion must be a valid Ghanaian region",
});

export const createTourRequestSchema = z.object({
  tourSiteIds: z
    .array(z.string().uuid({ message: "Each tour site ID must be a valid UUID" }))
    .min(1, { message: "Please select at least one tour site" })
    .max(50, { message: "Too many tour sites selected" }),

  tourType: z.enum(["GROUP", "SINGLE"], {
    message: "Tour type must be either GROUP or SINGLE",
  }),

  durationDays: z
    .number()
    .int({ message: "Duration must be a whole number of days" })
    .min(1, { message: "Tour must be at least 1 touring day" })
    .max(30, { message: "Tour cannot exceed 30 touring days" }),

  // Hub the loop is anchored to. When omitted, it is inferred from the selected
  // sites rather than hard-defaulted to Central. Send it explicitly to override.
  startRegion: regionEnum.optional(),

  // Optional calendar start (ISO-8601). When set, every generated day carries
  // its real date; when omitted the plan stays day-numbered only.
  startDate: z.coerce.date({ message: "startDate must be a valid date" }).optional(),

  // Trip pace caps sites per touring day: RELAXED 2, BALANCED 3, PACKED 4.
  pace: z
    .enum(["RELAXED", "BALANCED", "PACKED"], {
      message: "pace must be RELAXED, BALANCED or PACKED",
    })
    .optional()
    .default("BALANCED"),

  // Explicit opt-in to more than two Greater Accra nights. Off by default so the
  // engine keeps Accra to the arrival/departure gateways and cuts urban lodging.
  allowAccraOvernight: z.boolean().optional().default(false),

  relocationInterest: z.boolean().optional().default(false),

  apartmentType: z.enum(["HOTEL", "GUESTHOUSE", "AIRBNB", "APARTMENTS", "MOTEL"]).optional(),

  transportType: z.enum(["TROTRO", "UBER", "RENTED_VEHICLE", "NONE"]).optional(),

  companionInterest: z.boolean().optional().default(false),

  // Tour-to-dating integration: opt-in to casual-dating recommendations during
  // the trip. When true, the request is gated behind full KYC verification.
  casualDatingInterest: z.boolean().optional().default(false),
});

// ─────────────────────────────────────────
// LOCAL ENUMS (mirror Prisma enums)
// These are duplicated here so the code compiles before
// `prisma generate` has been run against a live DB.
// Once generated, you can import directly from @prisma/client.
// ─────────────────────────────────────────

// ─────────────────────────────────────────
// REQUEST TYPES (incoming from frontend)
// ─────────────────────────────────────────

export interface CreateTourRequestBody {
  tourSiteIds: string[];
  tourType: TourType;
  durationDays: number; // touring days only
  startRegion?: string;
  startDate?: Date;
  pace?: "RELAXED" | "BALANCED" | "PACKED";
  allowAccraOvernight?: boolean;
  relocationInterest?: boolean;
}

// ─────────────────────────────────────────
// RESPONSE TYPES (outgoing to frontend)
// ─────────────────────────────────────────

export interface TourSiteResponse {
  id: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  description: string;
  history?: string | null;
  imageUrl: string | null;
  imageCredit?: string | null;
  category: SiteCategory;
  // Accessibility tier driving the mobility engine (§2): URBAN_CENTER |
  // PERI_URBAN | RURAL.
  transitProfile?: string;
}

// ─────────────────────────────────────────
// ACCOMMODATION ENGINE (§1) — tiered verified → external options
// ─────────────────────────────────────────

export interface AccommodationOption {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  // Platform property type (HOTEL | GUESTHOUSE | AIRBNB | APARTMENTS | MOTEL);
  // null on external rows we could not confidently classify.
  propertyType: string | null;
  // "verified" = internal provider database; "external" = geographic
  // fallback discovery around the tour site.
  source: "verified" | "external";
  // Present only on fallback injections ("Suggested Alternative Accommodation").
  tag?: string;
  // Rich media, descriptions, and ratings to aid decision-making (both DB and Google Places)
  imageUrl?: string | null;
  images?: string[];
  description?: string | null;
  address?: string | null;
  basePricePerNight?: number | null;
  avgRating?: number;
  reviewCount?: number;
  googleMapsUrl?: string | null;
}

// ─────────────────────────────────────────
// MOBILITY ENGINE (§2) — transit profile + transit options per site
// ─────────────────────────────────────────

export type MobilityAnchor = {
  id: string;
  latitude: number;
  longitude: number;
  region?: string;
  transitProfile?: TransitProfile | null;
};

export interface PublicTransportOption {
  // Discriminant for the `available_transports` union — distinguishes a
  // public-transport suggestion (STC/VIP coach, trotro, domestic air) from a
  // car-rental recommendation (TransportRecommendation).
  kind: "public_transport";
  id: string;
  mode: "INTERCITY_BUS" | "TROTRO" | "DOMESTIC_AIR";
  operator: string;
  originCity: string;
  originStation: string | null;
  originLat: number | null;
  originLng: number | null;
  destinationCity: string | null;
  destinationRegion: string | null;
  notes: string | null;
  // Distance from the tour site to the boarding point (null when the catalog
  // row has no coordinates).
  distanceKm: number | null;
  source: "primary" | "fallback";
  // Present only when the option was surfaced by the fallback tier
  // ("Suggested Alternative Transport").
  tag?: string;
}

export interface CarRentalOption {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  transportType: string | null;
  locationAddress: string;
  avgRating: number;
  imageUrl: string | null;
  vehicleMake: string;
  vehicleModel: string;
  dailyRate: number;
  driverRequired: boolean;
  source: "verified";
  tag?: string;
}

export interface SiteMobility {
  siteId: string;
  transitProfile: string;
  // Ride-hailing availability (URBAN_CENTER corridors only).
  rideHailing: string[];
  // On-the-ground local transit guidance (trotro/station-based for peri/rural).
  localTransit: string[];
  intercityBus: PublicTransportOption[];
  trotro: PublicTransportOption[];
  air: PublicTransportOption[];
  carRentals: CarRentalOption[];
  // Flat advisory list mirroring the legacy `transportHints` field.
  hints: string[];
  // Rich structured travel notes with descriptions and practical tips for user decision-making
  structuredTravelNotes?: TravelNote[];
}

export interface ItineraryDaySiteResponse {
  visitOrder: number;
  site: TourSiteResponse;
  // Tiered accommodation options within the default 5 km radius of this site;
  // external fallbacks arrive tagged "Suggested Alternative Accommodation".
  accommodationOptions: AccommodationOption[];
  // Tiered public-transport options (STC/VIP intercity coaches, trotro
  // corridors, domestic air) around this site — same primary/fallback strategy
  // as accommodationOptions, fallbacks tagged "Suggested Alternative Transport".
  publicTransportOptions: PublicTransportOption[];
  // Full mobility profile for this location (null when the traveller opted
  // out of transport with transportType NONE).
  mobility: SiteMobility | null;
}

export interface LocalProviderRecommendation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  // Echo of the provider's own classification, so the frontend can tell an
  // exact-type match from a best-effort fallback (present on the relevant
  // recommendation: apartmentType on accommodation, transportType on transport).
  apartmentType?: string | null;
  transportType?: string | null;
}

// Car-rental recommendation. Richer than the generic location recommendation
// because selecting a rental is a real decision: the fleet, price and terms
// must be visible to the traveller, not just the provider's name.
export interface TransportRecommendation {
  // Discriminant for the `available_transports` union (see PublicTransportOption).
  kind: "car_rental";
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  transportType: string | null;
  locationAddress: string;
  avgRating: number;
  reviewCount: number;
  imageUrl: string | null;
  vehicleMake: string;
  vehicleModel: string;
  vehicleYear: number;
  transmission: string;
  fuelType: string;
  dailyRate: number;
  driverRequired: boolean;
}

// Top-level `available_transports` list: verified car rentals plus tiered
// public-transport suggestions (STC/VIP, trotro, domestic air). Discriminate on
// `kind` — car rentals carry fleet/pricing detail, public transport carries the
// operator/boarding-point detail.
export type AvailableTransport = TransportRecommendation | PublicTransportOption;

export interface DatingSocialBlockProfile {
  datingProfileId: string;
  userId: string;
  fullName: string;
  headline?: string | null;
  photos: string[];
  about?: string | null;
  interests: string[];
  profileImage?: string | null;
}

export interface DatingSocialBlock {
  type: "SOCIAL";
  profile: DatingSocialBlockProfile;
}

export interface ItineraryDayResponse {
  dayNumber: number;
  // Calendar date (YYYY-MM-DD) when the request supplied a start date,
  // otherwise null. Day 1 is the arrival/preparation day.
  date: string | null;
  // Estimated travel within the day, in visit order: road km when a road
  // matrix was available, otherwise straight-line km.
  distanceKm: number;
  // Road drive time in minutes, or null when only straight-line is known.
  driveTimeMin: number | null;
  dayType: DayType;
  // Descriptive, human-readable label, e.g.
  // "Day 3: Canopy Walk & Coastal Heritage (Central Region)".
  title: string | null;
  // Primary region the day is anchored to.
  region: string | null;
  sites: ItineraryDaySiteResponse[];
  // Providers native to this day's region, assigned as the traveller crosses
  // regional boundaries to cut idle transfer cost.
  localAccommodation: LocalProviderRecommendation | null;
  localTransport: TransportRecommendation | null;
  // The rental the traveller confirmed for this day (null = using the
  // localTransport recommendation). Set via
  // POST /itinerary/:tourRequestId/days/:dayNumber/transport.
  selectedTransport: TransportRecommendation | null;
  transportHints: string[]; // Dynamic transport suggestions based on transit profile
  structuredTravelNotes?: TravelNote[];
  socialBlocks: DatingSocialBlock[];
}

export interface ItineraryLocationRecommendation {
  id: string;
  name?: string;
  latitude?: number;
  longitude?: number;
  region?: string;
  distanceKm?: number;
  imageUrl?: string | null;
  images?: string[];
  description?: string | null;
  address?: string | null;
  basePricePerNight?: number | null;
  avgRating?: number;
  reviewCount?: number;
  googleMapsUrl?: string | null;
}

export interface ItineraryResponse {
  id: string;
  tourRequestId: string;
  isFeasible: boolean;
  feasibilityError: string | null;
  totalDays: number;
  dateCreated: Date;
  // Ordered, de-duplicated region cascade actually traversed by the loop.
  routeRegions: string[];
  // Nights attributed to Greater Accra (surfaced for the cost limiter).
  accraNights: number;
  // Non-fatal advisories, e.g. the Accra night-cap breach.
  warnings: string[];
  days: ItineraryDayResponse[];

  // Recommendations derived from the user's selected accommodation/transport preferences
  available_hotels: ItineraryLocationRecommendation[];
  // Verified car rentals first, then tiered public-transport suggestions
  // (STC/VIP, trotro, air) — discriminate on `kind`.
  available_transports: AvailableTransport[];
  transportHints: string[]; // Dynamic transport suggestions per transit profile
  structuredTravelNotes?: TravelNote[];

  // Tour → dating: selected dating profiles merged into the itinerary timeline.
  datingSelections: (DatingSocialBlockProfile & { selectedAt: Date })[];
}

export interface CreateTourResponse {
  success: boolean;
  message: string;
  data: {
    tourRequestId: string;
    itinerary: ItineraryResponse | null;
  } | null;
  error?: string;
}

// ─────────────────────────────────────────
// INTERNAL SERVICE TYPES
// ─────────────────────────────────────────

export interface SiteWithCoords {
  id: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  description: string;
  history?: string | null;
  imageUrl: string | null;
  imageCredit?: string | null;
  category: SiteCategory;
  distanceFromOrigin: number; // km — calculated at runtime
}

export interface DayGroup {
  sites: SiteWithCoords[];
}

export interface FeasibilityResult {
  feasible: boolean;
  error: string | null;
}

// // Alias used by the service (matches zod inferred output)
// export type CreateTourRequestInput = {
//   tourSiteIds: string[];
//   tourType: TourType;
//   durationDays: number;
//   primaryPlaceOfStay: string;
//   proofOfAccommodationUrl?: string;
//   relocationInterest: boolean;
// };

export type ItineraryDayInput = {
  dayNumber: number;
  dayType: DayType;
  relocationRequired: boolean;
  title?: string;
  region?: string | null;
  sites?: {
    create: Array<{ tourSiteId: string; visitOrder: number }>;
  };
};

export type CreateTourRequestInput = Omit<z.infer<typeof createTourRequestSchema>, "pace"> & {
  userId: string;
  // Optional so direct service callers (and older clients) stay compatible;
  // the HTTP schema defaults it to BALANCED.
  pace?: "RELAXED" | "BALANCED" | "PACKED";
};
