/*
  Warnings:

  - You are about to alter the column `acquiredPrice` on the `Holding` table. The data in that column could be lost. The data in that column will be cast from `Decimal(65,30)` to `Decimal(10,2)`.
  - You are about to alter the column `price` on the `PriceSnapshot` table. The data in that column could be lost. The data in that column will be cast from `Decimal(65,30)` to `Decimal(10,2)`.

*/
-- AlterTable
ALTER TABLE "Holding" ALTER COLUMN "acquiredPrice" SET DATA TYPE DECIMAL(10,2);

-- AlterTable
ALTER TABLE "PriceSnapshot" ALTER COLUMN "price" SET DATA TYPE DECIMAL(10,2);
