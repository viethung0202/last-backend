-- AlterEnum
ALTER TYPE "MetafieldType" ADD VALUE 'METAOBJECT';

-- CreateEnum
CREATE TYPE "MetafieldOwner" AS ENUM ('PRODUCT', 'COLLECTION', 'CUSTOMER');

-- DropIndex
DROP INDEX "MetafieldDefinition_storeId_key_key";

-- AlterTable
ALTER TABLE "MetafieldDefinition" ADD COLUMN     "owner" "MetafieldOwner" NOT NULL DEFAULT 'PRODUCT',
ADD COLUMN     "refType" TEXT;

-- AlterTable
ALTER TABLE "Collection" ADD COLUMN     "metafields" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "metafields" JSONB NOT NULL DEFAULT '{}';

-- CreateIndex
CREATE UNIQUE INDEX "MetafieldDefinition_storeId_owner_key_key" ON "MetafieldDefinition"("storeId", "owner", "key");
