<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\FinanceCashbookController;
use App\Http\Controllers\Api\CartController;
use App\Http\Controllers\Api\CategoryController;
use App\Http\Controllers\Api\FinanceController;
use App\Http\Controllers\Api\FinanceReceiptController;
use App\Http\Controllers\Api\GoogleMerchantController;
use App\Http\Controllers\Api\InventoryController;
use App\Http\Controllers\Api\OrderController;
use App\Http\Controllers\Api\OrderAiController;
use App\Http\Controllers\Api\OrderAiTrainingController;
use App\Http\Controllers\Api\PayrollController;
use App\Http\Controllers\Api\ProductController;
use App\Http\Controllers\Api\ProductCategoryCloneController;
use App\Http\Controllers\Api\ProductGroupController;
use App\Http\Controllers\Api\ProductImageController;
use App\Http\Controllers\Api\ProductReplacementController;
use App\Http\Controllers\Api\SiteAnalyticsController;
use App\Http\Controllers\Api\WarehouseShelfController;
use App\Http\Controllers\Api\AIController;
use App\Http\Controllers\Api\BackupOrderController;
use App\Http\Controllers\Api\MediaController;
use App\Http\Controllers\Api\MediaAssetController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;

/* |-------------------------------------------------------------------------- | API Routes |-------------------------------------------------------------------------- */

// Public routes
Route::post('/register', [AuthController::class , 'register']);
Route::post('/login', [AuthController::class , 'login']);

Route::get('/products', [ProductController::class , 'index']);
Route::get('/products/{id}', [ProductController::class , 'show'])->where('id', '[0-9]+');
Route::get('/products/{productId}/reviews', [\App\Http\Controllers\Api\ReviewController::class , 'index'])->whereNumber('productId');
Route::post('/products/{productId}/reviews', [\App\Http\Controllers\Api\ReviewController::class , 'store'])->whereNumber('productId');
Route::get('/products/{productId}/faqs', [\App\Http\Controllers\Api\ProductFaqController::class , 'index'])->whereNumber('productId');
Route::post('/product-reviews/{id}/like', [\App\Http\Controllers\Api\ReviewController::class , 'like'])->whereNumber('id');

Route::get('/categories', [CategoryController::class , 'index']);
Route::get('/categories/{id}', [CategoryController::class , 'show'])->whereNumber('id');

Route::get('/product-groups', [ProductGroupController::class , 'index']);
Route::get('/product-groups/{id}', [ProductGroupController::class , 'show']);

Route::get('/blog', [\App\Http\Controllers\Api\BlogController::class , 'index']);
Route::get('/blog/categories', [\App\Http\Controllers\Api\BlogController::class , 'categories']);
Route::get('/blog/{id}', [\App\Http\Controllers\Api\BlogController::class , 'show'])
    ->where('id', '^(?!seo-keywords$|ai-bulk$|ai-url$|bulk-seo-keyword$|bulk-category$)[^/]+$');

// Public account resolution by site_code (for frontend)
Route::get('/accounts/resolve/{code}', [\App\Http\Controllers\AccountController::class , 'resolveBySiteCode']);

Route::get('/banners', [\App\Http\Controllers\Api\BannerController::class , 'index']);
Route::get('/site-settings', [\App\Http\Controllers\Api\SiteSettingController::class , 'index']);
Route::get('/menus/code/{code}', [\App\Http\Controllers\Api\MenuController::class , 'getByCode']);
Route::get('/menus/active', [\App\Http\Controllers\Api\MenuController::class , 'getActive']);
Route::get('/thumbnail', [ProductImageController::class , 'thumbnail']);
Route::get('/media/proxy', [MediaController::class, 'proxy']);
Route::get('/media/assets/{publicId}/{variant?}', [MediaAssetController::class, 'show'])
    ->where('publicId', '[0-9a-z]{26}')
    ->where('variant', 'thumbnail|medium|large|original');
Route::post('/analytics/events', [SiteAnalyticsController::class, 'store']);
Route::post('/shipments/carriers/viettel-post/webhook', [\App\Http\Controllers\Api\ShipmentController::class, 'processViettelPostWebhook']);
Route::options('/quick-replies/local-window-bridge/split-zalo', [\App\Http\Controllers\Api\QuickReplyController::class, 'localWindowBridgeOptions']);
Route::post('/quick-replies/local-window-bridge/split-zalo', [\App\Http\Controllers\Api\QuickReplyController::class, 'localWindowBridgeSplitZalo']);
Route::options('/quick-replies/local-window-bridge/paste-zalo', [\App\Http\Controllers\Api\QuickReplyController::class, 'localWindowBridgeOptions']);
Route::post('/quick-replies/local-window-bridge/paste-zalo', [\App\Http\Controllers\Api\QuickReplyController::class, 'localWindowBridgePasteZalo']);


// Protected routes
Route::middleware(['auth:sanctum', 'admin-permission'])->group(function () {
    Route::get('/user', [AuthController::class , 'user']);
    Route::post('/logout', [AuthController::class , 'logout']);
    Route::get('/user-settings', [\App\Http\Controllers\Api\UserSettingController::class, 'show']);
    Route::patch('/user-settings', [\App\Http\Controllers\Api\UserSettingController::class, 'update']);

    // Cart routes
    Route::get('/cart', [CartController::class , 'index']);
    Route::post('/cart/add', [CartController::class , 'add']);
    Route::post('/cart/update', [CartController::class , 'update']);
    Route::post('/cart/remove', [CartController::class , 'remove']);

    // Admin Product routes
    Route::get('/products/export', [ProductController::class , 'exportExcel']);
    Route::get('/products/import/template', [ProductController::class , 'downloadImportTemplate']);
    Route::post('/products/import', [ProductController::class , 'importExcel']);
    Route::post('/products', [ProductController::class , 'store']);
    Route::delete('/products/bulk-delete', [ProductController::class , 'bulkDelete']);
    Route::post('/products/bulk-restore', [ProductController::class , 'bulkRestore']);
    Route::post('/products/bulk-update-attributes', [ProductController::class , 'bulkUpdateAttributes']);
    Route::post('/products/bulk-update-undo', [ProductController::class , 'undoBulkUpdate']);
    Route::delete('/products/bulk-force-delete', [ProductController::class , 'bulkForceDelete']);
    Route::post('/products/refresh-order-items', [ProductController::class , 'refreshOrderItems']);
    Route::get('/products/sort-items', [ProductController::class , 'sortItems']);
    Route::post('/products/category-clone/preview', [ProductCategoryCloneController::class, 'preview']);
    Route::post('/products/category-clone/apply', [ProductCategoryCloneController::class, 'apply']);
    Route::get('/product-replacements/lookup', [ProductReplacementController::class, 'lookup']);
    Route::get('/product-replacements', [ProductReplacementController::class, 'index']);
    Route::post('/product-replacements', [ProductReplacementController::class, 'store']);
    Route::put('/product-replacements/{id}', [ProductReplacementController::class, 'update'])->whereNumber('id');
    Route::delete('/product-replacements/{id}', [ProductReplacementController::class, 'destroy'])->whereNumber('id');
    Route::get('/products/seo-bulk/runs', [\App\Http\Controllers\Api\ProductSeoBulkController::class , 'index']);
    Route::post('/products/seo-bulk/runs', [\App\Http\Controllers\Api\ProductSeoBulkController::class , 'store']);
    Route::get('/products/seo-bulk/runs/{runId}', [\App\Http\Controllers\Api\ProductSeoBulkController::class , 'show'])->whereNumber('runId');
    Route::post('/products/seo-bulk/runs/{runId}/cancel', [\App\Http\Controllers\Api\ProductSeoBulkController::class , 'cancel'])->whereNumber('runId');
    Route::post('/products/reorder', [ProductController::class , 'reorder']);
    Route::post('/products/{id}/duplicate', [ProductController::class , 'duplicate']);
    Route::post('/products/{id}/convert-to-configurable', [ProductController::class , 'convertToConfigurable'])->where('id', '[0-9]+');
    Route::post('/products/{id}/reviews/ai/regenerate', [ProductController::class , 'regenerateAiReviews'])->where('id', '[0-9]+');
    Route::post('/products/{id}', [ProductController::class , 'update']); // Use POST for update to handle file uploads
    Route::delete('/products/{id}', [ProductController::class , 'destroy']);
    Route::post('/products/{id}/restore', [ProductController::class , 'restore']);
    Route::delete('/products/{id}/force', [ProductController::class , 'forceDelete']);

    // Google Merchant Center sync
    Route::get('/google-merchant/settings', [GoogleMerchantController::class, 'settings']);
    Route::match(['put', 'post'], '/google-merchant/settings', [GoogleMerchantController::class, 'updateSettings']);
    Route::post('/google-merchant/test', [GoogleMerchantController::class, 'test']);
    Route::post('/google-merchant/register-gcp', [GoogleMerchantController::class, 'registerGcp']);
    Route::get('/google-merchant/data-sources', [GoogleMerchantController::class, 'dataSources']);
    Route::post('/google-merchant/products/sync', [GoogleMerchantController::class, 'syncProducts']);
    Route::post('/google-merchant/products/{id}/sync', [GoogleMerchantController::class, 'syncProduct'])->whereNumber('id');
    Route::get('/google-merchant/logs', [GoogleMerchantController::class, 'logs']);

    // Meta Catalog sync
    Route::middleware('admin')->prefix('meta-catalog')->group(function () {
        Route::get('/settings', [\App\Http\Controllers\Api\MetaCatalogController::class, 'settings']);
        Route::put('/settings', [\App\Http\Controllers\Api\MetaCatalogController::class, 'updateSettings']);
        Route::post('/dry-run', [\App\Http\Controllers\Api\MetaCatalogController::class, 'dryRun']);
        Route::post('/sync', [\App\Http\Controllers\Api\MetaCatalogController::class, 'syncNow']);
        Route::post('/sync-now', [\App\Http\Controllers\Api\MetaCatalogController::class, 'syncNow']);
        Route::post('/feed-check', [\App\Http\Controllers\Api\MetaCatalogController::class, 'feedCheck']);
        Route::post('/feed/{format}/check', [\App\Http\Controllers\Api\MetaCatalogController::class, 'checkFeed'])->where('format', 'csv|xml');
        Route::get('/logs', [\App\Http\Controllers\Api\MetaCatalogController::class, 'logs']);
    });

    // Admin Product Image routes
    Route::post('/products/{id}/images/sync', [ProductImageController::class , 'syncProductImages'])->whereNumber('id');
    Route::post('/products/{id}/images', [ProductImageController::class , 'store']);
    Route::post('/product-images/bulk-append/preview', [ProductImageController::class , 'bulkAppendPreview']);
    Route::post('/product-images/bulk-append/apply', [ProductImageController::class , 'bulkAppendApply']);
    Route::post('/product-images/bulk-refresh/preview', [ProductImageController::class , 'bulkRefreshPreview']);
    Route::post('/product-images/bulk-refresh/apply', [ProductImageController::class , 'bulkRefreshApply']);
    Route::post('/product-images/reorder', [ProductImageController::class , 'reorder']);
    Route::post('/product-images/{id}/primary', [ProductImageController::class , 'setPrimary']);
    Route::delete('/product-images/{id}', [ProductImageController::class , 'destroy']);

    // Admin Category routes
    Route::post('/categories', [CategoryController::class , 'store']);
    Route::get('/categories/export', [CategoryController::class , 'exportExcel']);
    Route::get('/categories/import/template', [CategoryController::class , 'downloadImportTemplate']);
    Route::post('/categories/import', [CategoryController::class , 'importExcel']);
    Route::post('/categories/reorder', [CategoryController::class , 'reorder']);
    Route::delete('/categories/bulk-delete', [CategoryController::class , 'bulkDestroy']);
    Route::post('/categories/bulk-restore', [CategoryController::class , 'bulkRestore']);
    Route::get('/categories/{id}/products', [CategoryController::class , 'products'])->whereNumber('id');
    Route::post('/categories/{id}/products/reorder', [CategoryController::class , 'reorderProducts'])->whereNumber('id');
    Route::post('/categories/{id}/duplicate', [CategoryController::class , 'duplicate'])->whereNumber('id');
    Route::post('/categories/{id}/restore', [CategoryController::class , 'restore'])->whereNumber('id');
    Route::post('/categories/{id}', [CategoryController::class , 'update'])->whereNumber('id');
    Route::delete('/categories/{id}', [CategoryController::class , 'destroy'])->whereNumber('id');

    // Admin Attribute routes
    Route::get('/attributes', [\App\Http\Controllers\AttributeController::class , 'index']); // Move here or public? Admin is fine
    Route::post('/attributes', [\App\Http\Controllers\AttributeController::class , 'store']);
    Route::post('/attributes/reorder', [\App\Http\Controllers\AttributeController::class , 'reorder']);
    Route::get('/attributes/{id}', [\App\Http\Controllers\AttributeController::class , 'show']);
    Route::put('/attributes/{id}', [\App\Http\Controllers\AttributeController::class , 'update']);
    Route::delete('/attributes/{id}', [\App\Http\Controllers\AttributeController::class , 'destroy']);

    // Admin Account routes
    Route::post('/accounts/with-user', [\App\Http\Controllers\AccountController::class , 'storeWithUser']);
    Route::get('/accounts', [\App\Http\Controllers\AccountController::class , 'index']);
    Route::post('/accounts', [\App\Http\Controllers\AccountController::class , 'store']);
    Route::get('/accounts/{id}', [\App\Http\Controllers\AccountController::class , 'show'])->whereNumber('id');
    Route::put('/accounts/{id}', [\App\Http\Controllers\AccountController::class , 'update'])->whereNumber('id');
    Route::delete('/accounts/{id}', [\App\Http\Controllers\AccountController::class , 'destroy'])->whereNumber('id');

    // Admin User routes
    Route::get('/users', [\App\Http\Controllers\Api\UserController::class , 'index']);
    Route::post('/users', [\App\Http\Controllers\Api\UserController::class , 'store']);
    Route::put('/users/{id}/password', [\App\Http\Controllers\Api\UserController::class , 'changePassword'])->whereNumber('id');
    Route::put('/users/{id}', [\App\Http\Controllers\Api\UserController::class , 'update']);
    Route::delete('/users/{id}', [\App\Http\Controllers\Api\UserController::class , 'destroy']);

    // Payroll and attendance management
    Route::get('/payroll/overview', [PayrollController::class, 'overview']);
    Route::put('/payroll/employees/sheet', [PayrollController::class, 'syncEmployees']);
    Route::put('/payroll/shifts/sheet', [PayrollController::class, 'syncShifts']);
    Route::put('/payroll/schedules/sheet', [PayrollController::class, 'syncSchedules']);
    Route::put('/payroll/attendance/sheet', [PayrollController::class, 'syncAttendance']);
    Route::put('/payroll/adjustments/sheet', [PayrollController::class, 'syncAdjustments']);
    Route::delete('/payroll/adjustments/{id}', [PayrollController::class, 'deleteAdjustment'])->whereNumber('id');
    Route::put('/payroll/user-scopes/sheet', [PayrollController::class, 'syncUserScopes']);

    // Logistics routes
    Route::get('/warehouses', [App\Http\Controllers\Api\WarehouseController::class , 'index']);
    Route::post('/warehouses', [App\Http\Controllers\Api\WarehouseController::class , 'store']);
    Route::get('/warehouses/{id}', [App\Http\Controllers\Api\WarehouseController::class , 'show']);
    Route::put('/warehouses/{id}', [App\Http\Controllers\Api\WarehouseController::class , 'update']);
    Route::delete('/warehouses/{id}', [App\Http\Controllers\Api\WarehouseController::class , 'destroy']);
    Route::get('/warehouses/{id}/inventory', [App\Http\Controllers\Api\WarehouseController::class , 'getInventory']);
    Route::post('/warehouses/{id}/inventory', [App\Http\Controllers\Api\WarehouseController::class , 'updateInventory']);
    Route::get('/warehouse-shelves/search', [WarehouseShelfController::class, 'search']);
    Route::get('/warehouse-shelves', [WarehouseShelfController::class, 'index']);
    Route::post('/warehouse-shelves', [WarehouseShelfController::class, 'store']);
    Route::get('/warehouse-shelves/{id}', [WarehouseShelfController::class, 'show'])->whereNumber('id');
    Route::put('/warehouse-shelves/{id}', [WarehouseShelfController::class, 'update'])->whereNumber('id');
    Route::delete('/warehouse-shelves/{id}', [WarehouseShelfController::class, 'destroy'])->whereNumber('id');
    Route::post('/warehouse-shelves/{id}/assign', [WarehouseShelfController::class, 'assign'])->whereNumber('id');
    Route::delete('/warehouse-shelf-locations/{locationId}', [WarehouseShelfController::class, 'destroyLocation'])->whereNumber('locationId');

    // Order management
    Route::get('/orders/bootstrap', [\App\Http\Controllers\Api\OrderController::class , 'bootstrap']);
    Route::get('/orders/backup', [BackupOrderController::class, 'index']);
    Route::get('/orders', [\App\Http\Controllers\Api\OrderController::class , 'index']);
    Route::post('/orders', [\App\Http\Controllers\Api\OrderController::class , 'store']);
    Route::post('/orders/quick-select', [\App\Http\Controllers\Api\OrderController::class , 'quickSelect']);
    Route::post('/orders/ai/preview', [OrderAiController::class, 'preview']);
    Route::post('/orders/ai/rules/train-preview', [OrderAiController::class, 'trainPreview']);
    Route::get('/orders/ai/rules', [OrderAiController::class, 'rules']);
    Route::put('/orders/ai/rules', [OrderAiController::class, 'updateRules']);
    Route::get('/orders/ai/training', [OrderAiTrainingController::class, 'index']);
    Route::post('/orders/ai/training/preview', [OrderAiTrainingController::class, 'preview']);
    Route::get('/orders/ai/training/definitions', [OrderAiTrainingController::class, 'definitions']);
    Route::put('/orders/ai/training/definitions', [OrderAiTrainingController::class, 'updateDefinitions']);
    Route::get('/orders/ai/training/{datasetId}', [OrderAiTrainingController::class, 'show'])->whereNumber('datasetId');
    Route::post('/orders/ai/training', [OrderAiTrainingController::class, 'store']);
    Route::post('/orders/ai/training/{datasetId}', [OrderAiTrainingController::class, 'update'])->whereNumber('datasetId');
    Route::delete('/orders/ai/training/{datasetId}', [OrderAiTrainingController::class, 'destroy'])->whereNumber('datasetId');
    Route::get('/orders/connected-carriers', [\App\Http\Controllers\Api\OrderController::class , 'connectedCarriers']);
    Route::get('/orders/shipping-alerts', [\App\Http\Controllers\Api\OrderController::class , 'shippingAlerts']);
    Route::get('/orders/return-followups', [\App\Http\Controllers\Api\OrderController::class , 'returnFollowups']);
    Route::post('/orders/dispatch/preview', [\App\Http\Controllers\Api\OrderController::class , 'dispatchPreview']);
    Route::post('/orders/dispatch', [\App\Http\Controllers\Api\OrderController::class , 'dispatch']);
    Route::post('/orders/dispatch/cancel', [\App\Http\Controllers\Api\OrderController::class , 'cancelDispatch']);
    Route::post('/orders/quick-dispatch', [\App\Http\Controllers\Api\OrderController::class , 'quickDispatch']);
    Route::post('/orders/print-data', [\App\Http\Controllers\Api\OrderController::class , 'printData']);
    Route::post('/orders/mark-printed', [\App\Http\Controllers\Api\OrderController::class , 'markPrinted']);
    Route::get('/orders/print-history', [\App\Http\Controllers\Api\OrderController::class , 'printHistory']);
    Route::get('/orders/print-history/{batchId}', [\App\Http\Controllers\Api\OrderController::class , 'printHistoryBatch'])->whereNumber('batchId');
    Route::post('/orders/inventory-returns/batch-preview', [\App\Http\Controllers\Api\OrderController::class , 'previewBatchReturn']);
    Route::post('/orders/inventory-returns/batch', [\App\Http\Controllers\Api\OrderController::class , 'storeBatchReturn']);
    Route::get('/orders/inventory-returns/{documentId}', [\App\Http\Controllers\Api\OrderController::class , 'showBatchReturn'])->whereNumber('documentId');
    Route::put('/orders/inventory-returns/{documentId}', [\App\Http\Controllers\Api\OrderController::class , 'updateBatchReturn'])->whereNumber('documentId');
    Route::get('/orders/{id}/inventory-slips', [\App\Http\Controllers\Api\OrderController::class , 'inventorySlips'])->whereNumber('id');
    Route::post('/orders/{id}/inventory-slips', [\App\Http\Controllers\Api\OrderController::class , 'storeInventorySlip'])->whereNumber('id');
    Route::delete('/orders/{id}/inventory-slips/{documentId}', [\App\Http\Controllers\Api\OrderController::class , 'destroyInventorySlip'])->whereNumber('id')->whereNumber('documentId');
    Route::get('/orders/{id}', [\App\Http\Controllers\Api\OrderController::class , 'show'])->whereNumber('id');
    Route::put('/orders/{id}/status', [\App\Http\Controllers\Api\OrderController::class , 'updateStatus'])->whereNumber('id');
    Route::post('/orders/{id}/convert', [\App\Http\Controllers\Api\OrderController::class , 'convert'])->whereNumber('id');
    Route::put('/orders/{id}', [\App\Http\Controllers\Api\OrderController::class , 'update'])->whereNumber('id');
    Route::delete('/orders/{id}', [\App\Http\Controllers\Api\OrderController::class , 'destroy'])->whereNumber('id');
    Route::delete('/orders/{id}/force', [\App\Http\Controllers\Api\OrderController::class , 'forceDelete'])->whereNumber('id');
    Route::post('/orders/{id}/duplicate', [\App\Http\Controllers\Api\OrderController::class , 'duplicate'])->whereNumber('id');
    Route::post('/orders/{id}/restore', [\App\Http\Controllers\Api\OrderController::class , 'restore'])->whereNumber('id');
    Route::post('/orders/bulk-update', [\App\Http\Controllers\Api\OrderController::class , 'bulkUpdate']);
    Route::post('/orders/refresh-import-costs', [\App\Http\Controllers\Api\OrderController::class , 'refreshImportCosts']);
    Route::post('/orders/bulk-delete', [\App\Http\Controllers\Api\OrderController::class , 'bulkDelete']);
    Route::post('/orders/bulk-restore', [\App\Http\Controllers\Api\OrderController::class , 'bulkRestore']);
    Route::post('/orders/bulk-convert', [\App\Http\Controllers\Api\OrderController::class , 'bulkConvert']);
    Route::post('/orders/bulk-duplicate', [\App\Http\Controllers\Api\OrderController::class , 'bulkDuplicate']);
    Route::post('/orders/export-viettelpost', [\App\Http\Controllers\Api\OrderController::class , 'exportViettelPost']);

    // Order Statuses
    Route::get('/order-statuses', [\App\Http\Controllers\Api\OrderStatusController::class , 'index']);
    Route::post('/order-statuses/reorder', [\App\Http\Controllers\Api\OrderStatusController::class , 'reorder']);
    Route::post('/order-statuses', [\App\Http\Controllers\Api\OrderStatusController::class , 'store']);
    Route::get('/order-statuses/{orderStatus}', [\App\Http\Controllers\Api\OrderStatusController::class , 'show']);
    Route::put('/order-statuses/{orderStatus}', [\App\Http\Controllers\Api\OrderStatusController::class , 'update']);
    Route::delete('/order-statuses/{orderStatus}', [\App\Http\Controllers\Api\OrderStatusController::class , 'destroy']);

    // Carrier Status Mappings
    Route::get('/carrier-mappings', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'index']);
    Route::post('/carrier-mappings', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'store']);
    Route::delete('/carrier-mappings', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'bulkDestroy']);
    Route::put('/carrier-mappings/{id}', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'update']);
    Route::delete('/carrier-mappings/{id}', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'destroy']);
    Route::post('/carrier-mappings/carriers/reorder', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'updateCarriersSort']);
    Route::post('/carrier-mappings/carriers/{code}/toggle-visibility', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'toggleCarrierVisibility']);
    Route::put('/carrier-mappings/carriers/{code}', [\App\Http\Controllers\Api\CarrierStatusMappingController::class , 'updateCarrier']);
    Route::get('/shipping-settings', [\App\Http\Controllers\Api\ShippingSettingsController::class , 'index']);
    Route::put('/shipping-settings/integrations/{carrierCode}', [\App\Http\Controllers\Api\ShippingSettingsController::class , 'updateIntegration']);
    Route::post('/shipping-settings/integrations/{carrierCode}/test', [\App\Http\Controllers\Api\ShippingSettingsController::class , 'testIntegration']);

    // Customer management
    Route::get('/customers', [\App\Http\Controllers\Api\CustomerController::class , 'index']);
    Route::post('/customers', [\App\Http\Controllers\Api\CustomerController::class , 'store']);
    Route::get('/customers/{id}', [\App\Http\Controllers\Api\CustomerController::class , 'show']);
    Route::put('/customers/{id}', [\App\Http\Controllers\Api\CustomerController::class , 'update']);
    Route::delete('/customers/{id}', [\App\Http\Controllers\Api\CustomerController::class , 'destroy']);

    // Leads / KhÃ¡ch liÃªn há»‡ tÆ° váº¥n
    Route::get('/leads', [\App\Http\Controllers\Api\LeadController::class , 'index']);
    Route::get('/leads/realtime', [\App\Http\Controllers\Api\LeadController::class , 'realtime']);
    Route::get('/leads/notifications', [\App\Http\Controllers\Api\LeadController::class , 'notifications']);
    Route::post('/leads/notifications/read', [\App\Http\Controllers\Api\LeadController::class , 'markNotificationsRead']);
    Route::post('/leads/notification-settings', [\App\Http\Controllers\Api\LeadController::class , 'storeNotificationSettings']);
    Route::post('/leads/bulk-delete', [\App\Http\Controllers\Api\LeadController::class , 'bulkDelete']);
    Route::post('/leads/bulk-restore', [\App\Http\Controllers\Api\LeadController::class , 'bulkRestore']);
    Route::get('/telesales/bootstrap', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'bootstrap']);
    Route::get('/telesales/leads', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'index']);
    Route::post('/telesales/leads/import', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'import']);
    Route::post('/telesales/leads/bulk-delete', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'bulkDestroy']);
    Route::get('/telesales/leads/{id}', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'show'])->whereNumber('id');
    Route::put('/telesales/leads/{id}', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'update'])->whereNumber('id');
    Route::delete('/telesales/leads/{id}', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'destroy'])->whereNumber('id');
    Route::post('/telesales/leads/{id}/tasks/{taskId}/complete', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'completeTask'])->whereNumber('id')->whereNumber('taskId');
    Route::delete('/telesales/leads/{id}/latest-note', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'deleteLatestNote'])->whereNumber('id');
    Route::delete('/telesales/leads/{id}/notes/{noteId}', [\App\Http\Controllers\Api\TelesalesLeadController::class, 'deleteNote'])->whereNumber('id')->whereNumber('noteId');
    Route::get('/quick-replies/bootstrap', [\App\Http\Controllers\Api\QuickReplyController::class, 'bootstrap']);
    Route::get('/quick-replies', [\App\Http\Controllers\Api\QuickReplyController::class, 'index']);
    Route::post('/quick-replies', [\App\Http\Controllers\Api\QuickReplyController::class, 'store']);
    Route::post('/quick-replies/import-pancake', [\App\Http\Controllers\Api\QuickReplyController::class, 'importPancakeExcel']);
    Route::post('/quick-replies/bulk-delete', [\App\Http\Controllers\Api\QuickReplyController::class, 'bulkDestroy']);
    Route::post('/quick-replies/bulk-restore', [\App\Http\Controllers\Api\QuickReplyController::class, 'bulkRestore']);
    Route::get('/quick-replies/gallery', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'index']);
    Route::post('/quick-replies/gallery/folders', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'storeFolder']);
    Route::put('/quick-replies/gallery/folders/{id}', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'updateFolder'])->whereNumber('id');
    Route::delete('/quick-replies/gallery/folders/{id}', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'destroyFolder'])->whereNumber('id');
    Route::post('/quick-replies/gallery/images', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'uploadImages']);
    Route::post('/quick-replies/gallery/images/copy', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'copyImages']);
    Route::post('/quick-replies/gallery/images/send-to-zalo', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'sendImagesToZalo']);
    Route::put('/quick-replies/gallery/images/{id}', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'updateImage'])->whereNumber('id');
    Route::delete('/quick-replies/gallery/images/{id}', [\App\Http\Controllers\Api\QuickReplyGalleryController::class, 'destroyImage'])->whereNumber('id');
    Route::post('/quick-replies/split-zalo', [\App\Http\Controllers\Api\QuickReplyController::class, 'splitZaloWindows']);
    Route::get('/quick-replies/zalo-mirror/screenshot', [\App\Http\Controllers\Api\QuickReplyController::class, 'zaloMirrorScreenshot']);
    Route::post('/quick-replies/zalo-mirror/click', [\App\Http\Controllers\Api\QuickReplyController::class, 'zaloMirrorClick']);
    Route::post('/quick-replies/zalo-mirror/type', [\App\Http\Controllers\Api\QuickReplyController::class, 'zaloMirrorType']);
    Route::put('/quick-replies/{id}', [\App\Http\Controllers\Api\QuickReplyController::class, 'update'])->whereNumber('id');
    Route::delete('/quick-replies/{id}', [\App\Http\Controllers\Api\QuickReplyController::class, 'destroy'])->whereNumber('id');
    Route::post('/quick-replies/{id}/restore', [\App\Http\Controllers\Api\QuickReplyController::class, 'restore'])->whereNumber('id');
    Route::post('/quick-replies/{id}/duplicate', [\App\Http\Controllers\Api\QuickReplyController::class, 'duplicate'])->whereNumber('id');
    Route::post('/quick-replies/{id}/use', [\App\Http\Controllers\Api\QuickReplyController::class, 'recordUse'])->whereNumber('id');
    Route::post('/quick-replies/{id}/copy-images', [\App\Http\Controllers\Api\QuickReplyController::class, 'copyImages'])->whereNumber('id');
    Route::post('/quick-replies/{id}/send-to-zalo', [\App\Http\Controllers\Api\QuickReplyController::class, 'sendToZalo'])->whereNumber('id');
    Route::post('/quick-reply-topics', [\App\Http\Controllers\Api\QuickReplyController::class, 'storeTopic']);
    Route::put('/quick-reply-topics/{id}', [\App\Http\Controllers\Api\QuickReplyController::class, 'updateTopic'])->whereNumber('id');
    Route::delete('/quick-reply-topics/{id}', [\App\Http\Controllers\Api\QuickReplyController::class, 'destroyTopic'])->whereNumber('id');
    Route::get('/leads/{id}', [\App\Http\Controllers\Api\LeadController::class , 'show']);
    Route::get('/leads/{id}/notes', [\App\Http\Controllers\Api\LeadController::class , 'notes']);
    Route::post('/leads/{id}/notes', [\App\Http\Controllers\Api\LeadController::class , 'storeNote']);
    Route::get('/leads/{id}/order-draft', [\App\Http\Controllers\Api\LeadController::class , 'orderDraft']);
    Route::put('/leads/{id}', [\App\Http\Controllers\Api\LeadController::class , 'update']);
    Route::delete('/leads/{id}', [\App\Http\Controllers\Api\LeadController::class , 'destroy']);
    Route::post('/leads/{id}/restore', [\App\Http\Controllers\Api\LeadController::class , 'restore']);
    Route::get('/lead-statuses', [\App\Http\Controllers\Api\LeadStatusController::class , 'index']);
    Route::post('/lead-statuses', [\App\Http\Controllers\Api\LeadStatusController::class , 'store']);
    Route::put('/lead-statuses/{id}', [\App\Http\Controllers\Api\LeadStatusController::class , 'update']);
    Route::post('/lead-statuses/reorder', [\App\Http\Controllers\Api\LeadStatusController::class , 'reorder']);
    Route::delete('/lead-statuses/{id}', [\App\Http\Controllers\Api\LeadStatusController::class , 'destroy']);
    Route::get('/lead-potentials', [\App\Http\Controllers\Api\LeadPotentialController::class , 'index']);
    Route::post('/lead-potentials', [\App\Http\Controllers\Api\LeadPotentialController::class , 'store']);
    Route::put('/lead-potentials/{id}', [\App\Http\Controllers\Api\LeadPotentialController::class , 'update']);
    Route::delete('/lead-potentials/{id}', [\App\Http\Controllers\Api\LeadPotentialController::class , 'destroy']);
    Route::get('/lead-staffs', [\App\Http\Controllers\Api\LeadStaffController::class , 'index']);
    Route::post('/lead-staffs', [\App\Http\Controllers\Api\LeadStaffController::class , 'store']);
    Route::put('/lead-staffs/{id}', [\App\Http\Controllers\Api\LeadStaffController::class , 'update']);
    Route::post('/lead-staffs/reorder', [\App\Http\Controllers\Api\LeadStaffController::class , 'reorder']);
    Route::delete('/lead-staffs/{id}', [\App\Http\Controllers\Api\LeadStaffController::class , 'destroy']);
    Route::get('/lead-tag-rules', [\App\Http\Controllers\Api\LeadTagRuleController::class , 'index']);
    Route::post('/lead-tag-rules', [\App\Http\Controllers\Api\LeadTagRuleController::class , 'store']);
    Route::put('/lead-tag-rules/{id}', [\App\Http\Controllers\Api\LeadTagRuleController::class , 'update']);
    Route::delete('/lead-tag-rules/{id}', [\App\Http\Controllers\Api\LeadTagRuleController::class , 'destroy']);


    // Inventory & Logistics expansion
    Route::get('/stock-movements', [\App\Http\Controllers\Api\StockMovementController::class , 'index']);
    Route::post('/stock-movements', [\App\Http\Controllers\Api\StockMovementController::class , 'store']);

    Route::get('/stock-transfers', [\App\Http\Controllers\Api\StockTransferController::class , 'index']);
    Route::post('/stock-transfers', [\App\Http\Controllers\Api\StockTransferController::class , 'store']);
    Route::post('/stock-transfers/{id}/complete', [\App\Http\Controllers\Api\StockTransferController::class , 'complete']);

    // Inventory management
    Route::get('/inventory/dashboard', [InventoryController::class, 'dashboard']);
    Route::get('/inventory/products', [InventoryController::class, 'products']);
    Route::post('/inventory/products', [InventoryController::class, 'storeProduct']);
    Route::put('/inventory/products/{id}', [InventoryController::class, 'updateProduct'])->whereNumber('id');
    Route::put('/inventory/products/{id}/import-star', [InventoryController::class, 'updateInventoryImportStar'])->whereNumber('id');
    Route::post('/inventory/stock-count-adjustments', [InventoryController::class, 'storeStockCountAdjustment']);
    Route::get('/inventory/suppliers', [InventoryController::class, 'suppliers']);
    Route::post('/inventory/suppliers', [InventoryController::class, 'storeSupplier']);
    Route::put('/inventory/suppliers/{id}', [InventoryController::class, 'updateSupplier'])->whereNumber('id');
    Route::delete('/inventory/suppliers/{id}', [InventoryController::class, 'destroySupplier'])->whereNumber('id');
    Route::get('/inventory/suppliers/{id}/prices', [InventoryController::class, 'supplierPrices'])->whereNumber('id');
    Route::post('/inventory/suppliers/{id}/prices', [InventoryController::class, 'storeSupplierPrice'])->whereNumber('id');
    Route::post('/inventory/suppliers/{id}/prices/bulk', [InventoryController::class, 'bulkUpsertSupplierPrices'])->whereNumber('id');
    Route::put('/inventory/suppliers/{id}/prices/{priceId}', [InventoryController::class, 'updateSupplierPrice'])->whereNumber('id')->whereNumber('priceId');
    Route::delete('/inventory/suppliers/{id}/prices/{priceId}', [InventoryController::class, 'destroySupplierPrice'])->whereNumber('id')->whereNumber('priceId');
    Route::get('/inventory/units', [InventoryController::class, 'inventoryUnits']);
    Route::post('/inventory/units', [InventoryController::class, 'storeInventoryUnit']);
    Route::post('/inventory/units/reorder', [InventoryController::class, 'reorderInventoryUnits']);
    Route::get('/inventory/import-statuses', [InventoryController::class, 'importStatuses']);
    Route::post('/inventory/import-statuses', [InventoryController::class, 'storeImportStatus']);
    Route::put('/inventory/import-statuses/{id}', [InventoryController::class, 'updateImportStatus'])->whereNumber('id');
    Route::post('/inventory/import-invoices/analyze', [InventoryController::class, 'analyzeImportInvoice']);
    Route::get('/inventory/import-invoices/{id}', [InventoryController::class, 'showInvoiceAnalysis'])->whereNumber('id');
    Route::get('/inventory/imports', [InventoryController::class, 'imports']);
    Route::post('/inventory/imports', [InventoryController::class, 'storeImport']);
    Route::post('/inventory/imports/bulk-delete', [InventoryController::class, 'bulkDestroyImports']);
    Route::post('/inventory/imports/bulk-restore', [InventoryController::class, 'bulkRestoreImports']);
    Route::post('/inventory/imports/bulk-force-delete', [InventoryController::class, 'bulkForceDeleteImports']);
    Route::get('/inventory/imports/{id}/attachments', [InventoryController::class, 'importAttachments'])->whereNumber('id');
    Route::post('/inventory/imports/{id}/attachments', [InventoryController::class, 'storeImportAttachments'])->whereNumber('id');
    Route::post('/inventory/imports/{id}/attachments/{attachmentId}', [InventoryController::class, 'replaceImportAttachment'])->whereNumber('id')->whereNumber('attachmentId');
    Route::delete('/inventory/imports/{id}/attachments/{attachmentId}', [InventoryController::class, 'destroyImportAttachment'])->whereNumber('id')->whereNumber('attachmentId');
    Route::put('/inventory/imports/{id}', [InventoryController::class, 'updateImport'])->whereNumber('id');
    Route::delete('/inventory/imports/{id}', [InventoryController::class, 'destroyImport'])->whereNumber('id');
    Route::post('/inventory/imports/{id}/restore', [InventoryController::class, 'restoreImport'])->whereNumber('id');
    Route::delete('/inventory/imports/{id}/force', [InventoryController::class, 'forceDeleteImport'])->whereNumber('id');
    Route::get('/inventory/imports/{id}', [InventoryController::class, 'showImport'])->whereNumber('id');
    Route::get('/inventory/documents/{type}', [InventoryController::class, 'documents']);
    Route::post('/inventory/documents/{type}', [InventoryController::class, 'storeDocument']);
    Route::post('/inventory/documents/{type}/bulk-delete', [InventoryController::class, 'bulkDestroyDocuments']);
    Route::post('/inventory/documents/{type}/bulk-restore', [InventoryController::class, 'bulkRestoreDocuments']);
    Route::post('/inventory/documents/{type}/bulk-force-delete', [InventoryController::class, 'bulkForceDeleteDocuments']);
    Route::put('/inventory/documents/{type}/{id}', [InventoryController::class, 'updateDocument'])->whereNumber('id');
    Route::delete('/inventory/documents/{type}/{id}', [InventoryController::class, 'destroyDocument'])->whereNumber('id');
    Route::post('/inventory/documents/{type}/{id}/restore', [InventoryController::class, 'restoreDocument'])->whereNumber('id');
    Route::delete('/inventory/documents/{type}/{id}/force', [InventoryController::class, 'forceDeleteDocument'])->whereNumber('id');
    Route::get('/inventory/documents/{type}/{id}', [InventoryController::class, 'showDocument'])->whereNumber('id');
    Route::get('/inventory/trash/slips', [InventoryController::class, 'trashedSlips']);
    Route::get('/inventory/batches', [InventoryController::class, 'batches']);
    Route::get('/inventory/exports', [InventoryController::class, 'exports']);
    Route::get('/inventory/exports/{id}', [InventoryController::class, 'showExport'])->whereNumber('id');

    // Finance
    Route::get('/finance/dashboard', [FinanceController::class, 'dashboard']);
    Route::get('/finance/options', [FinanceController::class, 'options']);
    Route::get('/finance/cashbook', [FinanceCashbookController::class, 'index']);
    Route::post('/finance/cashbook/entries', [FinanceCashbookController::class, 'storeEntry']);
    Route::put('/finance/cashbook/entries/{kind}/{id}', [FinanceCashbookController::class, 'updateEntry'])
        ->where('kind', 'transaction|transfer')
        ->whereNumber('id');
    Route::delete('/finance/cashbook/entries/{kind}/{id}', [FinanceCashbookController::class, 'destroyEntry'])
        ->where('kind', 'transaction|transfer')
        ->whereNumber('id');
    Route::get('/finance/receipts/bootstrap', [FinanceReceiptController::class, 'bootstrap']);
    Route::get('/finance/receipts/summary', [FinanceReceiptController::class, 'summary']);
    Route::get('/finance/receipts', [FinanceReceiptController::class, 'index']);
    Route::post('/finance/receipts', [FinanceReceiptController::class, 'store']);
    Route::post('/finance/receipts/bulk-delete', [FinanceReceiptController::class, 'bulkDelete']);
    Route::post('/finance/receipts/bulk-restore', [FinanceReceiptController::class, 'bulkRestore']);
    Route::post('/finance/receipts/bulk-force-delete', [FinanceReceiptController::class, 'bulkForceDelete']);
    Route::get('/finance/receipts/{id}', [FinanceReceiptController::class, 'show'])->whereNumber('id');
    Route::put('/finance/receipts/{id}', [FinanceReceiptController::class, 'update'])->whereNumber('id');
    Route::delete('/finance/receipts/{id}', [FinanceReceiptController::class, 'destroy'])->whereNumber('id');
    Route::post('/finance/receipts/{id}/restore', [FinanceReceiptController::class, 'restore'])->whereNumber('id');
    Route::delete('/finance/receipts/{id}/force', [FinanceReceiptController::class, 'forceDelete'])->whereNumber('id');
    Route::get('/finance/transactions', [FinanceController::class, 'transactions']);
    Route::post('/finance/transactions', [FinanceController::class, 'storeTransaction']);
    Route::post('/finance/transactions/{id}/restore', [FinanceController::class, 'restoreTransaction'])->whereNumber('id');
    Route::post('/finance/transactions/{id}', [FinanceController::class, 'updateTransaction'])->whereNumber('id');
    Route::delete('/finance/transactions/{id}', [FinanceController::class, 'destroyTransaction'])->whereNumber('id');
    Route::get('/finance/wallets', [FinanceController::class, 'wallets']);
    Route::post('/finance/wallets', [FinanceController::class, 'storeWallet']);
    Route::put('/finance/wallets/{id}', [FinanceController::class, 'updateWallet'])->whereNumber('id');
    Route::delete('/finance/wallets/{id}', [FinanceController::class, 'destroyWallet'])->whereNumber('id');
    Route::post('/finance/wallets/{id}/adjust', [FinanceController::class, 'adjustWallet'])->whereNumber('id');
    Route::get('/finance/wallets/{id}/ledger', [FinanceController::class, 'walletLedger'])->whereNumber('id');
    Route::get('/finance/transfers', [FinanceController::class, 'transfers']);
    Route::post('/finance/transfers', [FinanceController::class, 'storeTransfer']);
    Route::delete('/finance/transfers/{id}', [FinanceController::class, 'destroyTransfer'])->whereNumber('id');
    Route::get('/finance/loans', [FinanceController::class, 'loans']);
    Route::post('/finance/loans', [FinanceController::class, 'storeLoan']);
    Route::put('/finance/loans/{id}', [FinanceController::class, 'updateLoan'])->whereNumber('id');
    Route::delete('/finance/loans/{id}', [FinanceController::class, 'destroyLoan'])->whereNumber('id');
    Route::post('/finance/loans/{id}/payments', [FinanceController::class, 'storeLoanPayment'])->whereNumber('id');
    Route::delete('/finance/loan-payments/{id}', [FinanceController::class, 'destroyLoanPayment'])->whereNumber('id');
    Route::get('/finance/fixed-expenses', [FinanceController::class, 'fixedExpenses']);
    Route::get('/finance/fixed-expenses/by-date', [FinanceController::class, 'fixedExpenseByDate']);
    Route::post('/finance/fixed-expenses', [FinanceController::class, 'storeFixedExpense']);
    Route::put('/finance/fixed-expenses/sheet', [FinanceController::class, 'syncFixedExpenseSheet']);
    Route::put('/finance/fixed-expenses/{id}', [FinanceController::class, 'updateFixedExpense'])->whereNumber('id');
    Route::delete('/finance/fixed-expenses/{id}', [FinanceController::class, 'destroyFixedExpense'])->whereNumber('id');
    Route::post('/finance/fixed-expenses/{id}/pay', [FinanceController::class, 'payFixedExpense'])->whereNumber('id');

    // New Fixed Cost Tracker with Snapshots (Google Sheets style)
    Route::get('/finance/fixed-costs', [\App\Http\Controllers\FixedCostController::class, 'index']);
    Route::post('/finance/fixed-costs/categories', [\App\Http\Controllers\FixedCostController::class, 'storeCategory']);
    Route::put('/finance/fixed-costs/categories/{id}', [\App\Http\Controllers\FixedCostController::class, 'updateCategory'])->whereNumber('id');
    Route::delete('/finance/fixed-costs/categories/{id}', [\App\Http\Controllers\FixedCostController::class, 'destroyCategory'])->whereNumber('id');
    Route::post('/finance/fixed-costs/apply', [\App\Http\Controllers\FixedCostController::class, 'apply']);
    Route::get('/finance/daily-profit', [FinanceController::class, 'dailyProfitTable']);
    Route::post('/finance/daily-profit/config', [FinanceController::class, 'storeDailyProfitConfig']);
    Route::get('/finance/profit-centers', [\App\Http\Controllers\Api\ProfitCenterController::class, 'index']);
    Route::post('/finance/profit-centers', [\App\Http\Controllers\Api\ProfitCenterController::class, 'store']);
    Route::put('/finance/profit-centers/{id}', [\App\Http\Controllers\Api\ProfitCenterController::class, 'update'])->whereNumber('id');
    Route::delete('/finance/profit-centers/{id}', [\App\Http\Controllers\Api\ProfitCenterController::class, 'destroy'])->whereNumber('id');
    Route::put('/finance/profit-centers/ad-account-mappings', [\App\Http\Controllers\Api\ProfitCenterController::class, 'saveAdMappings']);

    // New Daily Profit/Loss Report (P&L) routes
    Route::prefix('finance/daily-pnl')->group(function () {
        Route::get('report', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getReport']);
        Route::get('monthly-report', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getMonthlyReport']);
        Route::get('monthly-report/drilldown', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getMonthlyReportDrilldown']);
        Route::get('revenue-reconciliation', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getRevenueReconciliation']);
        Route::get('config', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getConfig']);
        Route::post('config', [\App\Http\Controllers\FinDailyProfitReportController::class, 'updateConfig']);
        Route::get('fb-accounts', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getFacebookAdAccounts']);
        Route::post('sync-fb', [\App\Http\Controllers\FinDailyProfitReportController::class, 'syncFacebookAds']);
        Route::get('fb-split', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getFbAdSpendSplit']);
        Route::match(['get', 'post'], 'google-accounts', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getGoogleAdAccounts']);
        Route::post('sync-google', [\App\Http\Controllers\FinDailyProfitReportController::class, 'syncGoogleAds']);
        Route::get('google-split', [\App\Http\Controllers\FinDailyProfitReportController::class, 'getGoogleAdSpendSplit']);
    });
    Route::get('/finance/catalogs', [FinanceController::class, 'catalogs']);
    Route::post('/finance/catalogs', [FinanceController::class, 'storeCatalog']);
    Route::put('/finance/catalogs/{id}', [FinanceController::class, 'updateCatalog'])->whereNumber('id');
    Route::delete('/finance/catalogs/{id}', [FinanceController::class, 'destroyCatalog'])->whereNumber('id');
    Route::get('/finance/reports', [FinanceController::class, 'reports']);

    // Shipment management
    Route::get('/shipments', [\App\Http\Controllers\Api\ShipmentController::class , 'index']);
    Route::get('/shipments/stats', [\App\Http\Controllers\Api\ShipmentController::class , 'stats']);
    Route::get('/shipments/carriers', [\App\Http\Controllers\Api\ShipmentController::class , 'carriers']);
    Route::post('/shipments', [\App\Http\Controllers\Api\ShipmentController::class , 'store']);
    Route::get('/shipments/{id}', [\App\Http\Controllers\Api\ShipmentController::class , 'show']);
    Route::put('/shipments/{id}', [\App\Http\Controllers\Api\ShipmentController::class , 'update']);
    Route::put('/shipments/{id}/status', [\App\Http\Controllers\Api\ShipmentController::class , 'updateStatus']);
    Route::post('/shipments/{id}/notes', [\App\Http\Controllers\Api\ShipmentController::class , 'addNote']);
    Route::post('/shipments/{id}/reconcile', [\App\Http\Controllers\Api\ShipmentController::class , 'markReconciled']);
    Route::post('/shipments/{id}/restore', [\App\Http\Controllers\Api\ShipmentController::class , 'restore']);
    Route::delete('/shipments/{id}', [\App\Http\Controllers\Api\ShipmentController::class , 'destroy']);
    Route::post('/shipments/bulk-status', [\App\Http\Controllers\Api\ShipmentController::class , 'bulkUpdateStatus']);
    Route::post('/shipments/reconcile', [\App\Http\Controllers\Api\ShipmentController::class , 'bulkReconcile']);
    Route::post('/shipments/reconcile/viettel-post', [\App\Http\Controllers\Api\ShipmentController::class, 'reconcileViettelPost']);
    Route::post('/shipments/import-tracking/viettel-post', [\App\Http\Controllers\Api\ShipmentController::class, 'importTrackingViettelPost']);
    Route::post('/shipments/sync', [\App\Http\Controllers\Api\ShipmentController::class , 'syncCarrierShipments']);
    Route::post('/shipments/carrier-callback', [\App\Http\Controllers\Api\ShipmentController::class , 'processCarrierCallback']);

    // Order shipping status check
    Route::get('/orders/{id}/shipping-lock', function ($id) {
            $order = \App\Models\Order::findOrFail($id);
            $syncService = app(\App\Services\Shipping\ShipmentStatusSyncService::class);
            return response()->json($syncService->canManuallyEditOrderShipping($order));
        }
        )->whereNumber('id');

        // Promotions & Marketing
        Route::get('/coupons', [\App\Http\Controllers\Api\CouponController::class , 'index']);
        Route::post('/coupons', [\App\Http\Controllers\Api\CouponController::class , 'store']);
        Route::post('/coupons/validate', [\App\Http\Controllers\Api\CouponController::class , 'validate']);

        // Wishlist
        Route::get('/wishlist', [\App\Http\Controllers\Api\WishlistController::class , 'index']);
        Route::post('/wishlist/toggle/{productId}', [\App\Http\Controllers\Api\WishlistController::class , 'toggle']);

        // Blog Management (Protected)
        Route::get('/blog/seo-keywords', [\App\Http\Controllers\Api\BlogController::class , 'seoKeywords']);
        Route::post('/blog/seo-keywords', [\App\Http\Controllers\Api\BlogController::class , 'storeSeoKeyword']);
        Route::put('/blog/seo-keywords/{id}', [\App\Http\Controllers\Api\BlogController::class , 'updateSeoKeyword']);
        Route::delete('/blog/seo-keywords/{id}', [\App\Http\Controllers\Api\BlogController::class , 'destroySeoKeyword']);
        Route::post('/blog/bulk-seo-keyword', [\App\Http\Controllers\Api\BlogController::class , 'bulkSeoKeyword']);
        Route::post('/blog/bulk-category', [\App\Http\Controllers\Api\BlogController::class , 'bulkCategory']);
        Route::get('/blog/ai-bulk/jobs', [\App\Http\Controllers\Api\BlogAiBulkController::class , 'index']);
        Route::post('/blog/ai-bulk/jobs', [\App\Http\Controllers\Api\BlogAiBulkController::class , 'store']);
        Route::get('/blog/ai-bulk/jobs/{jobId}', [\App\Http\Controllers\Api\BlogAiBulkController::class , 'show'])->whereNumber('jobId');
        Route::post('/blog/ai-bulk/jobs/{jobId}/run', [\App\Http\Controllers\Api\BlogAiBulkController::class , 'run'])->whereNumber('jobId');
        Route::get('/blog/ai-url/jobs', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'index']);
        Route::post('/blog/ai-url/jobs', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'store']);
        Route::get('/blog/ai-url/jobs/{jobId}', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'show'])->whereNumber('jobId');
        Route::post('/blog/ai-url/jobs/{jobId}/run', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'run'])->whereNumber('jobId');
        Route::post('/blog/ai-url/jobs/{jobId}/scan', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'scan'])->whereNumber('jobId');
        Route::post('/blog/ai-url/jobs/{jobId}/process-next', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'processNext'])->whereNumber('jobId');
        Route::post('/blog/ai-url/jobs/{jobId}/pause', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'pause'])->whereNumber('jobId');
        Route::post('/blog/ai-url/jobs/{jobId}/reset-failed', [\App\Http\Controllers\Api\BlogAiUrlImportController::class , 'resetFailed'])->whereNumber('jobId');
        Route::post('/blog/categories', [\App\Http\Controllers\Api\BlogController::class , 'storeCategory']);
        Route::put('/blog/categories/{id}', [\App\Http\Controllers\Api\BlogController::class , 'updateCategory']);
        Route::delete('/blog/categories/{id}', [\App\Http\Controllers\Api\BlogController::class , 'destroyCategory']);
        Route::post('/blog/categories/reorder', [\App\Http\Controllers\Api\BlogController::class , 'reorderCategories']);
    Route::post('/blog', [\App\Http\Controllers\Api\BlogController::class , 'store']);
    Route::post('/blog/reorder', [\App\Http\Controllers\Api\BlogController::class , 'reorder']);
Route::post('/blog/export-excel', [\App\Http\Controllers\Api\BlogController::class , 'exportExcel']);
Route::post('/blog/import-excel', [\App\Http\Controllers\Api\BlogController::class , 'importExcel']);
    Route::post('/blog/bulk-delete', [\App\Http\Controllers\Api\BlogController::class , 'bulkDelete']);
    Route::post('/blog/bulk-restore', [\App\Http\Controllers\Api\BlogController::class , 'bulkRestore']);
    Route::post('/blog/bulk-force-delete', [\App\Http\Controllers\Api\BlogController::class , 'bulkForceDelete']);
    Route::post('/blog/{id}/restore', [\App\Http\Controllers\Api\BlogController::class , 'restore']);
    Route::delete('/blog/{id}/force', [\App\Http\Controllers\Api\BlogController::class , 'forceDelete']);
    Route::put('/blog/{id}', [\App\Http\Controllers\Api\BlogController::class , 'update']);
    Route::delete('/blog/{id}', [\App\Http\Controllers\Api\BlogController::class , 'destroy']);

        // CMS (Banners & Settings)
        Route::post('/banners', [\App\Http\Controllers\Api\BannerController::class , 'store']);
        Route::get('/banners/{id}', [\App\Http\Controllers\Api\BannerController::class , 'show']);
        Route::put('/banners/{id}', [\App\Http\Controllers\Api\BannerController::class , 'update']);
        Route::delete('/banners/{id}', [\App\Http\Controllers\Api\BannerController::class , 'destroy']);
        Route::post('/site-settings', [\App\Http\Controllers\Api\SiteSettingController::class , 'store']);
        Route::get('/quote-templates', [\App\Http\Controllers\Api\QuoteTemplateController::class, 'index']);
        Route::post('/quote-templates', [\App\Http\Controllers\Api\QuoteTemplateController::class, 'store']);
        Route::put('/quote-templates/{id}', [\App\Http\Controllers\Api\QuoteTemplateController::class, 'update']);
        Route::delete('/quote-templates/{id}', [\App\Http\Controllers\Api\QuoteTemplateController::class, 'destroy']);

        // Admin Domain routes
        Route::get('/site-domains', [\App\Http\Controllers\Api\SiteDomainController::class , 'index']);
        Route::post('/site-domains', [\App\Http\Controllers\Api\SiteDomainController::class , 'store']);
        Route::put('/site-domains/{id}', [\App\Http\Controllers\Api\SiteDomainController::class , 'update']);
        Route::delete('/site-domains/{id}', [\App\Http\Controllers\Api\SiteDomainController::class , 'destroy']);
        Route::get('/public-category-trees/{domainId}', [\App\Http\Controllers\Api\PublicCategoryTreeController::class, 'show'])->whereNumber('domainId');
        Route::put('/public-category-trees/{domainId}', [\App\Http\Controllers\Api\PublicCategoryTreeController::class, 'update'])->whereNumber('domainId');

        // Admin Store routes
        Route::get('/stores', [\App\Http\Controllers\Api\StoreController::class, 'index']);
        Route::post('/stores', [\App\Http\Controllers\Api\StoreController::class, 'store']);
        Route::put('/stores/{id}', [\App\Http\Controllers\Api\StoreController::class, 'update'])->whereNumber('id');
        Route::delete('/stores/{id}', [\App\Http\Controllers\Api\StoreController::class, 'destroy'])->whereNumber('id');

        // Admin Storefront Theme routes
        Route::get('/storefront-themes', [\App\Http\Controllers\Api\StorefrontThemeController::class, 'index']);
        Route::post('/storefront-themes', [\App\Http\Controllers\Api\StorefrontThemeController::class, 'store']);
        Route::put('/storefront-themes/{id}', [\App\Http\Controllers\Api\StorefrontThemeController::class, 'update'])->whereNumber('id');
        Route::delete('/storefront-themes/{id}', [\App\Http\Controllers\Api\StorefrontThemeController::class, 'destroy'])->whereNumber('id');

        // Menus
        Route::get('/menus', [\App\Http\Controllers\Api\MenuController::class , 'index']);
        Route::get('/menus/{id}', [\App\Http\Controllers\Api\MenuController::class , 'show']);
        Route::post('/menus', [\App\Http\Controllers\Api\MenuController::class , 'store']);
        Route::put('/menus/{id}', [\App\Http\Controllers\Api\MenuController::class , 'update']);
        Route::delete('/menus/{id}', [\App\Http\Controllers\Api\MenuController::class , 'destroy']);
        Route::post('/menus/{id}/items', [\App\Http\Controllers\Api\MenuController::class , 'saveItems']);

        // Reports
        Route::get('/reports/dashboard', [\App\Http\Controllers\Api\ReportController::class , 'dashboardSummary']);
        Route::get('/reports/inventory', [\App\Http\Controllers\Api\ReportController::class , 'inventoryReport']);
        Route::get('/reports/top-products', [\App\Http\Controllers\Api\ReportController::class , 'topSellingProducts']);
        Route::get('/reports/sales', [\App\Http\Controllers\Api\ReportController::class , 'salesReport']);
        Route::get('/reports/sales-matrix', [\App\Http\Controllers\Api\ReportController::class , 'salesProductMatrix']);
        Route::get('/reports/product-sales-by-day', [\App\Http\Controllers\Api\ReportController::class , 'productSalesByDay']);
        Route::get('/reports/web-analytics', [\App\Http\Controllers\Api\ReportController::class , 'webAnalytics']);

        // Invoices
        Route::get('/invoices', [\App\Http\Controllers\Api\InvoiceController::class , 'index']);
        Route::get('/invoices/{id}', [\App\Http\Controllers\Api\InvoiceController::class , 'show']);
        Route::post('/invoices/{id}/paid', [\App\Http\Controllers\Api\InvoiceController::class , 'markAsPaid']);

        // Admin Review Management
        Route::get('/admin/reviews', [\App\Http\Controllers\Api\ReviewController::class , 'adminIndex']);
        Route::post('/admin/reviews', [\App\Http\Controllers\Api\ReviewController::class , 'adminStore']);
        Route::post('/admin/reviews/bulk-import', [\App\Http\Controllers\Api\ReviewController::class , 'adminBulkImport']);
        Route::get('/admin/reviews/export', [\App\Http\Controllers\Api\ReviewController::class , 'adminExport']);
        Route::get('/admin/reviews/unread-summary', [\App\Http\Controllers\Api\ReviewController::class , 'adminUnreadSummary']);
        Route::post('/admin/reviews/mark-seen', [\App\Http\Controllers\Api\ReviewController::class , 'adminMarkSeen']);
        Route::get('/admin/reviews/{id}', [\App\Http\Controllers\Api\ReviewController::class , 'adminShow'])->whereNumber('id');
        Route::put('/admin/reviews/{id}', [\App\Http\Controllers\Api\ReviewController::class , 'adminUpdate'])->whereNumber('id');
        Route::delete('/admin/reviews/{id}', [\App\Http\Controllers\Api\ReviewController::class , 'adminDestroy'])->whereNumber('id');
        Route::post('/admin/reviews/{id}/approve', [\App\Http\Controllers\Api\ReviewController::class , 'approve'])->whereNumber('id');
        Route::post('/admin/reviews/{id}/hide', [\App\Http\Controllers\Api\ReviewController::class , 'hide'])->whereNumber('id');

        // Admin Product FAQ Management
        Route::get('/admin/product-faqs', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminIndex']);
        Route::get('/admin/product-faqs/products', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminProducts']);
        Route::post('/admin/product-faqs/resolve-targets', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminResolveTargets']);
        Route::post('/admin/product-faqs/preview-article-link', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminPreviewArticleLink']);
        Route::post('/admin/product-faqs', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminStore']);
        Route::post('/admin/product-faqs/reorder', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminReorder']);
        Route::post('/admin/product-faqs/{id}', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminUpdate'])->whereNumber('id');
        Route::delete('/admin/product-faqs/{id}', [\App\Http\Controllers\Api\ProductFaqController::class , 'adminDestroy'])->whereNumber('id');

        // Admin AI Tools
        Route::post('/ai/generate-content', [AIController::class , 'generateContent']);
        Route::post('/ai/read-invoice', [AIController::class , 'readInvoice']);
        Route::post('/ai/generate-product-description', [AIController::class , 'generateProductDescription']);
        Route::post('/ai/generate-product-seo', [AIController::class , 'generateProductSeo']);
        Route::post('/ai/rewrite-product-description', [AIController::class , 'rewriteProductDescription']);

        // Media Upload for Editor
        Route::post('/media/upload', [MediaController::class, 'upload']);

        // --- Finance & Funds (Sổ Cái Dòng Tiền) ---
        Route::prefix('finance/funds')->group(function () {
            Route::get('summary', [\App\Http\Controllers\FundController::class, 'summary']);
            Route::get('asset-summary', [\App\Http\Controllers\FundController::class, 'assetSummary']);
            Route::put('asset-summary/settings', [\App\Http\Controllers\FundController::class, 'saveAssetSummarySettings']);
            Route::get('accounts', [\App\Http\Controllers\FundController::class, 'accounts']);
            Route::post('accounts', [\App\Http\Controllers\FundController::class, 'saveAccount']);
            Route::delete('accounts/{id}', [\App\Http\Controllers\FundController::class, 'deleteAccount']);
            Route::put('accounts/{id}/initial-balance', [\App\Http\Controllers\FundController::class, 'updateAccountInitialBalance']);
            Route::get('categories', [\App\Http\Controllers\FundController::class, 'categories']);
            Route::post('categories', [\App\Http\Controllers\FundController::class, 'saveCategory']);
            Route::post('categories/reorder', [\App\Http\Controllers\FundController::class, 'reorderCategories']);
            Route::delete('categories/{id}', [\App\Http\Controllers\FundController::class, 'deleteCategory']);
            Route::get('transactions', [\App\Http\Controllers\FundController::class, 'transactions']);
            Route::post('transactions', [\App\Http\Controllers\FundController::class, 'saveTransaction']);
            Route::delete('transactions/{id}', [\App\Http\Controllers\FundController::class, 'deleteTransaction']);
            Route::post('transfer', [\App\Http\Controllers\FundController::class, 'transfer']);
            Route::get('report', [\App\Http\Controllers\FundController::class, 'report']);
        });

        // Debt Management Routes
        Route::prefix('finance/debts')->group(function () {
            Route::get('subjects', [\App\Http\Controllers\DebtController::class, 'getSubjects']);
            Route::post('subjects', [\App\Http\Controllers\DebtController::class, 'saveSubject']);
            Route::delete('subjects/{id}', [\App\Http\Controllers\DebtController::class, 'deleteSubject']);
            Route::get('transactions/{subjectId}', [\App\Http\Controllers\DebtController::class, 'getTransactions']);
            Route::post('transactions', [\App\Http\Controllers\DebtController::class, 'saveTransaction']);
            Route::delete('transactions/{id}', [\App\Http\Controllers\DebtController::class, 'deleteTransaction']);
        });
    });

// Public AI Chat Routes
Route::get('/ai/status', [AIController::class , 'status']);
Route::post('/ai/chat', [AIController::class , 'chat']);
Route::get('/ai/history/{chat_id}', [AIController::class , 'getHistory']);

// â”€â”€â”€ Storefront Public API (Website bÃ¡n hÃ ng) â”€â”€â”€
Route::group(['prefix' => 'storefront'], function () {
    Route::get('/homepage', [\App\Http\Controllers\Api\StorefrontController::class , 'homepage']);
    Route::get('/categories', [\App\Http\Controllers\Api\StorefrontController::class , 'categories']);
    Route::get('/products', [\App\Http\Controllers\Api\StorefrontController::class , 'products']);
    Route::get('/products/{slugOrId}', [\App\Http\Controllers\Api\StorefrontController::class , 'productDetail']);
    Route::get('/products/{id}/related', [\App\Http\Controllers\Api\StorefrontController::class , 'relatedProducts']);
    Route::post('/order-draft', [\App\Http\Controllers\Api\StorefrontController::class , 'saveOrderDraft']);
    Route::post('/order', [\App\Http\Controllers\Api\StorefrontController::class , 'placeOrder']);
    Route::post('/lead', [\App\Http\Controllers\Api\StorefrontController::class , 'submitLead']);
});

// â”€â”€â”€ Separate Storefront API (Web API) â”€â”€â”€
Route::group(['prefix' => 'web-api'], function () {
    Route::get('/products', [\App\Http\Controllers\StorefrontApi\ProductController::class, 'index']);
    Route::get('/products/{slug}/bundle-option-detail', [\App\Http\Controllers\StorefrontApi\ProductController::class, 'bundleOptionDetail']);
    Route::get('/products/{slug}/bundle-items-summary', [\App\Http\Controllers\StorefrontApi\ProductController::class, 'bundleItemsSummary']);
    Route::get('/products/{slug}', [\App\Http\Controllers\StorefrontApi\ProductController::class, 'show']);
    Route::get('/products/{slug}/related', [\App\Http\Controllers\StorefrontApi\ProductController::class, 'related']);
    Route::get('/categories', [\App\Http\Controllers\StorefrontApi\CategoryController::class, 'index']);
    Route::get('/categories/{slug}', [\App\Http\Controllers\StorefrontApi\CategoryController::class, 'show']);
});
