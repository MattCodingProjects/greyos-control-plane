-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "claudeSessionId" TEXT,
ADD COLUMN     "systemTargetId" TEXT,
ADD COLUMN     "workerHeartbeatAt" TIMESTAMP(3),
ADD COLUMN     "workerId" TEXT;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_systemTargetId_fkey" FOREIGN KEY ("systemTargetId") REFERENCES "SystemTarget"("id") ON DELETE SET NULL ON UPDATE CASCADE;
