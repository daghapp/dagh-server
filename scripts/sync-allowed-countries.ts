import { pathToFileURL } from "node:url";
import { prisma } from "../src/config/index.js";
import { allowedCountries } from "../src/seed-data/allowed-countries.js";

export async function syncAllowedCountries() {
  const allowedCodes = allowedCountries.map((country) => country.code);

  for (const country of allowedCountries) {
    await prisma.allowedCountry.upsert({
      where: { code: country.code },
      create: country,
      update: { name: country.name },
    });
  }

  const removed = await prisma.allowedCountry.deleteMany({
    where: { code: { notIn: allowedCodes } },
  });

  console.log(
    `Allowed countries: ${allowedCountries.length} synced${removed.count ? `, ${removed.count} removed` : ""}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  syncAllowedCountries()
    .catch((error) => {
      console.error("Allowed-country sync failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
