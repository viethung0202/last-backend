-- CreateTable
CREATE TABLE "AppReview" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppReview_storeId_productId_idx" ON "AppReview"("storeId", "productId");

-- AddForeignKey
ALTER TABLE "AppReview" ADD CONSTRAINT "AppReview_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppReview" ADD CONSTRAINT "AppReview_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- More demo third-party apps (public/demo-apps); like Countdown Timer, edit URLs in Platform -> Apps when deployed.
INSERT INTO "App" ("id", "handle", "name", "developer", "description", "blocks")
VALUES ('app_demo_reviews', 'product-reviews', 'Product Reviews', 'Demo Apps Co.', 'Star ratings and reviews from your customers, on every product page (add the block to the product page template).', '[{"handle": "reviews", "name": "Product reviews", "url": "http://localhost:3999/demo-apps/reviews.html", "height": 420, "fields": [{"key": "heading", "label": "Heading", "type": "text", "default": "Customer reviews"}, {"key": "perPage", "label": "Reviews to show", "type": "number", "default": 5}, {"key": "theme", "label": "Style", "type": "select", "options": ["light", "dark"], "default": "light"}]}]')
ON CONFLICT DO NOTHING;

INSERT INTO "App" ("id", "handle", "name", "developer", "description", "blocks")
VALUES ('app_demo_spotlight', 'spotlight', 'Product Spotlight', 'Demo Apps Co.', 'Feature one product with its photo, price and a buy button. Reads your catalog through the public API.', '[{"handle": "spotlight", "name": "Product spotlight", "url": "http://localhost:3999/demo-apps/spotlight.html", "height": 360, "fields": [{"key": "heading", "label": "Heading", "type": "text", "default": "Featured product"}, {"key": "product", "label": "Product name (blank = newest)", "type": "text", "default": ""}, {"key": "buttonLabel", "label": "Button label", "type": "text", "default": "Shop now"}, {"key": "layout", "label": "Image position", "type": "select", "options": ["left", "right"], "default": "left"}]}]')
ON CONFLICT DO NOTHING;

INSERT INTO "App" ("id", "handle", "name", "developer", "description", "blocks")
VALUES ('app_demo_locator', 'store-locator', 'Store Locator', 'Demo Apps Co.', 'Show your shop address on a map with opening hours and phone number.', '[{"handle": "map", "name": "Store location", "url": "http://localhost:3999/demo-apps/locator.html", "height": 420, "fields": [{"key": "heading", "label": "Heading", "type": "text", "default": "Visit our store"}, {"key": "address", "label": "Address", "type": "text", "default": "1 Le Loi, Ben Nghe, Quan 1, Ho Chi Minh"}, {"key": "hours", "label": "Opening hours", "type": "text", "default": "8:00 - 21:00 daily"}, {"key": "phone", "label": "Phone", "type": "text", "default": ""}, {"key": "zoom", "label": "Map zoom", "type": "select", "options": ["13", "15", "17"], "default": "15"}]}]')
ON CONFLICT DO NOTHING;

INSERT INTO "App" ("id", "handle", "name", "developer", "description", "blocks")
VALUES ('app_demo_badges', 'trust-badges', 'Trust Badges & Social', 'Demo Apps Co.', 'Badges for shipping, returns and payment, plus links to your Facebook, Zalo and TikTok.', '[{"handle": "badges", "name": "Trust badges", "url": "http://localhost:3999/demo-apps/badges.html", "height": 170, "fields": [{"key": "heading", "label": "Heading", "type": "text", "default": "Shop with confidence"}, {"key": "badges", "label": "Badges (comma separated)", "type": "text", "default": "Free shipping over 500k, 7-day returns, Secure payment, Cash on delivery"}, {"key": "facebook", "label": "Facebook URL", "type": "text", "default": ""}, {"key": "zalo", "label": "Zalo URL", "type": "text", "default": ""}, {"key": "tiktok", "label": "TikTok URL", "type": "text", "default": ""}, {"key": "theme", "label": "Style", "type": "select", "options": ["light", "dark"], "default": "light"}]}]')
ON CONFLICT DO NOTHING;

