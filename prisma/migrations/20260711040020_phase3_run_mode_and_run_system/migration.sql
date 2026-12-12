-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'code';

-- CreateTable
CREATE TABLE "RunSystem" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "systemTargetId" TEXT NOT NULL,

    CONSTRAINT "RunSystem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RunSystem_runId_systemTargetId_key" ON "RunSystem"("runId", "systemTargetId");

-- AddForeignKey
ALTER TABLE "RunSystem" ADD CONSTRAINT "RunSystem_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunSystem" ADD CONSTRAINT "RunSystem_systemTargetId_fkey" FOREIGN KEY ("systemTargetId") REFERENCES "SystemTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
