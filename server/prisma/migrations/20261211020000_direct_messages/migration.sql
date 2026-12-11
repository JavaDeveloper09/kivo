-- AlterTable
ALTER TABLE "Channel" ADD COLUMN     "dmUserAId" TEXT,
ADD COLUMN     "dmUserBId" TEXT,
ALTER COLUMN "serverId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Channel_dmUserAId_dmUserBId_key" ON "Channel"("dmUserAId", "dmUserBId");

-- AddForeignKey
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_dmUserAId_fkey" FOREIGN KEY ("dmUserAId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_dmUserBId_fkey" FOREIGN KEY ("dmUserBId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
