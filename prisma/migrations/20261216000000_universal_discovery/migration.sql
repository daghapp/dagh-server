-- Universal, two-way discovery and inclusive heritage.
--
-- Additive only: existing columns and enum values are kept so older clients
-- keep working. New profile fields default to empty arrays, and the discovery
-- scope columns are only consulted when globalDiscovery is false.

-- Relationship intent: add the universal labels without dropping the originals.
BEGIN;
CREATE TYPE "LookingFor_new" AS ENUM ('LONG_TERM_PARTNER', 'SHORT_TERM', 'FRIENDSHIP', 'NOT_SURE', 'MARRIAGE', 'LIFE_PARTNER', 'CASUAL');
ALTER TABLE "dating_profiles" ALTER COLUMN "lookingFor" TYPE "LookingFor_new" USING ("lookingFor"::text::"LookingFor_new");
ALTER TABLE "discovery_preferences" ALTER COLUMN "lookingFor" TYPE "LookingFor_new" USING ("lookingFor"::text::"LookingFor_new");
ALTER TYPE "LookingFor" RENAME TO "LookingFor_old";
ALTER TYPE "LookingFor_new" RENAME TO "LookingFor";
DROP TYPE "public"."LookingFor_old";
COMMIT;

-- Tiered heritage on the dating profile.
ALTER TABLE "dating_profiles"
  ADD COLUMN IF NOT EXISTS "heritageIdentities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "ghanaianHeritage" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "diasporaRoots" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Two-way discovery scope plus the tier-1 heritage filter.
ALTER TABLE "discovery_preferences"
  ADD COLUMN IF NOT EXISTS "countryCode" TEXT,
  ADD COLUMN IF NOT EXISTS "region" TEXT,
  ADD COLUMN IF NOT EXISTS "city" TEXT,
  ADD COLUMN IF NOT EXISTS "heritagePreference" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
