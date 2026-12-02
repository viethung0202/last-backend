-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "shippingProvince" TEXT,
ADD COLUMN     "shippingWard" TEXT,
ADD COLUMN     "shippingWardId" INTEGER;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "weight" INTEGER NOT NULL DEFAULT 500;

-- CreateTable
CREATE TABLE "StoreGhn" (
    "storeId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "shopId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreGhn_pkey" PRIMARY KEY ("storeId")
);

-- AddForeignKey
ALTER TABLE "StoreGhn" ADD CONSTRAINT "StoreGhn_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
