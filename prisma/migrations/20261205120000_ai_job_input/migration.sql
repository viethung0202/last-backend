-- assistant jobs (product description, chat page edits) carry structured input
ALTER TABLE "AiJob" ADD COLUMN "input" JSONB;
