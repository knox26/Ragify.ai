-- AlterTable
-- H1: record the init-time part count so complete-upload can verify the
-- actual R2-side part count and byte total before assembling the object.
ALTER TABLE "Document" ADD COLUMN "totalChunks" INTEGER;
