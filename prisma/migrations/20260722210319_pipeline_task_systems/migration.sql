-- CreateTable
CREATE TABLE "PipelineTaskSystem" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "systemTargetId" TEXT NOT NULL,

    CONSTRAINT "PipelineTaskSystem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PipelineTaskSystem_taskId_systemTargetId_key" ON "PipelineTaskSystem"("taskId", "systemTargetId");

-- AddForeignKey
ALTER TABLE "PipelineTaskSystem" ADD CONSTRAINT "PipelineTaskSystem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "PipelineTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineTaskSystem" ADD CONSTRAINT "PipelineTaskSystem_systemTargetId_fkey" FOREIGN KEY ("systemTargetId") REFERENCES "SystemTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
