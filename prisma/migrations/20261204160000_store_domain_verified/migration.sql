-- Custom domains must be proven with a DNS TXT record before they resolve to a store.
ALTER TABLE "StoreDomain" ADD COLUMN "verifiedAt" TIMESTAMP(3);

-- existing rows are the platform subdomains (<slug>.<ROOT_DOMAIN>), which need no proof
UPDATE "StoreDomain" SET "verifiedAt" = "createdAt";
