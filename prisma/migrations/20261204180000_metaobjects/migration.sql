-- AlterEnum
ALTER TYPE "MetafieldType" ADD VALUE 'IMAGE';

-- CreateTable
CREATE TABLE "MetaobjectDefinition" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetaobjectDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Metaobject" (
    "id" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "values" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Metaobject_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MetaobjectDefinition_storeId_type_key" ON "MetaobjectDefinition"("storeId", "type");

-- CreateIndex
CREATE INDEX "Metaobject_definitionId_idx" ON "Metaobject"("definitionId");

-- AddForeignKey
ALTER TABLE "MetaobjectDefinition" ADD CONSTRAINT "MetaobjectDefinition_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Metaobject" ADD CONSTRAINT "Metaobject_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "MetaobjectDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

