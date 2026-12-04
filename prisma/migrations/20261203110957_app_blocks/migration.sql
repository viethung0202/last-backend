-- CreateTable
CREATE TABLE "App" (
    "id" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "developer" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "blocks" JSONB NOT NULL DEFAULT '[]',
    "published" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "App_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreApp" (
    "storeId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreApp_pkey" PRIMARY KEY ("storeId","appId")
);

-- CreateIndex
CREATE UNIQUE INDEX "App_handle_key" ON "App"("handle");

-- AddForeignKey
ALTER TABLE "StoreApp" ADD CONSTRAINT "StoreApp_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreApp" ADD CONSTRAINT "StoreApp_appId_fkey" FOREIGN KEY ("appId") REFERENCES "App"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Demo third-party app (served by this API at /demo-apps/countdown.html, see public/demo-apps).
-- ponytail: localhost URL is fine for the thesis demo; a real deployment edits it in Platform -> Apps.
INSERT INTO "App" ("id", "handle", "name", "developer", "description", "blocks")
VALUES (
  'app_demo_countdown',
  'countdown',
  'Countdown Timer',
  'Demo Apps Co.',
  'A countdown to the end of your sale, to add urgency on the home page.',
  '[{"handle":"countdown","name":"Countdown timer","url":"http://localhost:3999/demo-apps/countdown.html","height":170,"fields":[{"key":"heading","label":"Heading","type":"text","default":"Sale ends in"},{"key":"endsAt","label":"Ends on (YYYY-MM-DD)","type":"text","default":"2026-12-31"},{"key":"theme","label":"Style","type":"select","options":["dark","light"],"default":"dark"}]}]'
)
ON CONFLICT DO NOTHING;
