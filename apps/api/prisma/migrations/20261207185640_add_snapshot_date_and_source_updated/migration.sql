/*
  Warnings:

  - A unique constraint covering the columns `[variantId,snapshotDate]` on the table `PriceSnapshot` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `snapshotDate` to the `PriceSnapshot` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "PriceSnapshot" ADD COLUMN     "snapshotDate" DATE NOT NULL,
ADD COLUMN     "sourceUpdatedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "PriceSnapshot_variantId_snapshotDate_key" ON "PriceSnapshot"("variantId", "snapshotDate");
