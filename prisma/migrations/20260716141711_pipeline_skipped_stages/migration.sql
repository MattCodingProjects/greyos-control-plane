-- AlterTable
ALTER TABLE "PipelineTask" ADD COLUMN     "skippedStages" TEXT[] DEFAULT ARRAY[]::TEXT[];
