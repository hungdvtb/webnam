<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\InventoryBatch;
use App\Models\InventoryDocument;
use App\Models\InventoryImport;
use App\Models\InventoryImportAttachment;
use App\Models\InventoryImportStatus;
use App\Models\InventoryInvoiceAnalysisLog;
use App\Models\InventoryUnit;
use App\Models\Order;
use App\Models\OrderItem;
use App\Models\Product;
use App\Models\ProductStorageLocation;
use App\Models\Supplier;
use App\Models\SupplierProductPrice;
use App\Services\Inventory\InvoiceAnalysisService;
use App\Services\Inventory\InventoryService;
use App\Services\Inventory\ProductPricingService;
use App\Services\AccountDataScopeService;
use App\Services\OrderInventorySlipService;
use App\Services\ProductSkuService;
use App\Support\InventoryQuantity;
use App\Support\OrderStatusCatalog;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class InventoryController extends Controller
{
    private const INVENTORY_TRACKING_WINDOW_DAYS = 15;

    public function __construct(
        private readonly InventoryService $inventoryService,
        private readonly InvoiceAnalysisService $invoiceAnalysisService,
        private readonly ProductPricingService $productPricingService,
        private readonly OrderInventorySlipService $orderInventorySlipService,
        private readonly ProductSkuService $productSkuService,
        private readonly AccountDataScopeService $accountDataScopeService,
    )
    {
    }

    private function catalogAccountId(Request $request): ?int
    {
        return $this->accountDataScopeService->catalogAccountIdForRequest($request);
    }

    private function inventoryAccountId(Request $request): ?int
    {
        return $this->accountDataScopeService->inventoryAccountIdForRequest($request);
    }

    private function inventoryOrderAccountIds(Request $request): array
    {
        return $this->accountDataScopeService->accountIdsSharingInventoryScopeForRequest($request);
    }

    protected function throwProductSkuValidation(QueryException $exception, ?string $message = null): never
    {
        $sqlState = (string) ($exception->errorInfo[0] ?? $exception->getCode());
        $normalizedMessage = Str::lower($exception->getMessage());

        if (in_array($sqlState, ['23000', '23505'], true) && Str::contains($normalizedMessage, [
            'products_sku_unique',
            'products_sku_key',
            'products.sku',
            ' sku ',
        ])) {
            throw ValidationException::withMessages([
                'sku' => [$message ?? 'Mã SKU này đã được sử dụng bởi một sản phẩm khác.'],
            ]);
        }

        throw $exception;
    }

    public function dashboard(Request $request)
    {
        $fromDate = now()->subDays((int) $request->input('days', 30))->startOfDay();

        $activeProducts = Product::query()->count();
        $trashedProducts = Product::onlyTrashed()->count();
        $totalUnits = InventoryQuantity::normalize(Product::query()->sum('stock_quantity'));
        $damagedUnits = InventoryQuantity::normalize(Product::query()->sum('damaged_quantity'));
        $supplierCount = Supplier::query()->count();
        $stockValue = (float) Product::query()
            ->selectRaw('COALESCE(SUM(stock_quantity * COALESCE(cost_price, expected_cost, 0)), 0) AS total_value')
            ->value('total_value');
        $importsTotal = (float) InventoryImport::query()
            ->whereDate('import_date', '>=', $fromDate->toDateString())
            ->sum('total_amount');
        $returnsTotal = (float) InventoryDocument::query()
            ->where('type', 'return')
            ->whereDate('document_date', '>=', $fromDate->toDateString())
            ->sum('total_amount');
        $damagedTotal = (float) InventoryDocument::query()
            ->where('type', 'damaged')
            ->whereDate('document_date', '>=', $fromDate->toDateString())
            ->sum('total_amount');
        $exportsRevenue = (float) Order::query()
            ->whereDate('created_at', '>=', $fromDate)
            ->sum('total_price');
        $exportsCost = (float) Order::query()
            ->whereDate('created_at', '>=', $fromDate)
            ->sum('cost_total');

        $lowStockItems = Product::query()
            ->select([
                'id',
                'sku',
                'name',
                'stock_quantity',
                'damaged_quantity',
                'cost_price',
                'expected_cost',
                'status',
                'price',
                'created_at',
                'deleted_at',
            ])
            ->where('stock_quantity', '<=', 5)
            ->orderBy('stock_quantity')
            ->limit(8)
            ->get()
            ->map(fn (Product $product) => $this->productPayload($product));

        return response()->json([
            'summary' => [
                'active_products' => $activeProducts,
                'trashed_products' => $trashedProducts,
                'total_units' => $totalUnits,
                'damaged_units' => $damagedUnits,
                'supplier_count' => $supplierCount,
                'stock_value' => round($stockValue, 2),
                'imports_total' => round($importsTotal, 2),
                'returns_total' => round($returnsTotal, 2),
                'damaged_total' => round($damagedTotal, 2),
                'exports_revenue' => round($exportsRevenue, 2),
                'exports_cost' => round($exportsCost, 2),
                'exports_profit' => round($exportsRevenue - $exportsCost, 2),
            ],
            'low_stock' => $lowStockItems,
        ]);
    }

    public function products(Request $request)
    {
        $isPickerMode = $request->boolean('picker') || $request->boolean('quick_lookup');
        $withoutSummary = $request->boolean('without_summary');
        $withVariants = $request->boolean('with_variants');
        $includeAttributeValues = $isPickerMode || $request->has('attributes');
        $searchTerm = trim((string) ($request->input('quick_search') ?? $request->input('search') ?? ''));
        $trackingMode = $request->boolean('tracking_mode');
        $requestedSortBy = $request->input('sort_by');
        $sortBy = $requestedSortBy ?: 'created_at';
        $sortOrder = strtolower((string) $request->input('sort_order', 'desc')) === 'asc' ? 'asc' : 'desc';
        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);

        if ($this->shouldUseFastInventoryProductPage($request, $isPickerMode, $withoutSummary, $requestedSortBy, $searchTerm)) {
            $fastResponse = $this->fastInventoryProductPage(
                $request,
                $perPage,
                $withVariants,
                $isPickerMode,
                $includeAttributeValues,
                $trackingMode,
                $requestedSortBy,
                $sortBy,
                $sortOrder,
                $searchTerm
            );

            if ($fastResponse !== null) {
                return response()->json($fastResponse);
            }
        }

        $query = $this->buildInventoryProductsQuery($request, $isPickerMode);
        $summary = ($isPickerMode || $withoutSummary) ? null : $this->inventoryProductSummary(clone $query);
        $this->withInventoryProductRelations($query, $isPickerMode, $includeAttributeValues, $withVariants);
        $this->applyInventoryProductOrdering($query, $trackingMode, $requestedSortBy, $sortBy, $sortOrder, $searchTerm);
        $paginated = $query->paginate($perPage);

        $pageProductIds = collect($paginated->items())
            ->flatMap(function (Product $product) use ($withVariants) {
                $ids = [$product->id];
                if ($withVariants && $product->relationLoaded('variations')) {
                    $ids = array_merge($ids, $product->variations->pluck('id')->all());
                }

                return $ids;
            });
        $exportSlipProductTotals = $isPickerMode ? [] : $this->exportSlipProductTotalsForRequest($request, $pageProductIds);
        $supplierPriceMap = $this->supplierPriceMap($request, $pageProductIds);

        $paginated->getCollection()->transform(function (Product $product) use ($supplierPriceMap, $withVariants, $isPickerMode, $exportSlipProductTotals) {
            if (!$isPickerMode) {
                $this->applyExportSlipTotalsToInventoryProduct($product, $exportSlipProductTotals);
            }

            return $this->inventoryProductPayload(
                $product,
                $supplierPriceMap->get($product->id),
                $withVariants ? $supplierPriceMap : null,
                $isPickerMode
            );
        });

        $response = $paginated->toArray();
        if (!$isPickerMode) {
            $response['summary'] = $summary;
        }

        return response()->json($response);
    }

    public function productSummaryForRequest(Request $request): array
    {
        $query = $this->buildInventoryProductsQuery($request, false);

        return $this->inventoryProductSummary($query);
    }

    private function fastInventoryProductPage(
        Request $request,
        int $perPage,
        bool $withVariants,
        bool $isPickerMode,
        bool $includeAttributeValues,
        bool $trackingMode,
        ?string $requestedSortBy,
        string $sortBy,
        string $sortOrder,
        string $searchTerm
    ): ?array {
        $idQuery = Product::query()->select(['products.id']);

        $this->applyInventoryProductFilters($idQuery, $request);
        $this->applyInventoryProductOrdering(
            $idQuery,
            $trackingMode,
            $requestedSortBy,
            $sortBy,
            $sortOrder,
            $searchTerm,
            true
        );

        $paginatedIds = $idQuery->paginate($perPage);
        $pageIds = collect($paginatedIds->items())
            ->map(fn (Product $product) => (int) $product->id)
            ->filter()
            ->values()
            ->all();

        $response = $paginatedIds->toArray();

        if (empty($pageIds)) {
            $response['data'] = [];
            if (!$isPickerMode) {
                $response['summary'] = null;
            }

            return $response;
        }

        $pageRequest = $this->requestWithInventoryProductIds($request, $pageIds);
        $detailQuery = $this->buildInventoryProductsQuery($pageRequest, $isPickerMode);
        $this->withInventoryProductRelations($detailQuery, $isPickerMode, $includeAttributeValues, $withVariants);

        $positionById = array_flip($pageIds);
        $products = $detailQuery
            ->get()
            ->sortBy(fn (Product $product) => $positionById[(int) $product->id] ?? PHP_INT_MAX)
            ->values();

        $pageProductIds = $products->flatMap(function (Product $product) use ($withVariants) {
            $ids = [$product->id];
            if ($withVariants && $product->relationLoaded('variations')) {
                $ids = array_merge($ids, $product->variations->pluck('id')->all());
            }

            return $ids;
        });
        $exportSlipProductTotals = $isPickerMode ? [] : $this->exportSlipProductTotalsForRequest($pageRequest, $pageProductIds);
        $supplierPriceMap = $this->supplierPriceMap($request, $pageProductIds);

        $response['data'] = $products
            ->map(function (Product $product) use ($supplierPriceMap, $withVariants, $isPickerMode, $exportSlipProductTotals) {
                if (!$isPickerMode) {
                    $this->applyExportSlipTotalsToInventoryProduct($product, $exportSlipProductTotals);
                }

                return $this->inventoryProductPayload(
                    $product,
                    $supplierPriceMap->get($product->id),
                    $withVariants ? $supplierPriceMap : null,
                    $isPickerMode
                );
            })
            ->values()
            ->all();

        if (!$isPickerMode) {
            $response['summary'] = null;
        }

        return $response;
    }

    private function shouldUseFastInventoryProductPage(
        Request $request,
        bool $isPickerMode,
        bool $withoutSummary,
        ?string $requestedSortBy,
        string $searchTerm
    ): bool {
        if (!$isPickerMode && !$withoutSummary) {
            return false;
        }

        if (!empty(array_intersect($this->requestStringList($request, 'stock_alert'), ['low', 'out', 'available']))) {
            return false;
        }

        $trackingModes = $this->requestStringList($request, 'tracking_mode');
        if ($request->boolean('tracking_mode') || in_array('1', $trackingModes, true)) {
            return false;
        }

        if (trim($searchTerm) !== '') {
            return true;
        }

        return in_array($requestedSortBy ?: 'created_at', $this->fastInventoryProductSorts(), true);
    }

    private function fastInventoryProductSorts(): array
    {
        return [
            'created_at',
            'deleted_at',
            'sku',
            'name',
            'stock_quantity',
            'damaged_quantity',
            'price',
            'expected_cost',
            'cost_price',
            'display_cost',
        ];
    }

    private function inventoryProductAllowedSorts(): array
    {
        return [
            ...$this->fastInventoryProductSorts(),
            'computed_stock',
            'pending_export_quantity',
            'pending_return_quantity',
            'actual_stock',
            'inventory_value',
            'recent_outbound_quantity',
            'tracking_demand_quantity',
            'tracking_daily_average',
            'tracking_stock_coverage_days',
            'tracking_priority_score',
            'total_imported',
            'total_exported',
            'total_returned',
            'total_damaged',
            'total_adjusted',
        ];
    }

    private function applyInventoryProductOrdering(
        Builder $query,
        bool $trackingMode,
        ?string $requestedSortBy,
        string $sortBy,
        string $sortOrder,
        string $searchTerm,
        bool $baseList = false
    ): void {
        if ($searchTerm !== '') {
            // Keep alias sorting raw so PostgreSQL does not wrap it into an expression and lose alias resolution.
            $query
                ->orderByRaw('search_score DESC')
                ->orderBy('products.name', 'asc')
                ->orderBy('products.created_at', 'desc');

            return;
        }

        $resolvedSortBy = in_array($sortBy, $this->inventoryProductAllowedSorts(), true) ? $sortBy : 'created_at';
        $resolvedSortOrder = $sortOrder;

        if ($trackingMode && !$requestedSortBy) {
            $resolvedSortBy = 'tracking_priority_score';
            $resolvedSortOrder = 'desc';
        }

        if ($baseList && !in_array($resolvedSortBy, $this->fastInventoryProductSorts(), true)) {
            $resolvedSortBy = 'created_at';
            $resolvedSortOrder = 'desc';
        }

        if ($baseList && $resolvedSortBy === 'display_cost') {
            $query->orderByRaw('COALESCE(products.cost_price, products.expected_cost, 0) ' . strtoupper($resolvedSortOrder));
        } else {
            $query->orderBy($resolvedSortBy, $resolvedSortOrder);
        }

        if ($trackingMode && $resolvedSortBy !== 'name') {
            $query->orderBy('products.name', 'asc');
        }
    }

    private function withInventoryProductRelations(
        Builder $query,
        bool $isPickerMode,
        bool $includeAttributeValues,
        bool $withVariants
    ): void {
        $query->with($this->inventoryProductBaseRelations($isPickerMode, $includeAttributeValues));

        if (!$withVariants) {
            return;
        }

        $query->with([
            'variations' => function ($builder) use ($isPickerMode, $includeAttributeValues) {
                $builder
                    ->select([
                        'products.id',
                        'products.sku',
                        'products.name',
                        'products.price',
                        'products.expected_cost',
                        'products.cost_price',
                        'products.inventory_unit_id',
                        'products.inventory_import_starred',
                        'products.warehouse_sequence',
                        'products.stock_quantity',
                        'products.damaged_quantity',
                        'products.status',
                        'products.type',
                        'products.category_id',
                        'products.created_at',
                        'products.deleted_at',
                    ])
                    ->with($this->inventoryProductBaseRelations($isPickerMode, $includeAttributeValues))
                    ->orderBy('products.name');
            },
        ]);
    }

    private function inventoryProductBaseRelations(bool $isPickerMode, bool $includeAttributeValues): array
    {
        $relations = [
            'unit:id,name',
            'parentConfigurable:id,name,sku',
            'storageLocation' => function ($builder) {
                $builder
                    ->select(['id', 'account_id', 'product_id', 'warehouse_shelf_id', 'floor_number', 'position_note', 'updated_at'])
                    ->with([
                        'shelf:id,account_id,warehouse_id,name,code',
                        'shelf.warehouse:id,name,code',
                    ]);
            },
            'supplierPrices' => function ($builder) {
                $builder
                    ->select(['id', 'supplier_id', 'product_id', 'unit_cost', 'supplier_product_code', 'updated_at']);
            },
        ];

        if (!$isPickerMode) {
            $relations[] = 'category:id,name';
            $relations[] = 'suppliers:id,name,code';
            $relations['supplierPrices'] = function ($builder) {
                $builder
                    ->select(['id', 'supplier_id', 'product_id', 'unit_cost', 'supplier_product_code', 'updated_at'])
                    ->with(['supplier:id,name,code']);
            };
        }

        if ($includeAttributeValues) {
            $relations[] = 'attributeValues:id,product_id,attribute_id,value';
        }

        return $relations;
    }

    private function requestWithInventoryProductIds(Request $request, array $productIds): Request
    {
        $ids = collect($productIds)
            ->map(fn ($id) => (int) $id)
            ->filter()
            ->unique()
            ->values()
            ->implode(',');

        $scopedRequest = $request->duplicate(
            array_merge($request->query->all(), ['ids' => $ids]),
            array_merge($request->request->all(), ['ids' => $ids])
        );
        $scopedRequest->setUserResolver($request->getUserResolver());
        $scopedRequest->setRouteResolver($request->getRouteResolver());

        return $scopedRequest;
    }

    private function requestWithoutInventoryProductIds(Request $request): Request
    {
        $queryInput = $request->query->all();
        $bodyInput = $request->request->all();
        unset($queryInput['ids'], $bodyInput['ids']);

        $unscopedRequest = $request->duplicate($queryInput, $bodyInput);
        $unscopedRequest->setUserResolver($request->getUserResolver());
        $unscopedRequest->setRouteResolver($request->getRouteResolver());

        return $unscopedRequest;
    }

    public function storeProduct(Request $request)
    {
        $accountId = (int) ($this->catalogAccountId($request) ?? 0);
        $validated = $request->validate([
            'sku' => 'required|string|max:120',
            'name' => 'required|string|max:255',
            'price' => 'nullable|numeric|min:0',
            'expected_cost' => 'nullable|numeric|min:0',
            'cost_price' => 'nullable|numeric|min:0',
            'status' => 'nullable|boolean',
        ]);
        $this->applyLegacyExpectedCostAlias($request, $validated);

        $validated['sku'] = $this->productSkuService->normalize($validated['sku']);
        if ($validated['sku'] === null) {
            throw ValidationException::withMessages([
                'sku' => ['Mã SKU không được để trống.'],
            ]);
        }

        if ($this->productSkuService->skuExists($validated['sku'])) {
            throw ValidationException::withMessages([
                'sku' => ['Mã SKU này đã được sử dụng bởi một sản phẩm khác.'],
            ]);
        }

        try {
            $product = Product::create([
                'account_id' => $accountId,
                'type' => 'simple',
                'sku' => $validated['sku'],
                'name' => $validated['name'],
                'slug' => $this->productSkuService->generateUniqueSlug($validated['name']),
                'price' => $validated['price'] ?? 0,
                'expected_cost' => $validated['expected_cost'] ?? null,
                'stock_quantity' => 0,
                'damaged_quantity' => 0,
                'status' => $validated['status'] ?? true,
            ]);
        } catch (QueryException $exception) {
            $this->throwProductSkuValidation($exception, 'Mã SKU này đã được sử dụng bởi một sản phẩm khác.');
        }

        return response()->json($this->productPayload($product->fresh()), 201);
    }

    public function updateProduct(Request $request, int $id)
    {
        $product = Product::withTrashed()->findOrFail($id);
        $validated = $request->validate([
            'sku' => 'sometimes|required|string|max:120',
            'name' => 'sometimes|required|string|max:255',
            'price' => 'nullable|numeric|min:0',
            'expected_cost' => 'nullable|numeric|min:0',
            'cost_price' => 'nullable|numeric|min:0',
            'status' => 'nullable|boolean',
        ]);
        $this->applyLegacyExpectedCostAlias($request, $validated);

        if (array_key_exists('sku', $validated)) {
            $validated['sku'] = $this->productSkuService->normalize($validated['sku']);
            if ($validated['sku'] === null) {
                throw ValidationException::withMessages([
                    'sku' => ['Mã SKU không được để trống.'],
                ]);
            }

            if ($this->productSkuService->skuExists($validated['sku'], $product->id)) {
                throw ValidationException::withMessages([
                    'sku' => ['Mã SKU này đã được sử dụng bởi một sản phẩm khác.'],
                ]);
            }
        }

        try {
            DB::transaction(function () use ($product, $validated) {
                $product->fill($validated);
                $product->save();

                if (array_key_exists('expected_cost', $validated)) {
                    $this->productPricingService->syncExpectedCost(
                        $product->fresh(),
                        $validated['expected_cost'],
                        null,
                        auth()->id()
                    );
                }
            });
        } catch (QueryException $exception) {
            $this->throwProductSkuValidation($exception, 'Mã SKU này đã được sử dụng bởi một sản phẩm khác.');
        }

        return response()->json($this->productPayload($product->fresh()));
    }

    public function updateInventoryImportStar(Request $request, int $id)
    {
        $product = Product::withTrashed()->findOrFail($id);
        $validated = $request->validate([
            'inventory_import_starred' => 'required|boolean',
        ]);

        $product->inventory_import_starred = (bool) $validated['inventory_import_starred'];
        $product->save();

        return response()->json([
            'message' => $product->inventory_import_starred
                ? 'Đã lưu sản phẩm này vào lọc nhanh phiếu nhập.'
                : 'Đã bỏ sản phẩm này khỏi lọc nhanh phiếu nhập.',
            'product' => [
                'id' => (int) $product->id,
                'inventory_import_starred' => (bool) $product->inventory_import_starred,
            ],
        ]);
    }

    public function storeStockCountAdjustment(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'mode' => ['nullable', Rule::in(['adjustment', 'import'])],
            'document_date' => 'nullable|date',
            'notes' => 'nullable|string|max:5000',
            'items' => 'required|array|min:1',
            'items.*.product_id' => 'required|integer|distinct|exists:products,id',
            'items.*.actual_quantity' => 'required|numeric|min:0',
        ]);

        $mode = (string) ($validated['mode'] ?? 'adjustment');
        $documentDate = Carbon::parse($validated['document_date'] ?? now())->toDateString();
        $requestNote = trim((string) ($validated['notes'] ?? ''));
        $inputItems = collect($validated['items']);
        $productIds = $inputItems
            ->pluck('product_id')
            ->map(fn ($id) => (int) $id)
            ->filter()
            ->unique()
            ->values();

        $stockRequest = $request->duplicate(['ids' => $productIds->implode(',')], null);
        $stockRows = $this->buildInventoryProductsQuery($stockRequest)
            ->get()
            ->keyBy('id');

        if ($stockRows->count() !== $productIds->count()) {
            throw ValidationException::withMessages([
                'items' => ['Có sản phẩm không tồn tại hoặc không thuộc kho hiện tại.'],
            ]);
        }

        $lines = $inputItems
            ->map(function (array $item) use ($stockRows) {
                $productId = (int) $item['product_id'];
                $product = $stockRows->get($productId);
                $currentQuantity = InventoryQuantity::normalize($product?->computed_stock ?? 0);
                $actualQuantity = InventoryQuantity::normalize($item['actual_quantity'] ?? 0);
                $differenceQuantity = InventoryQuantity::normalize($actualQuantity - $currentQuantity);
                $unitCost = round((float) ($product?->display_cost ?? $product?->cost_price ?? $product?->expected_cost ?? 0), 2);

                return [
                    'product_id' => $productId,
                    'sku' => (string) ($product?->sku ?? ''),
                    'name' => (string) ($product?->name ?? ''),
                    'current_quantity' => $currentQuantity,
                    'actual_quantity' => $actualQuantity,
                    'difference_quantity' => $differenceQuantity,
                    'unit_cost' => $unitCost,
                ];
            })
            ->filter(fn (array $line) => !InventoryQuantity::zero((float) $line['difference_quantity']))
            ->values();

        if ($lines->isEmpty()) {
            return response()->json([
                'message' => 'Tồn kho đã khớp, không tạo phiếu điều chỉnh.',
                'created' => [],
                'skipped_count' => $inputItems->count(),
            ]);
        }

        $runCode = 'KK-' . now()->format('YmdHis');
        $baseNote = $mode === 'import'
            ? "Phiếu tự động tạo từ chức năng điều chỉnh tồn kho ({$runCode}). Người dùng chọn kiểu điều chỉnh bằng phiếu nhập."
            : "Phiếu tự động tạo từ chức năng điều chỉnh tồn kho ({$runCode}).";
        $fullNote = $requestNote !== ''
            ? $baseNote . "\nGhi chú kiểm kho: " . $requestNote
            : $baseNote;
        $lineNote = fn (array $line) => sprintf(
            'Tồn hệ thống: %s. Tồn thực tế: %s. Chênh lệch: %s.',
            InventoryQuantity::normalize($line['current_quantity']),
            InventoryQuantity::normalize($line['actual_quantity']),
            InventoryQuantity::normalize($line['difference_quantity'])
        );

        $created = [];

        if ($mode === 'adjustment') {
            $document = $this->inventoryService->createDocument('adjustment', [
                'document_date' => $documentDate,
                'notes' => $fullNote,
                'adjustment_kind' => InventoryDocument::ADJUSTMENT_KIND_STOCK,
                'adjustment_source' => InventoryDocument::ADJUSTMENT_SOURCE_MANUAL,
                'meta' => [
                    'managed_by' => 'stock_count_adjustment',
                    'run_code' => $runCode,
                    'selected_mode' => $mode,
                ],
                'items' => $lines->map(fn (array $line) => [
                    'product_id' => $line['product_id'],
                    'quantity' => $line['difference_quantity'],
                    'unit_cost' => $line['unit_cost'],
                    'stock_bucket' => 'sellable',
                    'notes' => $lineNote($line),
                    'meta' => [
                        'stock_count_current_quantity' => $line['current_quantity'],
                        'stock_count_actual_quantity' => $line['actual_quantity'],
                        'stock_count_difference_quantity' => $line['difference_quantity'],
                    ],
                ])->all(),
            ], $accountId, auth()->id());

            $created[] = [
                'type' => 'adjustment',
                'id' => (int) $document->id,
                'number' => $document->document_number,
                'line_count' => $document->items()->count(),
            ];
        } else {
            $positiveLines = $lines
                ->filter(fn (array $line) => $line['difference_quantity'] > 0)
                ->values();
            $negativeLines = $lines
                ->filter(fn (array $line) => $line['difference_quantity'] < 0)
                ->values();

            if ($positiveLines->isNotEmpty()) {
                $completedStatus = $this->completedImportStatusForStockCount($accountId);
                $import = $this->inventoryService->createImport([
                    'inventory_import_status_id' => $completedStatus->id,
                    'status_is_manual' => true,
                    'import_date' => $documentDate,
                    'notes' => $fullNote,
                    'entry_mode' => 'stock_count_adjustment',
                    'update_supplier_prices' => false,
                    'items' => $positiveLines->map(fn (array $line) => [
                        'product_id' => $line['product_id'],
                        'quantity' => $line['difference_quantity'],
                        'received_quantity' => $line['difference_quantity'],
                        'unit_cost' => $line['unit_cost'],
                        'notes' => $lineNote($line),
                        'update_supplier_price' => false,
                    ])->all(),
                ], $accountId, auth()->id());

                $created[] = [
                    'type' => 'import',
                    'id' => (int) $import->id,
                    'number' => $import->import_number,
                    'line_count' => $import->items()->count(),
                ];
            }

            if ($negativeLines->isNotEmpty()) {
                $document = $this->inventoryService->createDocument('adjustment', [
                    'document_date' => $documentDate,
                    'notes' => $fullNote . "\nCác dòng giảm tồn được tạo bằng phiếu điều chỉnh để không tạo lô nhập âm.",
                    'adjustment_kind' => InventoryDocument::ADJUSTMENT_KIND_STOCK,
                    'adjustment_source' => InventoryDocument::ADJUSTMENT_SOURCE_MANUAL,
                    'meta' => [
                        'managed_by' => 'stock_count_adjustment',
                        'run_code' => $runCode,
                        'selected_mode' => $mode,
                        'created_for_negative_import_delta' => true,
                    ],
                    'items' => $negativeLines->map(fn (array $line) => [
                        'product_id' => $line['product_id'],
                        'quantity' => $line['difference_quantity'],
                        'unit_cost' => $line['unit_cost'],
                        'stock_bucket' => 'sellable',
                        'notes' => $lineNote($line),
                        'meta' => [
                            'stock_count_current_quantity' => $line['current_quantity'],
                            'stock_count_actual_quantity' => $line['actual_quantity'],
                            'stock_count_difference_quantity' => $line['difference_quantity'],
                        ],
                    ])->all(),
                ], $accountId, auth()->id());

                $created[] = [
                    'type' => 'adjustment',
                    'id' => (int) $document->id,
                    'number' => $document->document_number,
                    'line_count' => $document->items()->count(),
                ];
            }
        }

        return response()->json([
            'message' => 'Đã tạo phiếu tự động từ chức năng điều chỉnh tồn kho.',
            'created' => $created,
            'adjusted_count' => $lines->count(),
            'skipped_count' => max(0, $inputItems->count() - $lines->count()),
            'run_code' => $runCode,
        ], 201);
    }

    public function suppliers(Request $request)
    {
        $query = Supplier::query()
            ->select([
                'id',
                'account_id',
                'code',
                'name',
                'phone',
                'email',
                'address',
                'notes',
                'status',
                'updated_at',
                'deleted_at',
            ])
            ->withCount('prices');

        if ($request->filled('search')) {
            $search = trim((string) $request->input('search'));
            $query->where(function ($builder) use ($search) {
                $builder
                    ->where('name', 'like', '%' . $search . '%')
                    ->orWhere('phone', 'like', '%' . $search . '%')
                    ->orWhere('email', 'like', '%' . $search . '%')
                    ->orWhere('code', 'like', '%' . $search . '%');
            });
        }

        if ($request->filled('status')) {
            $query->where('status', $request->boolean('status'));
        }

        $query
            ->withCount([
                'imports as import_slips_count' => function ($builder) use ($request) {
                    $this->applySupplierImportDateFilter($builder, $request);
                },
            ])
            ->withSum([
                'imports as imported_quantity_total' => function ($builder) use ($request) {
                    $this->applySupplierImportDateFilter($builder, $request);
                },
            ], 'total_quantity')
            ->withSum([
                'imports as imported_amount_total' => function ($builder) use ($request) {
                    $this->applySupplierImportDateFilter($builder, $request);
                },
            ], 'total_amount');

        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);
        $summary = DB::query()
            ->fromSub(clone $query, 'supplier_stats')
            ->selectRaw('COUNT(*) as total_suppliers')
            ->selectRaw('COALESCE(SUM(import_slips_count), 0) as total_import_slips')
            ->selectRaw('COALESCE(SUM(imported_quantity_total), 0) as total_imported_quantity')
            ->selectRaw('COALESCE(SUM(imported_amount_total), 0) as total_imported_amount')
            ->first();

        $this->applyMappedSort($query, $request, [
            'name' => 'name',
            'code' => 'code',
            'phone' => 'phone',
            'prices_count' => 'prices_count',
            'import_slips_count' => 'import_slips_count',
            'imported_quantity_total' => 'imported_quantity_total',
            'imported_amount_total' => 'imported_amount_total',
            'updated_at' => 'updated_at',
        ], 'updated_at', ['id' => 'desc']);

        $paginated = $query->paginate($perPage)->toArray();
        $paginated['summary'] = [
            'total_suppliers' => (int) ($summary->total_suppliers ?? 0),
            'total_import_slips' => (int) ($summary->total_import_slips ?? 0),
            'total_imported_quantity' => InventoryQuantity::normalize($summary->total_imported_quantity ?? 0),
            'total_imported_amount' => round((float) ($summary->total_imported_amount ?? 0), 2),
        ];

        return response()->json($paginated);
    }

    public function storeSupplier(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'code' => 'nullable|string|max:120',
            'name' => 'required|string|max:255',
            'phone' => 'nullable|string|max:50',
            'email' => 'nullable|email|max:255',
            'address' => 'nullable|string|max:255',
            'notes' => 'nullable|string|max:5000',
            'status' => 'nullable|boolean',
        ]);

        $supplier = Supplier::create([
            ...$validated,
            'account_id' => $accountId,
        ]);

        return response()->json($supplier, 201);
    }

    public function updateSupplier(Request $request, int $id)
    {
        $supplier = Supplier::query()->findOrFail($id);
        $validated = $request->validate([
            'code' => 'nullable|string|max:120',
            'name' => 'sometimes|required|string|max:255',
            'phone' => 'nullable|string|max:50',
            'email' => 'nullable|email|max:255',
            'address' => 'nullable|string|max:255',
            'notes' => 'nullable|string|max:5000',
            'status' => 'nullable|boolean',
        ]);

        $supplier->fill($validated);
        $supplier->save();

        return response()->json($supplier);
    }

    public function destroySupplier(int $id)
    {
        $supplier = Supplier::query()->findOrFail($id);
        $supplier->delete();

        return response()->json(['message' => 'Đã xóa nhà cung cấp.']);
    }

    public function supplierPrices(Request $request, int $id)
    {
        $isAllSuppliers = $id === 0;
        $supplier = $isAllSuppliers ? null : Supplier::query()->findOrFail($id);
        $selectedSupplierIds = $isAllSuppliers
            ? $this->normalizedSupplierIdsFromRequest($request)
            : [$supplier->id];

        $query = Product::query()
            ->select([
                'products.id',
                'products.sku',
                'products.name',
                'products.price',
                'products.expected_cost',
                'products.cost_price',
                'products.inventory_unit_id',
                'products.stock_quantity',
                'products.damaged_quantity',
                'products.status',
                'products.type',
                'products.category_id',
                'products.created_at',
                'products.deleted_at',
            ])
            ->whereDoesntHave('parentConfigurable')
            ->with([
                'category:id,name',
                'unit:id,name',
                'suppliers:id,name,code',
                'supplierPrices' => function ($builder) use ($selectedSupplierIds) {
                    $builder
                        ->select(['id', 'supplier_id', 'product_id', 'supplier_product_code', 'unit_cost', 'updated_at'])
                        ->when(!empty($selectedSupplierIds), function ($priceQuery) use ($selectedSupplierIds) {
                            $priceQuery->whereIn('supplier_id', $selectedSupplierIds);
                        })
                        ->with(['supplier:id,name,code']);
                },
                'variations' => function ($builder) use ($selectedSupplierIds) {
                    $builder
                        ->select([
                            'products.id',
                            'products.sku',
                            'products.name',
                            'products.price',
                            'products.expected_cost',
                            'products.cost_price',
                            'products.inventory_unit_id',
                            'products.inventory_import_starred',
                            'products.stock_quantity',
                            'products.damaged_quantity',
                            'products.status',
                            'products.type',
                            'products.category_id',
                            'products.created_at',
                            'products.deleted_at',
                        ])
                        ->when(!empty($selectedSupplierIds), function ($variationBuilder) use ($selectedSupplierIds) {
                            $variationBuilder->where(function ($variationQuery) use ($selectedSupplierIds) {
                                $this->applySupplierMembershipFilterByIds($variationQuery, $selectedSupplierIds);
                            });
                        })
                        ->with([
                            'category:id,name',
                            'unit:id,name',
                            'parentConfigurable:id,name,sku',
                            'suppliers:id,name,code',
                            'supplierPrices' => function ($priceBuilder) use ($selectedSupplierIds) {
                                $priceBuilder
                                    ->select(['id', 'supplier_id', 'product_id', 'supplier_product_code', 'unit_cost', 'updated_at'])
                                    ->when(!empty($selectedSupplierIds), function ($builder) use ($selectedSupplierIds) {
                                        $builder->whereIn('supplier_id', $selectedSupplierIds);
                                    })
                                    ->with(['supplier:id,name,code']);
                            },
                        ])
                        ->orderBy('products.name');
                },
            ]);

        if ($isAllSuppliers) {
            $latestSupplierPriceRows = SupplierProductPrice::withoutGlobalScopes()
                ->selectRaw('MAX(id) as id, product_id')
                ->when(!empty($selectedSupplierIds), function ($builder) use ($selectedSupplierIds) {
                    $builder->whereIn('supplier_id', $selectedSupplierIds);
                })
                ->groupBy('product_id');

            $query
                ->leftJoinSub($latestSupplierPriceRows, 'latest_supplier_price_rows', function ($join) {
                    $join->on('latest_supplier_price_rows.product_id', '=', 'products.id');
                })
                ->leftJoin('supplier_product_prices as supplier_price_rows', 'supplier_price_rows.id', '=', 'latest_supplier_price_rows.id');

            if (!empty($selectedSupplierIds)) {
                $query->where(function ($builder) use ($selectedSupplierIds) {
                    $this->applySupplierMembershipFilterByIds($builder, $selectedSupplierIds);
                    $builder->orWhereHas('variations', function ($variationQuery) use ($selectedSupplierIds) {
                        $this->applySupplierMembershipFilterByIds($variationQuery, $selectedSupplierIds);
                    });
                });
            }
        } else {
            $query
                ->leftJoin('supplier_product_prices as supplier_price_rows', function ($join) use ($supplier) {
                    $join
                        ->on('supplier_price_rows.product_id', '=', 'products.id')
                        ->where('supplier_price_rows.supplier_id', '=', $supplier->id);
                })
                ->where(function ($builder) use ($supplier) {
                    $this->applySupplierMembershipFilter($builder, $supplier->id);
                    $builder
                        ->orWhereNotNull('supplier_price_rows.id')
                        ->orWhereHas('variations', function ($variationQuery) use ($supplier) {
                            $this->applySupplierMembershipFilter($variationQuery, $supplier->id);
                        });
                });
        }

        if ($request->filled('search')) {
            $search = trim((string) $request->input('search'));
            $query->where(function ($productQuery) use ($search, $selectedSupplierIds) {
                $productQuery
                    ->where('products.sku', 'like', '%' . $search . '%')
                    ->orWhere('products.name', 'like', '%' . $search . '%')
                    ->orWhere('supplier_price_rows.supplier_product_code', 'like', '%' . $search . '%')
                    ->orWhereHas('supplierPrices', function ($priceQuery) use ($search, $selectedSupplierIds) {
                        if (!empty($selectedSupplierIds)) {
                            $priceQuery->whereIn('supplier_id', $selectedSupplierIds);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $search . '%');
                    })
                    ->orWhereHas('variations', function ($variationQuery) use ($search) {
                        $variationQuery
                            ->where('products.sku', 'like', '%' . $search . '%')
                            ->orWhere('products.name', 'like', '%' . $search . '%');
                    })
                    ->orWhereHas('variations.supplierPrices', function ($priceQuery) use ($search, $selectedSupplierIds) {
                        if (!empty($selectedSupplierIds)) {
                            $priceQuery->whereIn('supplier_id', $selectedSupplierIds);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $search . '%');
                    });
            });
        }

        if ($request->filled('sku')) {
            $sku = trim((string) $request->input('sku'));
            $query->where(function ($productQuery) use ($sku, $selectedSupplierIds) {
                $productQuery
                    ->where('products.sku', 'like', '%' . $sku . '%')
                    ->orWhere('supplier_price_rows.supplier_product_code', 'like', '%' . $sku . '%')
                    ->orWhereHas('supplierPrices', function ($priceQuery) use ($sku, $selectedSupplierIds) {
                        if (!empty($selectedSupplierIds)) {
                            $priceQuery->whereIn('supplier_id', $selectedSupplierIds);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $sku . '%');
                    })
                    ->orWhereHas('variations', function ($variationQuery) use ($sku) {
                        $variationQuery
                            ->where('products.sku', 'like', '%' . $sku . '%');
                    })
                    ->orWhereHas('variations.supplierPrices', function ($priceQuery) use ($sku, $selectedSupplierIds) {
                        if (!empty($selectedSupplierIds)) {
                            $priceQuery->whereIn('supplier_id', $selectedSupplierIds);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $sku . '%');
                    });
            });
        }

        if ($request->filled('name')) {
            $name = trim((string) $request->input('name'));
            $query->where(function ($productQuery) use ($name) {
                $productQuery
                    ->where('products.name', 'like', '%' . $name . '%')
                    ->orWhereHas('variations', function ($variationQuery) use ($name) {
                        $variationQuery->where('products.name', 'like', '%' . $name . '%');
                    });
            });
        }

        if ($request->boolean('missing_supplier_price')) {
            if ($isAllSuppliers) {
                $query->where(function ($builder) use ($selectedSupplierIds) {
                    $builder
                        ->whereDoesntHave('supplierPrices', function ($priceQuery) use ($selectedSupplierIds) {
                            $priceQuery
                                ->when(!empty($selectedSupplierIds), function ($query) use ($selectedSupplierIds) {
                                    $query->whereIn('supplier_id', $selectedSupplierIds);
                                })
                                ->whereNotNull('unit_cost')
                                ->where('unit_cost', '>', 0);
                        })
                        ->orWhereHas('variations', function ($variationQuery) use ($selectedSupplierIds) {
                            if (!empty($selectedSupplierIds)) {
                                $this->applySupplierMembershipFilterByIds($variationQuery, $selectedSupplierIds);
                            }

                            $variationQuery->whereDoesntHave('supplierPrices', function ($priceQuery) use ($selectedSupplierIds) {
                                $priceQuery
                                    ->when(!empty($selectedSupplierIds), function ($query) use ($selectedSupplierIds) {
                                        $query->whereIn('supplier_id', $selectedSupplierIds);
                                    })
                                    ->whereNotNull('unit_cost')
                                    ->where('unit_cost', '>', 0);
                            });
                        });
                });
            } else {
                $query->where(function ($builder) use ($supplier) {
                    $builder
                        ->whereNull('supplier_price_rows.id')
                        ->orWhereNull('supplier_price_rows.unit_cost')
                        ->orWhere('supplier_price_rows.unit_cost', '<=', 0)
                        ->orWhereHas('variations', function ($variationQuery) use ($supplier) {
                            $this->applySupplierMembershipFilter($variationQuery, $supplier->id);
                            $variationQuery->whereDoesntHave('supplierPrices', function ($priceQuery) use ($supplier) {
                                $priceQuery
                                    ->where('supplier_id', $supplier->id)
                                    ->whereNotNull('unit_cost')
                                    ->where('unit_cost', '>', 0);
                            });
                        });
                });
            }
        }

        if ($request->boolean('multiple_suppliers')) {
            $query->where(function ($builder) {
                $builder
                    ->has('suppliers', '>', 1)
                    ->orWhereIn('products.id', function ($subQuery) {
                        $subQuery
                            ->from('supplier_product_prices')
                            ->select('product_id')
                            ->groupBy('product_id')
                            ->havingRaw('COUNT(DISTINCT supplier_id) > 1');
                    })
                    ->orWhereHas('variations', function ($variationQuery) {
                        $variationQuery->where(function ($nested) {
                            $nested
                                ->has('suppliers', '>', 1)
                                ->orWhereIn('products.id', function ($subQuery) {
                                    $subQuery
                                        ->from('supplier_product_prices')
                                        ->select('product_id')
                                        ->groupBy('product_id')
                                        ->havingRaw('COUNT(DISTINCT supplier_id) > 1');
                                });
                        });
                    });
            });
        }

        if ($request->filled('category_id')) {
            $query->where('products.category_id', (int) $request->input('category_id'));
        }

        if ($request->filled('type')) {
            $type = (string) $request->input('type');
            if ($type === 'configurable') {
                $query->where('products.type', 'configurable')->whereHas('variations');
            } elseif ($type === 'simple') {
                $query->where('products.type', 'simple')->whereDoesntHave('variations');
            } else {
                $query->where('products.type', $type);
            }
        }

        if ($request->filled('variant_scope')) {
            $variantScope = (string) $request->input('variant_scope');
            if (in_array($variantScope, ['has_variants', 'only_variants'], true)) {
                $query->whereHas('variations');
            } elseif ($variantScope === 'no_variants') {
                $query->whereDoesntHave('variations');
            }
        }

        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);

        $this->applyMappedSort($query, $request, [
            'sku' => 'products.sku',
            'supplier_product_code' => 'supplier_price_rows.supplier_product_code',
            'name' => 'products.name',
            'price' => 'products.price',
            'unit_cost' => ['raw' => 'COALESCE(supplier_price_rows.unit_cost, 0)'],
            'current_cost' => ['raw' => 'COALESCE(products.cost_price, products.expected_cost, 0)'],
            'updated_at' => ['raw' => 'COALESCE(supplier_price_rows.updated_at, products.updated_at)'],
            'notes' => 'supplier_price_rows.notes',
        ], 'updated_at', ['products.id' => 'desc']);

        $paginated = $query->paginate($perPage);
        $pageProductIds = collect($paginated->items())
            ->flatMap(function (Product $product) {
                $ids = [$product->id];
                if ($product->relationLoaded('variations')) {
                    $ids = array_merge($ids, $product->variations->pluck('id')->all());
                }

                return $ids;
            });
        $supplierPriceMap = $isAllSuppliers
            ? $this->latestSupplierPriceMap($pageProductIds, $selectedSupplierIds)
            : $this->supplierPriceMapBySupplierId($supplier->id, $pageProductIds);

        $paginated->getCollection()->transform(function (Product $product) use ($supplierPriceMap) {
            return $this->inventoryProductPayload(
                $product,
                $supplierPriceMap->get($product->id),
                $supplierPriceMap
            );
        });

        return response()->json($paginated);
    }

    public function storeSupplierPrice(Request $request, int $id)
    {
        $supplier = Supplier::query()->findOrFail($id);
        $validated = $request->validate([
            'product_id' => 'required|integer|exists:products,id',
            'supplier_product_code' => 'nullable|string|max:255',
            'unit_cost' => 'required|numeric|min:0',
            'notes' => 'nullable|string|max:1000',
        ]);

        $product = Product::query()->findOrFail((int) $validated['product_id']);
        $this->attachSupplierToProduct($product, $supplier);
        if (!$product->supplier_id) {
            $product->update(['supplier_id' => $supplier->id]);
        }

        $normalizedProductId = (int) $validated['product_id'];
        $normalizedSupplierCode = $this->normalizeSupplierProductCode($validated['supplier_product_code'] ?? null);
        $this->ensureUniqueSupplierProductCodes($supplier->id, [[
            'product_id' => $normalizedProductId,
            'supplier_product_code' => $normalizedSupplierCode,
        ]]);
        $normalizedUnitCost = $this->normalizeSupplierUnitCost($validated['unit_cost']);
        $now = now();

        DB::table('supplier_product_prices')->upsert(
            [[
                'supplier_id' => $supplier->id,
                'product_id' => $normalizedProductId,
                'account_id' => $supplier->account_id ?? $product->account_id,
                'supplier_product_code' => $normalizedSupplierCode,
                'unit_cost' => $normalizedUnitCost,
                'notes' => $validated['notes'] ?? null,
                'updated_by' => auth()->id(),
                'created_at' => $now,
                'updated_at' => $now,
            ]],
            ['supplier_id', 'product_id'],
            ['account_id', 'supplier_product_code', 'unit_cost', 'notes', 'updated_by', 'updated_at']
        );

        $price = SupplierProductPrice::withoutGlobalScopes()
            ->where('supplier_id', $supplier->id)
            ->where('product_id', $normalizedProductId)
            ->firstOrFail();
        $this->productPricingService->syncProductFromSupplierPrice($price, auth()->id());
        $price = $price->fresh(['product.category:id,name', 'updater:id,name']);

        return response()->json($this->supplierPricePayload($price), 201);
    }

    public function updateSupplierPrice(Request $request, int $id, int $priceId)
    {
        $supplier = Supplier::query()->findOrFail($id);
        $price = SupplierProductPrice::withoutGlobalScopes()
            ->where('supplier_id', $supplier->id)
            ->findOrFail($priceId);

        $validated = $request->validate([
            'supplier_product_code' => 'nullable|string|max:255',
            'unit_cost' => 'required|numeric|min:0',
            'notes' => 'nullable|string|max:1000',
        ]);

        $normalizedSupplierCode = $this->normalizeSupplierProductCode($validated['supplier_product_code'] ?? null);
        $this->ensureUniqueSupplierProductCodes($supplier->id, [[
            'product_id' => (int) $price->product_id,
            'supplier_product_code' => $normalizedSupplierCode,
        ]]);

        $price->forceFill([
            'account_id' => $supplier->account_id ?? $price->account_id,
            'supplier_product_code' => $normalizedSupplierCode,
            'unit_cost' => $this->normalizeSupplierUnitCost($validated['unit_cost']),
            'notes' => $validated['notes'] ?? null,
            'updated_by' => auth()->id(),
        ])->save();
        $this->productPricingService->syncProductFromSupplierPrice($price, auth()->id());
        $price = $price->fresh(['product.category:id,name', 'updater:id,name']);

        return response()->json($this->supplierPricePayload($price));
    }

    public function destroySupplierPrice(int $id, int $priceId)
    {
        Supplier::query()->findOrFail($id);
        $price = SupplierProductPrice::withoutGlobalScopes()
            ->where('supplier_id', $id)
            ->findOrFail($priceId);
        $price->delete();

        return response()->json(['message' => 'Đã xóa giá nhà cung cấp.']);
    }

    public function bulkUpsertSupplierPrices(Request $request, int $id)
    {
        $supplier = Supplier::query()->findOrFail($id);
        $validated = $request->validate([
            'items' => 'required|array|min:1',
            'items.*.product_id' => 'required|integer|distinct|exists:products,id',
            'items.*.supplier_product_code' => 'nullable|string|max:255',
            'items.*.unit_cost' => 'required|numeric|min:0',
            'items.*.notes' => 'nullable|string|max:1000',
        ]);

        $normalizedItems = collect($validated['items'])
            ->map(function (array $item) {
                return [
                    'product_id' => (int) $item['product_id'],
                    'supplier_product_code' => $this->normalizeSupplierProductCode($item['supplier_product_code'] ?? null),
                    'unit_cost' => $item['unit_cost'],
                    'notes' => $item['notes'] ?? null,
                ];
            })
            ->values()
            ->all();

        $this->ensureUniqueSupplierProductCodes($supplier->id, $normalizedItems);

        $productIds = collect($normalizedItems)
            ->pluck('product_id')
            ->map(fn ($productId) => (int) $productId)
            ->filter()
            ->unique()
            ->values()
            ->all();

        $productAccountIds = [];
        if (!empty($productIds)) {
            Product::query()
                ->whereIn('id', $productIds)
                ->get()
                ->each(function (Product $product) use ($supplier, &$productAccountIds) {
                    $productAccountIds[$product->id] = $product->account_id;
                    $this->attachSupplierToProduct($product, $supplier);

                    if (!$product->supplier_id) {
                        $product->update(['supplier_id' => $supplier->id]);
                    }
                });
        }

        $upsertRows = [];
        foreach ($normalizedItems as $item) {
            $productId = (int) $item['product_id'];
            $resolvedAccountId = $supplier->account_id ?? ($productAccountIds[$productId] ?? null);
            $upsertRows[] = [
                'supplier_id' => $supplier->id,
                'product_id' => $productId,
                'account_id' => $resolvedAccountId,
                'supplier_product_code' => $item['supplier_product_code'],
                'unit_cost' => $this->normalizeSupplierUnitCost($item['unit_cost']),
                'notes' => $item['notes'] ?? null,
                'updated_by' => auth()->id(),
                'created_at' => now(),
                'updated_at' => now(),
            ];
        }

        DB::table('supplier_product_prices')->upsert(
            $upsertRows,
            ['supplier_id', 'product_id'],
            ['account_id', 'supplier_product_code', 'unit_cost', 'notes', 'updated_by', 'updated_at']
        );

        $savedProductIds = collect($validated['items'])
            ->pluck('product_id')
            ->map(fn ($value) => (int) $value)
            ->filter()
            ->unique()
            ->values()
            ->all();

        $syncedPrices = SupplierProductPrice::withoutGlobalScopes()
            ->where('supplier_id', $supplier->id)
            ->whereIn('product_id', $savedProductIds)
            ->orderBy('id')
            ->get();

        foreach ($syncedPrices as $syncedPrice) {
            $this->productPricingService->syncProductFromSupplierPrice($syncedPrice, auth()->id());
        }

        $prices = SupplierProductPrice::withoutGlobalScopes()
            ->where('supplier_id', $supplier->id)
            ->whereIn('product_id', $savedProductIds)
            ->with([
                'product:id,sku,name,expected_cost,cost_price,stock_quantity,type,category_id',
                'product.category:id,name',
                'updater:id,name',
            ])
            ->get();

        return response()->json([
            'message' => 'Đã cập nhật bảng giá nhà cung cấp.',
            'count' => $prices->count(),
            'items' => $prices,
        ]);
    }

    public function inventoryUnits(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);

        $units = InventoryUnit::query()
            ->where(function ($builder) use ($accountId) {
                $builder
                    ->whereNull('account_id')
                    ->orWhere('account_id', $accountId);
            })
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get();

        return response()->json($units);
    }

    public function storeInventoryUnit(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'name' => 'required|string|max:80',
        ]);

        $name = trim((string) $validated['name']);
        $normalizedName = Str::lower(Str::ascii($name));
        $code = Str::upper(Str::slug($name, '_'));

        $existing = InventoryUnit::query()
            ->where(function ($builder) use ($accountId) {
                $builder
                    ->whereNull('account_id')
                    ->orWhere('account_id', $accountId);
            })
            ->orderByRaw('CASE WHEN account_id = ? THEN 0 ELSE 1 END', [$accountId])
            ->where('normalized_name', $normalizedName)
            ->first();

        if ($existing) {
            return response()->json($existing);
        }

        $unit = InventoryUnit::create([
            'account_id' => $accountId,
            'name' => $name,
            'normalized_name' => $normalizedName,
            'code' => $code !== '' ? $code : Str::upper(Str::random(6)),
            'is_default' => false,
            'is_system' => false,
            'sort_order' => (int) InventoryUnit::query()
                ->where(function ($builder) use ($accountId) {
                    $builder
                        ->whereNull('account_id')
                        ->orWhere('account_id', $accountId);
                })
                ->max('sort_order') + 1,
            'created_by' => auth()->id(),
        ]);

        return response()->json($unit, 201);
    }

    public function reorderInventoryUnits(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer',
            'default_id' => 'nullable|integer',
        ]);

        $ids = collect($validated['ids'])
            ->map(fn ($id) => (int) $id)
            ->values();

        $visibleUnits = InventoryUnit::query()
            ->where(function ($builder) use ($accountId) {
                $builder
                    ->whereNull('account_id')
                    ->orWhere('account_id', $accountId);
            })
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'is_default']);

        $visibleIds = $visibleUnits
            ->pluck('id')
            ->map(fn ($id) => (int) $id)
            ->values();

        $requestedIds = $ids->unique()->values();
        $unknownRequestedIds = $requestedIds
            ->diff($visibleIds)
            ->values();

        if ($unknownRequestedIds->isNotEmpty()) {
            throw ValidationException::withMessages([
                'ids' => ['Danh sách đơn vị tính không hợp lệ. Vui lòng tải lại trang rồi thử lại.'],
            ]);
        }

        $orderedIds = $requestedIds
            ->concat(
                $visibleIds->reject(
                    fn (int $visibleId) => $requestedIds->containsStrict($visibleId)
                )
            )
            ->values();

        $defaultId = isset($validated['default_id']) ? (int) $validated['default_id'] : null;
        $currentDefaultId = $visibleUnits
            ->firstWhere('is_default', true)
            ?->id;

        if ($defaultId === null) {
            $defaultId = $currentDefaultId ? (int) $currentDefaultId : (int) ($orderedIds->first() ?? 0);
        }

        if (!in_array($defaultId, $orderedIds->all(), true)) {
            throw ValidationException::withMessages([
                'default_id' => ['Đơn vị tính mặc định không hợp lệ. Vui lòng tải lại trang rồi thử lại.'],
            ]);
        }

        DB::transaction(function () use ($orderedIds, $visibleIds, $defaultId) {
            InventoryUnit::query()
                ->whereIn('id', $visibleIds->all())
                ->update(['is_default' => false]);

            $orderedIds->values()->each(function (int $unitId, int $index) use ($defaultId) {
                InventoryUnit::query()
                    ->whereKey($unitId)
                    ->update([
                        'sort_order' => $index + 1,
                        'is_default' => $unitId === $defaultId,
                    ]);
            });
        });

        return response()->json([
            'message' => 'Đã cập nhật thứ tự và ĐVT mặc định.',
        ]);
    }

    public function importStatuses(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);

        $statuses = InventoryImportStatus::query()
            ->where(function ($builder) use ($accountId) {
                $builder
                    ->whereNull('account_id')
                    ->orWhere('account_id', $accountId);
            })
            ->when($request->boolean('active_only'), function ($builder) {
                $builder->where('is_active', true);
            })
            ->orderByRaw('CASE WHEN account_id = ? THEN 0 ELSE 1 END', [$accountId])
            ->orderByDesc('is_default')
            ->orderBy('sort_order')
            ->orderBy('id')
            ->get();

        return response()->json($this->deduplicateImportStatusesForResponse($statuses)->values());
    }

    public function storeImportStatus(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'name' => 'required|string|max:120',
            'color' => ['nullable', 'string', 'max:20', 'regex:/^#?[0-9a-fA-F]{3,8}$/'],
            'affects_inventory' => 'nullable|boolean',
            'is_active' => 'nullable|boolean',
            'is_default' => 'nullable|boolean',
        ]);

        $name = trim((string) $validated['name']);
        $code = $this->uniqueImportStatusCode($name, $accountId);

        if (!empty($validated['is_default'])) {
            InventoryImportStatus::query()
                ->where('account_id', $accountId)
                ->update(['is_default' => false]);
        }

        $status = InventoryImportStatus::create([
            'account_id' => $accountId,
            'code' => $code,
            'name' => $name,
            'color' => $validated['color'] ?? '#1d4ed8',
            'sort_order' => (int) InventoryImportStatus::query()->where('account_id', $accountId)->max('sort_order') + 1,
            'is_default' => (bool) ($validated['is_default'] ?? false),
            'is_system' => false,
            'is_active' => (bool) ($validated['is_active'] ?? true),
            'affects_inventory' => (bool) ($validated['affects_inventory'] ?? false),
        ]);

        return response()->json($status, 201);
    }

    public function updateImportStatus(Request $request, int $id)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'name' => 'required|string|max:120',
            'color' => ['nullable', 'string', 'max:20', 'regex:/^#?[0-9a-fA-F]{3,8}$/'],
            'affects_inventory' => 'nullable|boolean',
            'is_active' => 'nullable|boolean',
            'is_default' => 'nullable|boolean',
        ]);

        $status = InventoryImportStatus::query()
            ->where(function ($builder) use ($accountId) {
                $builder
                    ->whereNull('account_id')
                    ->orWhere('account_id', $accountId);
            })
            ->findOrFail($id);

        if ($status->account_id === null) {
            $status = InventoryImportStatus::firstOrNew([
                'account_id' => $accountId,
                'code' => $status->code,
            ]);

            if (!$status->exists) {
                $status->fill([
                    'sort_order' => (int) InventoryImportStatus::query()->where('account_id', $accountId)->max('sort_order') + 1,
                    'is_system' => false,
                ]);
            }
        }

        if (!empty($validated['is_default'])) {
            InventoryImportStatus::query()
                ->where('account_id', $accountId)
                ->where('id', '!=', $status->id ?: 0)
                ->update(['is_default' => false]);
        }

        $status->fill([
            'name' => trim((string) $validated['name']),
            'color' => $validated['color'] ?? '#1d4ed8',
            'is_default' => (bool) ($validated['is_default'] ?? $status->is_default),
            'is_active' => (bool) ($validated['is_active'] ?? $status->is_active),
            'affects_inventory' => (bool) ($validated['affects_inventory'] ?? $status->affects_inventory),
        ]);
        $status->save();

        InventoryImport::query()
            ->where('account_id', $accountId)
            ->where('inventory_import_status_id', $id)
            ->update([
                'inventory_import_status_id' => $status->id,
                'status' => $status->code,
            ]);

        return response()->json($status);
    }

    public function analyzeImportInvoice(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $request->validate([
            'supplier_id' => 'nullable|integer|exists:suppliers,id',
            'invoice_file' => 'required|file|max:12288|mimes:pdf,jpg,jpeg,png,webp,txt,csv,json',
        ]);

        return response()->json(
            $this->invoiceAnalysisService->analyzeUploadedInvoice(
                $request->file('invoice_file'),
                $accountId,
                $validated['supplier_id'] ?? null,
                auth()->id()
            )
        );
    }

    public function showInvoiceAnalysis(int $id)
    {
        return response()->json(
            $this->invoiceAnalysisService->getAnalysisLog($id)
        );
    }

    public function imports(Request $request)
    {
        $query = InventoryImport::query()
            ->withCount(['items', 'attachments'])
            ->with(['supplier:id,name', 'creator:id,name', 'statusConfig:id,code,name,color,affects_inventory'])
            ->withSum('items as lines_total_amount', 'line_total')
            ->withSum('items as total_received_quantity', 'received_quantity');

        if ($request->boolean('trash')) {
            $query->onlyTrashed();
        }

        if ($request->filled('search')) {
            $search = trim((string) $request->input('search'));
            $query->where(function ($builder) use ($search) {
                $this->applyCaseInsensitiveSearch($builder, [
                    'import_number',
                    'supplier_name',
                    'notes',
                ], $search);

                $builder->orWhereHas('supplier', function ($supplierQuery) use ($search) {
                    $this->applyCaseInsensitiveSearch($supplierQuery, ['name'], $search);
                });

                $builder->orWhereHas('items', function ($itemQuery) use ($search) {
                    $this->applyCaseInsensitiveSearch($itemQuery, [
                        'product_name_snapshot',
                        'product_sku_snapshot',
                        'supplier_product_code_snapshot',
                    ], $search);

                    $itemQuery->orWhereHas('product', function ($productQuery) use ($search) {
                        $this->applyCaseInsensitiveSearch($productQuery, ['name', 'sku'], $search);
                    });
                });
            });
        }

        if ($request->filled('supplier_id')) {
            $query->where('supplier_id', (int) $request->input('supplier_id'));
        }

        if ($request->filled('inventory_import_status_id')) {
            $query->where('inventory_import_status_id', (int) $request->input('inventory_import_status_id'));
        }

        if ($request->filled('entry_mode')) {
            $query->where('entry_mode', (string) $request->input('entry_mode'));
        }

        if ($request->filled('has_invoice')) {
            $hasInvoice = (string) $request->input('has_invoice');
            if ($hasInvoice === 'with_invoice') {
                $query->where('has_purchase_invoice', true);
            } elseif ($hasInvoice === 'without_invoice') {
                $query->where('has_purchase_invoice', false);
            }
        }

        if ($request->filled('date_from')) {
            $query->whereDate('import_date', '>=', $request->input('date_from'));
        }

        if ($request->filled('date_to')) {
            $query->whereDate('import_date', '<=', $request->input('date_to'));
        }

        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);

        $this->applyMappedSort($query, $request, [
            'code' => 'import_number',
            'supplier' => 'supplier_name',
            'date' => 'import_date',
            'status' => 'inventory_import_status_id',
            'line_count' => 'items_count',
            'qty' => 'total_quantity',
            'amount' => 'total_amount',
            'note' => 'notes',
        ], 'date', ['id' => 'desc']);

        return response()->json(
            $query->paginate($perPage)
        );
    }

    public function storeImport(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $validated = $this->validatedImportPayload($request);

        $import = $this->inventoryService->createImport($validated, $accountId, auth()->id());

        return response()->json($import, 201);
    }

    public function showImport(int $id)
    {
        $import = InventoryImport::query()
            ->with([
                'supplier:id,name,phone,email,address',
                'statusConfig:id,code,name,color,affects_inventory',
                'items.product:id,account_id,sku,name,price,stock_quantity,inventory_unit_id,inventory_import_starred,warehouse_sequence,type',
                'items.product.unit:id,name',
                'items.product.storageLocation' => function ($builder) {
                    $builder
                        ->select(['id', 'account_id', 'product_id', 'warehouse_shelf_id', 'floor_number', 'position_note', 'updated_at'])
                        ->with([
                            'shelf:id,account_id,warehouse_id,name,code',
                            'shelf.warehouse:id,name,code',
                        ]);
                },
                'items.batch',
                'items.supplierPrice',
                'attachments',
                'invoiceAnalysisLogs',
                'creator:id,name',
            ])
            ->findOrFail($id);

        return response()->json($import);
    }

    public function importAttachments(int $id)
    {
        $import = InventoryImport::query()
            ->with([
                'supplier:id,name',
                'attachments' => function ($builder) {
                    $builder->latest('created_at')->latest('id');
                },
                'attachments.invoiceAnalysisLog:id,status,provider',
            ])
            ->withCount('attachments')
            ->findOrFail($id);

        return response()->json(
            $this->importAttachmentsPayload($import)
        );
    }

    public function storeImportAttachments(Request $request, int $id)
    {
        $import = InventoryImport::query()->findOrFail($id);
        $files = $this->validatedStoredImportAttachmentFiles($request);

        $attachments = collect($files)->map(function (array $file) use ($import) {
            return InventoryImportAttachment::query()->create([
                'account_id' => $import->account_id,
                'import_id' => $import->id,
                'invoice_analysis_log_id' => null,
                'source_type' => 'manual',
                'disk' => $file['disk'] ?? 'public',
                'file_path' => $file['file_path'],
                'original_name' => $file['original_name'] ?? basename((string) $file['file_path']),
                'mime_type' => $file['mime_type'] ?? null,
                'file_size' => $file['file_size'] ?? 0,
                'uploaded_by' => auth()->id(),
            ]);
        })->values();

        $attachments->load(['invoiceAnalysisLog:id,status,provider']);

        return response()->json([
            'message' => 'Đã thêm hóa đơn.',
            'attachments' => $attachments,
            'attachments_count' => $import->attachments()->count(),
        ], 201);
    }

    public function replaceImportAttachment(Request $request, int $id, int $attachmentId)
    {
        $import = InventoryImport::query()->findOrFail($id);
        $attachment = $import->attachments()->findOrFail($attachmentId);
        $file = $this->validatedStoredImportAttachmentFile($request);

        $attachment->forceFill([
            'invoice_analysis_log_id' => null,
            'source_type' => 'manual',
            'disk' => $file['disk'] ?? 'public',
            'file_path' => $file['file_path'],
            'original_name' => $file['original_name'] ?? basename((string) $file['file_path']),
            'mime_type' => $file['mime_type'] ?? null,
            'file_size' => $file['file_size'] ?? 0,
            'uploaded_by' => auth()->id(),
        ])->save();

        return response()->json([
            'message' => 'Đã thay hóa đơn.',
            'attachment' => $attachment->fresh(['invoiceAnalysisLog:id,status,provider']),
            'attachments_count' => $import->attachments()->count(),
        ]);
    }

    public function destroyImportAttachment(int $id, int $attachmentId)
    {
        $import = InventoryImport::query()->findOrFail($id);
        $attachment = $import->attachments()->findOrFail($attachmentId);
        $attachment->delete();

        return response()->json([
            'message' => 'Đã xóa hóa đơn.',
            'attachments_count' => $import->attachments()->count(),
        ]);
    }

    public function updateImport(Request $request, int $id)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $import = InventoryImport::query()->findOrFail($id);
        $validated = $this->validatedImportPayload($request);

        return response()->json(
            $this->inventoryService->updateImport($import, $validated, $accountId, auth()->id())
        );
    }

    public function destroyImport(int $id)
    {
        $import = InventoryImport::query()->findOrFail($id);
        $this->inventoryService->deleteImport($import);

        return response()->json(['message' => 'Đã xóa phiếu nhập.']);
    }

    public function restoreImport(int $id)
    {
        $import = InventoryImport::withTrashed()->findOrFail($id);

        return response()->json(
            $this->inventoryService->restoreImport($import)
        );
    }

    public function forceDeleteImport(int $id)
    {
        $import = InventoryImport::withTrashed()->findOrFail($id);
        $this->inventoryService->forceDeleteImport($import);

        return response()->json(['message' => 'Da xoa vinh vien phieu nhap.']);
    }

    public function bulkDestroyImports(Request $request)
    {
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer|distinct',
        ]);

        $ids = collect($validated['ids'])->map(fn ($id) => (int) $id)->unique()->values();
        $imports = InventoryImport::query()->whereIn('id', $ids)->get();

        if ($imports->count() !== $ids->count()) {
            return response()->json(['message' => 'Có phiếu nhập không tồn tại hoặc không còn khả dụng.'], 422);
        }

        DB::transaction(function () use ($imports) {
            foreach ($imports as $import) {
                $this->inventoryService->deleteImport($import);
            }
        });

        return response()->json([
            'message' => 'Đã xóa các phiếu nhập đã chọn.',
            'deleted_count' => $imports->count(),
        ]);
    }

    public function bulkRestoreImports(Request $request)
    {
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer|distinct',
        ]);

        $ids = collect($validated['ids'])->map(fn ($id) => (int) $id)->unique()->values();
        $imports = InventoryImport::withTrashed()->whereIn('id', $ids)->get();

        if ($imports->count() !== $ids->count()) {
            return response()->json(['message' => 'Co phieu nhap khong ton tai hoac khong con kha dung.'], 422);
        }

        foreach ($imports as $import) {
            if ($import->trashed()) {
                $this->inventoryService->restoreImport($import);
            }
        }

        return response()->json([
            'message' => 'Da khoi phuc cac phieu nhap da chon.',
            'restored_count' => $imports->count(),
        ]);
    }

    public function bulkForceDeleteImports(Request $request)
    {
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer|distinct',
        ]);

        $ids = collect($validated['ids'])->map(fn ($id) => (int) $id)->unique()->values();
        $imports = InventoryImport::withTrashed()->whereIn('id', $ids)->get();

        if ($imports->count() !== $ids->count()) {
            return response()->json(['message' => 'Co phieu nhap khong ton tai hoac khong con kha dung.'], 422);
        }

        foreach ($imports as $import) {
            $this->inventoryService->forceDeleteImport($import);
        }

        return response()->json([
            'message' => 'Da xoa vinh vien cac phieu nhap da chon.',
            'deleted_count' => $imports->count(),
        ]);
    }

    public function documents(Request $request, string $type)
    {
        $type = $this->normalizeDocumentType($type);
        $query = InventoryDocument::query()
            ->where('type', $type)
            ->with(['supplier:id,name', 'creator:id,name'])
            ->withCount('items');

        if ($type === 'adjustment') {
            $query->with([
                'items' => function ($itemQuery) {
                    $itemQuery
                        ->with('product:id,sku,name')
                        ->orderBy('id');
                },
                'parentDocument:id,document_number,type',
            ]);
        }

        if ($request->boolean('trash')) {
            $query->onlyTrashed();
        }

        if ($request->filled('search')) {
            $search = trim((string) $request->input('search'));
            $query->where(function ($builder) use ($search, $type) {
                $this->applyCaseInsensitiveSearch($builder, [
                    'document_number',
                    'notes',
                ], $search);

                $builder->orWhereHas('supplier', function ($supplierQuery) use ($search) {
                    $this->applyCaseInsensitiveSearch($supplierQuery, ['name'], $search);
                });

                $builder->orWhereHas('items', function ($itemQuery) use ($search) {
                    $this->applyCaseInsensitiveSearch($itemQuery, [
                        'product_name_snapshot',
                        'product_sku_snapshot',
                        'notes',
                    ], $search);

                    $itemQuery->orWhereHas('product', function ($productQuery) use ($search) {
                        $this->applyCaseInsensitiveSearch($productQuery, ['name', 'sku'], $search);
                    });
                });

                if ($type === 'adjustment') {
                    $builder->orWhereHas('parentDocument', function ($parentQuery) use ($search) {
                        $this->applyCaseInsensitiveSearch($parentQuery, ['document_number'], $search);
                    });
                }
            });
        }

        if ($request->filled('date_from')) {
            $query->whereDate('document_date', '>=', $request->input('date_from'));
        }

        if ($request->filled('date_to')) {
            $query->whereDate('document_date', '<=', $request->input('date_to'));
        }

        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);

        $this->applyMappedSort($query, $request, [
            'code' => 'document_number',
            'supplier' => 'supplier_id',
            'kind' => 'adjustment_kind',
            'source' => 'adjustment_source',
            'date' => 'document_date',
            'line_count' => 'items_count',
            'qty' => 'total_quantity',
            'amount' => 'total_amount',
            'note' => 'notes',
        ], 'date', ['id' => 'desc']);

        $paginated = $query->paginate($perPage);

        if ($type === 'adjustment') {
            $paginated->getCollection()->transform(function (InventoryDocument $document) {
                return $this->serializeAdjustmentDocumentListRow($document);
            });
        }

        return response()->json($paginated);
    }

    public function storeDocument(Request $request, string $type)
    {
        $type = $this->normalizeDocumentType($type);
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);

        $rules = [
            'document_date' => 'required|date',
            'notes' => 'nullable|string|max:5000',
            'supplier_id' => 'nullable|integer|exists:suppliers,id',
            'items' => 'required|array|min:1',
            'items.*.product_id' => 'required|integer|exists:products,id',
            'items.*.quantity' => 'required|numeric|min:0.001',
            'items.*.notes' => 'nullable|string|max:1000',
        ];

        if ($type === 'return') {
            $rules['items.*.unit_cost'] = 'nullable|numeric|min:0';
        }

        if ($type === 'export') {
            $rules['items.*.unit_price'] = 'nullable|numeric|min:0';
            $rules['items.*.allow_oversold'] = 'nullable|boolean';
        }

        if ($type === 'adjustment') {
            $rules['items.*.quantity'] = ['required', 'numeric', Rule::notIn([0])];
            $rules['items.*.stock_bucket'] = ['sometimes', Rule::in(['sellable', 'damaged'])];
            $rules['items.*.direction'] = ['sometimes', Rule::in(['in', 'out'])];
            $rules['items.*.unit_cost'] = 'nullable|numeric|min:0';
            $rules['items.*.allow_oversold'] = 'nullable|boolean';
        }

        if ($type === 'damaged') {
            $rules['items.*.stock_bucket'] = ['sometimes', Rule::in(['sellable', 'damaged'])];
        }

        $validated = $request->validate($rules);

        if ($type === 'adjustment') {
            $validated['adjustment_kind'] = InventoryDocument::ADJUSTMENT_KIND_STOCK;
            $validated['adjustment_source'] = InventoryDocument::ADJUSTMENT_SOURCE_MANUAL;
        }

        $document = $this->inventoryService->createDocument($type, $validated, $accountId, auth()->id());

        return response()->json($document, 201);
    }

    public function showDocument(string $type, int $id)
    {
        $type = $this->normalizeDocumentType($type);
        $document = InventoryDocument::query()
            ->where('type', $type)
            ->with([
                'supplier:id,name,phone,email',
                'items.product:id,sku,name',
                'items.allocations.batch',
                'creator:id,name',
            ])
            ->findOrFail($id);

        if ($type === 'return' && $this->orderInventorySlipService->isManagedReturnDocument($document)) {
            return response()->json(
                $this->orderInventorySlipService->serializeManagedReturnDocumentForInventory($document)
            );
        }

        return response()->json($document);
    }

    public function updateDocument(Request $request, string $type, int $id)
    {
        $type = $this->normalizeDocumentType($type);
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $document = InventoryDocument::query()
            ->where('type', $type)
            ->findOrFail($id);

        $rules = [
            'document_date' => 'required|date',
            'notes' => 'nullable|string|max:5000',
            'supplier_id' => 'nullable|integer|exists:suppliers,id',
            'items' => 'required|array|min:1',
            'items.*.product_id' => 'required|integer|exists:products,id',
            'items.*.quantity' => 'required|numeric|min:0.001',
            'items.*.notes' => 'nullable|string|max:1000',
        ];

        if ($type === 'return') {
            $rules['items.*.unit_cost'] = 'nullable|numeric|min:0';
        }

        if ($type === 'export') {
            $rules['items.*.unit_price'] = 'nullable|numeric|min:0';
            $rules['items.*.allow_oversold'] = 'nullable|boolean';
        }

        if ($type === 'adjustment') {
            $rules['items.*.quantity'] = ['required', 'numeric', Rule::notIn([0])];
            $rules['items.*.stock_bucket'] = ['sometimes', Rule::in(['sellable', 'damaged'])];
            $rules['items.*.direction'] = ['sometimes', Rule::in(['in', 'out'])];
            $rules['items.*.unit_cost'] = 'nullable|numeric|min:0';
            $rules['items.*.allow_oversold'] = 'nullable|boolean';
        }

        if ($type === 'damaged') {
            $rules['items.*.stock_bucket'] = ['sometimes', Rule::in(['sellable', 'damaged'])];
        }

        $validated = $request->validate($rules);

        if ($type === 'adjustment') {
            if ($this->normalizeAdjustmentKind($document->adjustment_kind ?? null) === InventoryDocument::ADJUSTMENT_KIND_EXPORT) {
                throw ValidationException::withMessages([
                    'document' => ['Phiếu điều chỉnh phiếu xuất được tạo tự động. Hãy cập nhật từ phiếu hoàn nguồn.'],
                ]);
            }

            $validated['adjustment_kind'] = $this->normalizeAdjustmentKind($document->adjustment_kind ?? null);
            $validated['adjustment_source'] = $document->adjustment_source ?: InventoryDocument::ADJUSTMENT_SOURCE_MANUAL;
        }

        if ($type === 'return' && $this->orderInventorySlipService->isManagedReturnDocument($document)) {
            return response()->json(
                $this->orderInventorySlipService->updateManagedReturnDocument($document, $validated, auth()->id())
            );
        }

        return response()->json(
            $this->inventoryService->updateDocument($document, $type, $validated, $accountId, auth()->id())
        );
    }

    public function destroyDocument(string $type, int $id)
    {
        $type = $this->normalizeDocumentType($type);
        $document = InventoryDocument::query()
            ->where('type', $type)
            ->findOrFail($id);

        $managedRoot = $this->orderInventorySlipService->resolveManagedReturnRootDocument($document);
        if ($managedRoot) {
            $this->orderInventorySlipService->deleteManagedReturnDocument($managedRoot);

            return response()->json(['message' => 'Đã xóa phiếu kho.']);
        }

        $this->inventoryService->deleteDocument($document);

        return response()->json(['message' => 'Đã xóa phiếu kho.']);
    }

    public function restoreDocument(string $type, int $id)
    {
        $type = $this->normalizeDocumentType($type);
        $document = InventoryDocument::withTrashed()
            ->where('type', $type)
            ->findOrFail($id);

        $managedRoot = $this->orderInventorySlipService->resolveManagedReturnRootDocument($document, true);
        if ($managedRoot) {
            return response()->json(
                $this->orderInventorySlipService->restoreManagedReturnDocument($managedRoot)
            );
        }

        return response()->json(
            $this->inventoryService->restoreDocument($document)
        );
    }

    public function forceDeleteDocument(string $type, int $id)
    {
        $type = $this->normalizeDocumentType($type);
        $document = InventoryDocument::withTrashed()
            ->where('type', $type)
            ->findOrFail($id);

        $managedRoot = $this->orderInventorySlipService->resolveManagedReturnRootDocument($document, true);
        if ($managedRoot) {
            $this->orderInventorySlipService->forceDeleteManagedReturnDocument($managedRoot);

            return response()->json(['message' => 'Da xoa vinh vien phieu kho.']);
        }

        $this->inventoryService->forceDeleteDocument($document);

        return response()->json(['message' => 'Da xoa vinh vien phieu kho.']);
    }

    public function bulkDestroyDocuments(Request $request, string $type)
    {
        $type = $this->normalizeDocumentType($type);
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer|distinct',
        ]);

        $ids = collect($validated['ids'])->map(fn ($id) => (int) $id)->unique()->values();
        $documents = InventoryDocument::query()
            ->where('type', $type)
            ->whereIn('id', $ids)
            ->get();

        if ($documents->count() !== $ids->count()) {
            return response()->json(['message' => 'Có phiếu kho không tồn tại hoặc không đúng loại.'], 422);
        }

        $processedManagedRoots = [];
        foreach ($documents as $document) {
            $managedRoot = $this->orderInventorySlipService->resolveManagedReturnRootDocument($document);
            if ($managedRoot) {
                $managedRootId = (int) $managedRoot->id;
                if (isset($processedManagedRoots[$managedRootId])) {
                    continue;
                }

                $this->orderInventorySlipService->deleteManagedReturnDocument($managedRoot);
                $processedManagedRoots[$managedRootId] = true;
                continue;
            }

            $this->inventoryService->deleteDocument($document);
        }

        return response()->json([
            'message' => 'Đã xóa các phiếu kho đã chọn.',
            'deleted_count' => $documents->count(),
        ]);
    }

    public function bulkRestoreDocuments(Request $request, string $type)
    {
        $type = $this->normalizeDocumentType($type);
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer|distinct',
        ]);

        $ids = collect($validated['ids'])->map(fn ($id) => (int) $id)->unique()->values();
        $documents = InventoryDocument::withTrashed()
            ->where('type', $type)
            ->whereIn('id', $ids)
            ->get();

        if ($documents->count() !== $ids->count()) {
            return response()->json(['message' => 'Co phieu kho khong ton tai hoac khong dung loai.'], 422);
        }

        $processedManagedRoots = [];
        foreach ($documents as $document) {
            $managedRoot = $this->orderInventorySlipService->resolveManagedReturnRootDocument($document, true);
            if ($managedRoot) {
                $managedRootId = (int) $managedRoot->id;
                if (isset($processedManagedRoots[$managedRootId])) {
                    continue;
                }

                $this->orderInventorySlipService->restoreManagedReturnDocument($managedRoot);
                $processedManagedRoots[$managedRootId] = true;
                continue;
            }

            if ($document->trashed()) {
                $this->inventoryService->restoreDocument($document);
            }
        }

        return response()->json([
            'message' => 'Da khoi phuc cac phieu kho da chon.',
            'restored_count' => $documents->count(),
        ]);
    }

    public function bulkForceDeleteDocuments(Request $request, string $type)
    {
        $type = $this->normalizeDocumentType($type);
        $validated = $request->validate([
            'ids' => 'required|array|min:1',
            'ids.*' => 'integer|distinct',
        ]);

        $ids = collect($validated['ids'])->map(fn ($id) => (int) $id)->unique()->values();
        $documents = InventoryDocument::withTrashed()
            ->where('type', $type)
            ->whereIn('id', $ids)
            ->get();

        if ($documents->count() !== $ids->count()) {
            return response()->json(['message' => 'Co phieu kho khong ton tai hoac khong dung loai.'], 422);
        }

        $processedManagedRoots = [];
        foreach ($documents as $document) {
            $managedRoot = $this->orderInventorySlipService->resolveManagedReturnRootDocument($document, true);
            if ($managedRoot) {
                $managedRootId = (int) $managedRoot->id;
                if (isset($processedManagedRoots[$managedRootId])) {
                    continue;
                }

                $this->orderInventorySlipService->forceDeleteManagedReturnDocument($managedRoot);
                $processedManagedRoots[$managedRootId] = true;
                continue;
            }

            $this->inventoryService->forceDeleteDocument($document);
        }

        return response()->json([
            'message' => 'Da xoa vinh vien cac phieu kho da chon.',
            'deleted_count' => $documents->count(),
        ]);
    }

    public function trashedSlips(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $orderAccountIds = $this->inventoryOrderAccountIds($request);
        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);
        $search = trim((string) $request->input('search', ''));

        $importsQuery = InventoryImport::onlyTrashed()
            ->where('imports.account_id', $accountId)
            ->leftJoin('suppliers', 'suppliers.id', '=', 'imports.supplier_id')
            ->selectRaw("
                'imports' as section_key,
                'import' as slip_type_key,
                'Phieu nhap' as slip_type_label,
                imports.id as id,
                imports.import_number as code,
                COALESCE(suppliers.name, imports.supplier_name, '') as party_name,
                '' as secondary_name,
                imports.total_quantity as total_quantity,
                imports.total_amount as total_amount,
                imports.notes as notes,
                imports.deleted_at as deleted_at
            ");

        $documentsQuery = InventoryDocument::onlyTrashed()
            ->where('inventory_documents.account_id', $accountId)
            ->whereIn('inventory_documents.type', ['export', 'return', 'damaged', 'adjustment'])
            ->where(function ($builder) {
                $builder
                    ->where('inventory_documents.type', '!=', 'adjustment')
                    ->orWhereNull('inventory_documents.parent_document_id');
            })
            ->leftJoin('suppliers', 'suppliers.id', '=', 'inventory_documents.supplier_id')
            ->selectRaw("
                CASE inventory_documents.type
                    WHEN 'export' THEN 'exports'
                    WHEN 'return' THEN 'returns'
                    WHEN 'damaged' THEN 'damaged'
                    ELSE 'adjustments'
                END as section_key,
                inventory_documents.type as slip_type_key,
                CASE inventory_documents.type
                    WHEN 'export' THEN 'Phieu xuat'
                    WHEN 'return' THEN 'Phieu hoan'
                    WHEN 'damaged' THEN 'Phieu hong'
                    ELSE 'Phieu dieu chinh'
                END as slip_type_label,
                inventory_documents.id as id,
                inventory_documents.document_number as code,
                COALESCE(suppliers.name, '') as party_name,
                '' as secondary_name,
                inventory_documents.total_quantity as total_quantity,
                inventory_documents.total_amount as total_amount,
                inventory_documents.notes as notes,
                inventory_documents.deleted_at as deleted_at
            ");

        $exportTotals = OrderItem::query()
            ->selectRaw('order_id, COALESCE(SUM(quantity), 0) as total_quantity')
            ->groupBy('order_id');

        $exportsQuery = Order::onlyTrashed()
            ->when(!empty($orderAccountIds), fn ($query) => $query->whereIn('orders.account_id', $orderAccountIds))
            ->where('orders.type', 'inventory_export')
            ->leftJoinSub($exportTotals, 'order_item_totals', function ($join) {
                $join->on('order_item_totals.order_id', '=', 'orders.id');
            })
            ->selectRaw("
                'exports' as section_key,
                'export' as slip_type_key,
                'Phieu xuat' as slip_type_label,
                orders.id as id,
                orders.order_number as code,
                COALESCE(orders.customer_name, '') as party_name,
                COALESCE(orders.shipping_tracking_code, '') as secondary_name,
                COALESCE(order_item_totals.total_quantity, 0) as total_quantity,
                orders.total_price as total_amount,
                orders.notes as notes,
                orders.deleted_at as deleted_at
            ");

        $trashQuery = DB::query()->fromSub(
            $importsQuery
                ->unionAll($documentsQuery)
                ->unionAll($exportsQuery),
            'inventory_slip_trash'
        );

        if ($search !== '') {
            $needle = '%' . mb_strtolower($search) . '%';
            $trashQuery->where(function ($builder) use ($needle) {
                $builder
                    ->whereRaw('LOWER(code) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(party_name) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(secondary_name) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(notes) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(slip_type_label) LIKE ?', [$needle]);
            });
        }

        if ($request->filled('date_from')) {
            $trashQuery->whereDate('deleted_at', '>=', $request->input('date_from'));
        }

        if ($request->filled('date_to')) {
            $trashQuery->whereDate('deleted_at', '<=', $request->input('date_to'));
        }

        $sortMap = [
            'type' => 'slip_type_label',
            'code' => 'code',
            'party' => 'party_name',
            'date' => 'deleted_at',
            'qty' => 'total_quantity',
            'amount' => 'total_amount',
            'note' => 'notes',
        ];

        $sortBy = $sortMap[(string) $request->input('sort_by', '')] ?? 'deleted_at';
        $sortOrder = strtolower((string) $request->input('sort_order', 'desc')) === 'asc' ? 'asc' : 'desc';

        $trashQuery
            ->orderBy($sortBy, $sortOrder)
            ->orderBy('id', $sortOrder === 'asc' ? 'asc' : 'desc');

        return response()->json(
            $trashQuery->paginate($perPage)
        );
    }

    public function batches(Request $request)
    {
        $query = InventoryBatch::query()
            ->select('inventory_batches.*')
            ->leftJoin('products', 'products.id', '=', 'inventory_batches.product_id')
            ->where(function ($builder) {
                $builder
                    ->whereNull('inventory_batches.source_type')
                    ->orWhere('inventory_batches.source_type', '!=', 'oversold_reserve');
            })
            ->with([
                'product:id,sku,name,price,expected_cost,cost_price,stock_quantity,damaged_quantity',
                'import:id,import_number,supplier_name,import_date',
            ]);

        if ($request->boolean('remaining_only', true)) {
            $query->where('remaining_quantity', '>', 0);
        }

        if ($request->filled('product_id')) {
            $query->where('product_id', (int) $request->input('product_id'));
        }

        if ($request->filled('search')) {
            $search = trim((string) $request->input('search'));
            $query->where(function ($builder) use ($search) {
                $builder
                    ->where('batch_number', 'like', '%' . $search . '%')
                    ->orWhereHas('product', function ($productQuery) use ($search) {
                        $productQuery
                            ->where('sku', 'like', '%' . $search . '%')
                            ->orWhere('name', 'like', '%' . $search . '%');
                    });
            });
        }

        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);
        $this->applyMappedSort($query, $request, [
            'code' => 'inventory_batches.batch_number',
            'product' => 'products.name',
            'date' => 'inventory_batches.received_at',
            'qty' => 'inventory_batches.quantity',
            'remaining' => 'inventory_batches.remaining_quantity',
            'amount' => 'inventory_batches.unit_cost',
            'source' => 'inventory_batches.source_type',
        ], 'date', ['inventory_batches.id' => 'asc']);
        $paginated = $query->paginate($perPage);

        $paginated->getCollection()->transform(function (InventoryBatch $batch) {
            $meta = is_array($batch->meta) ? $batch->meta : [];

            return [
                'id' => $batch->id,
                'batch_number' => $batch->batch_number,
                'received_at' => $batch->received_at,
                'quantity' => InventoryQuantity::normalize($batch->quantity),
                'remaining_quantity' => InventoryQuantity::normalize($batch->remaining_quantity),
                'unit_cost' => (float) $batch->unit_cost,
                'status' => $batch->status,
                'source_type' => $batch->source_type,
                'source_label' => $batch->import?->import_number ?? ($meta['source_label'] ?? '-'),
                'source_name' => $batch->import ? 'Phiếu nhập' : ($meta['source_name'] ?? 'Phiếu kho'),
                'product' => $batch->product,
                'import' => $batch->import,
            ];
        });

        return response()->json($paginated);
    }

    public function exports(Request $request)
    {
        $orders = $this->buildExportSlipOrdersQuery($request, true)->get();
        $exportOverviewMap = $this->orderInventorySlipService->buildExportOverviewMap($orders);
        $rows = $orders
            ->map(function (Order $order) use ($exportOverviewMap) {
                return $this->transformExportOrderRow(
                    $order,
                    $exportOverviewMap[(int) $order->id] ?? []
                );
            })
            ->filter(fn (array $row) => (int) ($row['export_slip_count'] ?? 0) > 0)
            ->values();

        $rows = $this->filterExportRows($rows, $request);
        $rows = $this->sortExportRows($rows, $request);

        $perPage = min(max((int) $request->input('per_page', 20), 20), 500);

        $page = max((int) $request->input('page', 1), 1);

        $paginated = new LengthAwarePaginator(
            $rows->forPage($page, $perPage)->values(),
            $rows->count(),
            $perPage,
            $page,
            [
                'path' => $request->url(),
                'query' => $request->query(),
            ]
        );

        /*
            $isManualExport = $order->type === 'inventory_export';

            return [
                'id' => $order->id,
                'order_number' => $order->order_number,
                'customer_name' => $order->customer_name,
                'customer_phone' => $order->customer_phone,
                'shipping_address' => $order->shipping_address,
                'status' => $order->status,
                'source' => $order->source,
                'type' => $order->type,
                'notes' => $order->notes,
                'shipping_carrier_name' => $order->shipping_carrier_name,
                'shipping_tracking_code' => $order->shipping_tracking_code,
                'shipping_dispatched_at' => $order->shipping_dispatched_at,
                'created_at' => $order->created_at,
                'exported_at' => $order->exported_at,
                'items_count' => (int) $order->items_count,
                'total_quantity' => (float) ($order->total_quantity ?? 0),
                'export_kind' => $isManualExport ? 'manual' : 'dispatch_auto',
                'export_kind_label' => $isManualExport ? 'Phiếu tạo tay' : 'Tự tạo từ vận chuyển',
                'can_delete' => $isManualExport,
            ];
        */

        return response()->json($paginated);
    }

    private function buildExportSlipOrdersQuery(Request $request, bool $includeListFilters): Builder
    {
        $query = Order::query()
            ->select([
                'id',
                'order_number',
                'customer_name',
                'customer_phone',
                'shipping_address',
                'status',
                'source',
                'type',
                'notes',
                'account_id',
                'shipping_carrier_name',
                'shipping_tracking_code',
                'shipping_dispatched_at',
                'created_at',
            ])
            ->with([
                'items:id,order_id,product_id,actual_product_id,product_name_snapshot,actual_product_name_snapshot,product_sku_snapshot,actual_product_sku_snapshot,quantity,price,cost_total,cost_price',
            ]);

        $this->orderInventorySlipService->applyExportSlipStateFilter($query, 'created');

        $orderAccountIds = $this->inventoryOrderAccountIds($request);
        if (!empty($orderAccountIds)) {
            $query->whereIn('orders.account_id', $orderAccountIds);
        }

        $query->where(function ($builder) {
            $builder
                ->where('orders.order_kind', Order::KIND_OFFICIAL)
                ->orWhereNull('orders.order_kind')
                ->orWhere('orders.order_kind', '');
        });

        $this->applyExportInvalidStatusFilter($query, 'orders.status');

        if ($includeListFilters && $request->filled('status')) {
            $query->where('status', $request->input('status'));
        }

        return $query;
    }

    private function exportSlipProductTotalsForRequest(Request $request, $productIds = []): array
    {
        $ids = collect($productIds)
            ->map(fn ($id) => (int) $id)
            ->filter()
            ->unique()
            ->values()
            ->all();

        $query = $this->buildExportSlipOrdersQuery($request, false);

        if (!empty($ids)) {
            $query->whereHas('items', function (Builder $itemQuery) use ($ids) {
                $itemQuery->whereIn(DB::raw('COALESCE(order_items.actual_product_id, order_items.product_id)'), $ids);
            });
        }

        $totals = $this->orderInventorySlipService->buildExportProductTotalsMap($query->get());

        if (empty($ids)) {
            return $totals;
        }

        return collect($totals)
            ->only($ids)
            ->all();
    }

    private function applyExportSlipTotalsToInventoryProduct(Product $product, array $exportSlipProductTotals): void
    {
        $slipTotalExported = InventoryQuantity::normalize($exportSlipProductTotals[(int) $product->id] ?? 0);
        $totalExported = max(InventoryQuantity::normalize($product->total_exported ?? 0), $slipTotalExported);
        $totalImported = InventoryQuantity::normalize($product->total_imported ?? 0);
        $totalReturned = InventoryQuantity::normalize($product->total_returned ?? 0);
        $totalDamaged = InventoryQuantity::normalize($product->total_damaged ?? 0);
        $totalAdjusted = InventoryQuantity::normalize($product->total_adjusted ?? 0);
        $pendingExportQuantity = InventoryQuantity::normalize($product->pending_export_quantity ?? 0);
        $displayCost = round((float) ($product->display_cost ?? $product->cost_price ?? $product->expected_cost ?? 0), 2);
        $computedStock = InventoryQuantity::normalize(
            $totalImported - $totalExported + $totalReturned - $totalDamaged + $totalAdjusted
        );
        $actualStock = InventoryQuantity::normalize($computedStock - $pendingExportQuantity);

        $product->setAttribute('total_exported', $totalExported);
        $product->setAttribute('computed_stock', $computedStock);
        $product->setAttribute('actual_stock', $actualStock);
        $product->setAttribute('inventory_value', round(max($actualStock, 0) * $displayCost, 2));
        $product->setAttribute('inventory_value_with_negative', round($actualStock * $displayCost, 2));
    }

    private function transformExportOrderRow(Order $order, array $overview = []): array
    {
        $kindMeta = $this->resolveExportKindMeta((string) ($overview['source_kind'] ?? ''), $order);
        $trackingCode = trim((string) ($overview['tracking_number'] ?? $order->shipping_tracking_code));
        $carrierName = trim((string) ($overview['carrier_name'] ?? $order->shipping_carrier_name));
        $exportedAt = $overview['exported_at']
            ?? optional($order->shipping_dispatched_at ?: $order->created_at)?->toISOString();

        return [
            'id' => (int) $order->id,
            'code' => trim((string) ($overview['display_code'] ?? $order->order_number)),
            'order_number' => $order->order_number,
            'customer_name' => $order->customer_name,
            'customer_phone' => $order->customer_phone,
            'shipping_address' => $order->shipping_address,
            'status' => $order->status,
            'source' => $order->source,
            'type' => $order->type,
            'notes' => $overview['primary_notes'] ?? $order->notes,
            'shipping_carrier_name' => $carrierName !== '' ? $carrierName : null,
            'shipping_tracking_code' => $trackingCode !== '' ? $trackingCode : null,
            'shipping_dispatched_at' => $exportedAt,
            'created_at' => optional($order->created_at)?->toISOString(),
            'exported_at' => $exportedAt,
            'items_count' => (int) ($overview['line_count'] ?? $order->items->count()),
            'total_quantity' => (float) ($overview['exported_quantity'] ?? $order->items->sum('quantity')),
            'export_slip_count' => (int) ($overview['export_slip_count'] ?? 0),
            'export_kind' => $kindMeta['key'],
            'export_kind_label' => $kindMeta['label'],
            'export_kind_description' => $kindMeta['description'],
            'export_kind_color' => $kindMeta['color'],
            'status_pill_label' => $kindMeta['status_label'],
            'tracking_helper' => $kindMeta['tracking_helper'],
            'can_delete' => $kindMeta['can_delete'],
            '_search' => implode("\n", array_filter([
                $overview['display_code'] ?? null,
                $order->order_number,
                $order->customer_name,
                $order->customer_phone,
                $order->shipping_address,
                $trackingCode,
                $carrierName,
                $order->notes,
                $overview['primary_notes'] ?? null,
                ...$order->items->flatMap(fn ($item) => [
                    $item->product_name_snapshot,
                    $item->product_sku_snapshot,
                ])->filter()->values()->all(),
            ])),
        ];
    }

    private function resolveExportKindMeta(string $sourceKind, Order $order): array
    {
        return match ($sourceKind) {
            'legacy_manual_export' => [
                'key' => 'manual',
                'label' => 'Phiếu tạo tay',
                'description' => 'Phiếu xuất nội bộ',
                'color' => '#7C3AED',
                'status_label' => 'Phiếu nội bộ',
                'tracking_helper' => 'Phiếu tạo tay không cần vận đơn',
                'can_delete' => true,
            ],
            'document' => [
                'key' => 'document',
                'label' => 'Phiếu theo đơn',
                'description' => 'Phiếu xuất tạo trong chi tiết đơn',
                'color' => '#1D4ED8',
                'status_label' => 'Phiếu theo đơn',
                'tracking_helper' => 'Phiếu theo đơn không bắt buộc vận đơn',
                'can_delete' => false,
            ],
            default => [
                'key' => 'dispatch_auto',
                'label' => 'Tự tạo từ vận chuyển',
                'description' => 'Từ đơn hàng đã gửi vận chuyển',
                'color' => '#0F766E',
                'status_label' => 'Đã gửi vận chuyển',
                'tracking_helper' => 'Phiếu tự động từ vận chuyển',
                'can_delete' => (string) $order->type === 'inventory_export',
            ],
        };
    }

    private function filterExportRows(Collection $rows, Request $request): Collection
    {
        if ($request->filled('search')) {
            $needle = Str::lower(trim((string) $request->input('search')));

            $rows = $rows->filter(function (array $row) use ($needle) {
                return $needle === ''
                    || Str::contains(Str::lower((string) ($row['_search'] ?? '')), $needle);
            })->values();
        }

        if ($request->filled('date_from')) {
            $from = Carbon::parse((string) $request->input('date_from'))->startOfDay();
            $rows = $rows->filter(function (array $row) use ($from) {
                $exportedAt = $this->exportRowDate($row);

                return $exportedAt ? $exportedAt->greaterThanOrEqualTo($from) : false;
            })->values();
        }

        if ($request->filled('date_to')) {
            $to = Carbon::parse((string) $request->input('date_to'))->endOfDay();
            $rows = $rows->filter(function (array $row) use ($to) {
                $exportedAt = $this->exportRowDate($row);

                return $exportedAt ? $exportedAt->lessThanOrEqualTo($to) : false;
            })->values();
        }

        if ($request->filled('export_kind')) {
            $exportKind = trim((string) $request->input('export_kind'));

            $rows = $rows->filter(function (array $row) use ($exportKind) {
                $rowKind = (string) ($row['export_kind'] ?? '');

                return match ($exportKind) {
                    'automatic', 'auto' => in_array($rowKind, ['dispatch_auto', 'document'], true),
                    default => $rowKind === $exportKind,
                };
            })->values();
        }

        return $rows->map(function (array $row) {
            unset($row['_search']);

            return $row;
        })->values();
    }

    private function sortExportRows(Collection $rows, Request $request): Collection
    {
        $direction = strtolower((string) $request->input('sort_order', 'desc')) === 'asc' ? 'asc' : 'desc';
        $sortKey = (string) $request->input('sort_by', 'date');
        $sortMap = [
            'code' => 'code',
            'source' => 'export_kind_label',
            'customer' => 'customer_name',
            'tracking' => 'shipping_tracking_code',
            'date' => 'exported_at',
            'line_count' => 'items_count',
            'qty' => 'total_quantity',
            'status' => 'status',
        ];
        $field = $sortMap[$sortKey] ?? 'exported_at';

        $sorted = $rows->sortBy(function (array $row) use ($field) {
            if ($field === 'exported_at') {
                return $this->exportRowDate($row)?->timestamp ?? 0;
            }

            $value = $row[$field] ?? null;

            return is_string($value) ? Str::lower($value) : $value;
        }, SORT_NATURAL, $direction === 'desc')->values();

        return $sorted->values();
    }

    private function exportRowDate(array $row): ?Carbon
    {
        $value = trim((string) ($row['exported_at'] ?? $row['shipping_dispatched_at'] ?? $row['created_at'] ?? ''));

        if ($value === '') {
            return null;
        }

        return Carbon::parse($value);
    }

    public function showExport(int $id)
    {
        $query = Order::query()
            ->with([
                'items.product:id,sku,name',
                'items.batchAllocations.batch',
                'customer:id,name,phone',
                'attributeValues.attribute:id,name,code',
            ]);

        $this->orderInventorySlipService->applyExportSlipStateFilter($query, 'created');

        $order = $query->findOrFail($id);

        return response()->json($order);
    }

    private function exportInvoiceMetaPayload(Order $order): array
    {
        $attributes = $order->attributeValues
            ->filter(fn ($value) => $value->attribute?->code)
            ->mapWithKeys(fn ($value) => [$value->attribute->code => $value->value]);

        return [
            'sale_channel' => $attributes->get('sale_channel') ?: $order->source ?: 'online',
            'invoice_requested' => $this->normalizeExportBooleanAttribute($attributes->get('invoice_requested'), true),
            'invoice_mode' => $attributes->get('invoice_mode') ?: 'standard',
            'invoice_buyer_type' => $attributes->get('invoice_buyer_type') ?: 'individual',
            'invoice_buyer_name' => $attributes->get('invoice_buyer_name') ?: $order->customer_name,
            'invoice_company_name' => $attributes->get('invoice_company_name') ?: null,
            'invoice_tax_code' => $attributes->get('invoice_tax_code') ?: null,
            'invoice_email' => $attributes->get('invoice_email') ?: $order->customer_email,
            'invoice_address' => $attributes->get('invoice_address') ?: $order->shipping_address,
            'payment_method' => $attributes->get('payment_method') ?: null,
            'tax_rate' => $attributes->get('tax_rate') ?: '10',
            'storefront_reference' => $attributes->get('storefront_reference') ?: null,
        ];
    }

    private function normalizeExportBooleanAttribute($value, bool $default = false): bool
    {
        if ($value === null || $value === '') {
            return $default;
        }

        if (is_bool($value)) {
            return $value;
        }

        $normalized = strtolower(trim((string) $value));

        return in_array($normalized, ['1', 'true', 'yes', 'y', 'on'], true);
    }

    private function sortDirection(Request $request): string
    {
        return strtolower((string) $request->input('sort_order', 'desc')) === 'asc' ? 'asc' : 'desc';
    }

    private function applyMappedSort($query, Request $request, array $sortMap, string $defaultSortKey, array $secondaryOrders = []): void
    {
        $sortKey = (string) $request->input('sort_by', $defaultSortKey);
        $direction = $this->sortDirection($request);
        $sortValue = $sortMap[$sortKey] ?? $sortMap[$defaultSortKey] ?? $defaultSortKey;

        if (is_array($sortValue) && isset($sortValue['raw'])) {
            $query->orderByRaw($sortValue['raw'] . ' ' . $direction);
        } else {
            $query->orderBy($sortValue, $direction);
        }

        foreach ($secondaryOrders as $column => $order) {
            $query->orderBy($column, $order);
        }
    }

    private function applyCaseInsensitiveSearch(Builder $query, array $columns, string $search): void
    {
        $search = trim($search);
        if ($search === '' || empty($columns)) {
            return;
        }

        $escapedSearch = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search);
        $like = '%' . $escapedSearch . '%';

        foreach (array_values($columns) as $index => $column) {
            $method = $index === 0 ? 'whereRaw' : 'orWhereRaw';
            $query->{$method}(
                "LOWER(COALESCE({$column}, '')) LIKE LOWER(?) ESCAPE '\\'",
                [$like]
            );
        }
    }

    private function normalizeDocumentType(string $type): string
    {
        return match ($type) {
            'export', 'exports' => 'export',
            'return', 'returns' => 'return',
            'damaged', 'damage' => 'damaged',
            'adjustment', 'adjustments' => 'adjustment',
            default => abort(404),
        };
    }

    private function applySupplierMembershipFilter($query, int $supplierId): void
    {
        $query->where(function ($builder) use ($supplierId) {
            $builder
                ->whereHas('suppliers', function ($supplierQuery) use ($supplierId) {
                    $supplierQuery->where('suppliers.id', $supplierId);
                })
                ->orWhere('products.supplier_id', $supplierId)
                ->orWhereHas('supplierPrices', function ($priceQuery) use ($supplierId) {
                    $priceQuery->where('supplier_id', $supplierId);
                });
        });
    }

    private function applySupplierMembershipFilterByIds($query, array $supplierIds): void
    {
        $normalizedSupplierIds = collect($supplierIds)
            ->map(fn ($supplierId) => (int) $supplierId)
            ->filter()
            ->unique()
            ->values()
            ->all();

        if (empty($normalizedSupplierIds)) {
            return;
        }

        $query->where(function ($builder) use ($normalizedSupplierIds) {
            $builder
                ->whereHas('suppliers', function ($supplierQuery) use ($normalizedSupplierIds) {
                    $supplierQuery->whereIn('suppliers.id', $normalizedSupplierIds);
                })
                ->orWhereIn('products.supplier_id', $normalizedSupplierIds)
                ->orWhereHas('supplierPrices', function ($priceQuery) use ($normalizedSupplierIds) {
                    $priceQuery->whereIn('supplier_id', $normalizedSupplierIds);
                });
        });
    }

    private function normalizedSupplierIdsFromRequest(Request $request): array
    {
        $rawSupplierIds = $request->input('supplier_ids', []);

        if (is_string($rawSupplierIds)) {
            $rawSupplierIds = explode(',', $rawSupplierIds);
        }

        return collect(is_array($rawSupplierIds) ? $rawSupplierIds : [])
            ->map(fn ($supplierId) => (int) $supplierId)
            ->filter()
            ->unique()
            ->values()
            ->all();
    }

    private function applyInventorySupplierScopeFilter(Builder $query, int $supplierId): void
    {
        $query->where(function (Builder $builder) use ($supplierId) {
            $this->applySupplierMembershipFilter($builder, $supplierId);

            $builder
                ->orWhereHas('variations', function (Builder $variationQuery) use ($supplierId) {
                    $this->applySupplierMembershipFilter($variationQuery, $supplierId);
                })
                ->orWhereHas('parentConfigurable', function (Builder $parentQuery) use ($supplierId) {
                    $this->applySupplierMembershipFilter($parentQuery, $supplierId);
                });
        });
    }

    private function applyInventoryProductSearch(Builder $query, string $rawSearch, ?int $supplierIdForCodeSearch = null): void
    {
        $rawSearch = trim($rawSearch);
        if ($rawSearch === '') {
            return;
        }

        $exactSkuCandidates = collect([
            $rawSearch,
            $this->productSkuService->normalize($rawSearch),
        ])
            ->filter(fn ($sku) => is_string($sku) && trim($sku) !== '')
            ->map(fn ($sku) => trim($sku))
            ->unique(fn ($sku) => Str::lower($sku))
            ->values()
            ->all();

        if (!empty($exactSkuCandidates)) {
            $applyExactSkuFilter = static function (Builder $builder) use ($exactSkuCandidates): void {
                $builder->where(function (Builder $exactQuery) use ($exactSkuCandidates) {
                    foreach ($exactSkuCandidates as $index => $sku) {
                        $method = $index === 0 ? 'whereRaw' : 'orWhereRaw';
                        $exactQuery->{$method}(
                            "LOWER(BTRIM(COALESCE(products.sku, ''))) = LOWER(BTRIM(?))",
                            [$sku]
                        );
                    }
                });
            };

            $exactSkuQuery = clone $query;
            $applyExactSkuFilter($exactSkuQuery);

            if ($exactSkuQuery->exists()) {
                $query->selectRaw('2000 AS search_score');
                $applyExactSkuFilter($query);

                return;
            }
        }

        $normalizedSearch = Str::of($rawSearch)
            ->lower()
            ->ascii()
            ->replaceMatches('/[^a-z0-9\s]+/', ' ')
            ->squish()
            ->toString();

        $strictTokens = collect(preg_split('/\s+/', $normalizedSearch, -1, PREG_SPLIT_NO_EMPTY))
            ->map(fn ($token) => trim($token))
            ->filter(fn ($token) => mb_strlen($token) >= 2)
            ->unique()
            ->take(6)
            ->values()
            ->all();

        $escapeLike = static fn ($value) => str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $value);
        $nameExpr = "immutable_unaccent(COALESCE(products.name, ''))";
        $skuExpr = "immutable_unaccent(COALESCE(products.sku, ''))";
        $keywordExpr = "immutable_unaccent(COALESCE(products.meta_keywords, ''))";
        $compactSkuExpr = "immutable_unaccent(REGEXP_REPLACE(COALESCE(products.sku, ''), '[^a-zA-Z0-9]', '', 'g'))";
        $phraseLike = '%' . $escapeLike($rawSearch) . '%';
        $prefixLike = $escapeLike($rawSearch) . '%';
        $compactSearch = preg_replace('/[^a-z0-9]+/', '', $normalizedSearch);
        $compactPhraseLike = $compactSearch !== '' ? '%' . $escapeLike($compactSearch) . '%' : null;
        $compactPrefixLike = $compactSearch !== '' ? $escapeLike($compactSearch) . '%' : null;
        $focusedNamePrefix = $this->focusedInventoryProductNamePrefix($normalizedSearch);
        $focusedNamePrefixLike = $focusedNamePrefix !== null ? $escapeLike($focusedNamePrefix) . '%' : null;
        $normalizedNamePrefixExpr = $this->normalizedInventoryProductNamePrefixExpression();
        $strictTokenMatchParts = [];
        $strictTokenMatchBindings = [];

        foreach ($strictTokens as $token) {
            $tokenLike = '%' . $escapeLike($token) . '%';
            $compactToken = preg_replace('/[^a-z0-9]+/', '', $token);
            $compactTokenLike = '%' . $escapeLike($compactToken) . '%';
            $strictTokenMatchParts[] = "CASE WHEN ({$nameExpr} ILIKE immutable_unaccent(?) OR {$skuExpr} ILIKE immutable_unaccent(?) OR {$keywordExpr} ILIKE immutable_unaccent(?) OR {$compactSkuExpr} ILIKE immutable_unaccent(?)) THEN 1 ELSE 0 END";
            array_push($strictTokenMatchBindings, $tokenLike, $tokenLike, $tokenLike, $compactTokenLike);
        }

        $strictTokenMatchSql = !empty($strictTokenMatchParts) ? '(' . implode(' + ', $strictTokenMatchParts) . ')' : '0';
        $hasNumericStrictToken = collect($strictTokens)->contains(fn ($token) => preg_match('/\d/', $token));
        $minimumRelevantMatches = count($strictTokens) <= 1
            ? 1
            : ($hasNumericStrictToken ? count($strictTokens) : max(2, count($strictTokens) - 1));
        $searchRankingParts = [
            "CASE WHEN {$skuExpr} = immutable_unaccent(?) THEN 1600 ELSE 0 END",
            "CASE WHEN {$nameExpr} = immutable_unaccent(?) THEN 1500 ELSE 0 END",
            "CASE WHEN {$skuExpr} ILIKE immutable_unaccent(?) THEN 980 ELSE 0 END",
            "CASE WHEN {$nameExpr} ILIKE immutable_unaccent(?) THEN 930 ELSE 0 END",
            "CASE WHEN {$keywordExpr} ILIKE immutable_unaccent(?) THEN 760 ELSE 0 END",
            "CASE WHEN {$skuExpr} ILIKE immutable_unaccent(?) THEN 860 ELSE 0 END",
            "CASE WHEN {$nameExpr} ILIKE immutable_unaccent(?) THEN 820 ELSE 0 END",
            "CASE WHEN {$keywordExpr} ILIKE immutable_unaccent(?) THEN 640 ELSE 0 END",
        ];
        $searchRankingBindings = [
            $rawSearch,
            $rawSearch,
            $prefixLike,
            $prefixLike,
            $prefixLike,
            $phraseLike,
            $phraseLike,
            $phraseLike,
        ];

        if ($compactPhraseLike !== null) {
            $searchRankingParts[] = "CASE WHEN {$compactSkuExpr} ILIKE immutable_unaccent(?) THEN 920 ELSE 0 END";
            $searchRankingBindings[] = $compactPhraseLike;
        }

        if ($compactPrefixLike !== null) {
            $searchRankingParts[] = "CASE WHEN {$compactSkuExpr} ILIKE immutable_unaccent(?) THEN 900 ELSE 0 END";
            $searchRankingBindings[] = $compactPrefixLike;
        }

        if ($focusedNamePrefixLike !== null) {
            $searchRankingParts[] = "CASE WHEN {$normalizedNamePrefixExpr} LIKE ? THEN 1100 ELSE 0 END";
            $searchRankingBindings[] = $focusedNamePrefixLike;
        }

        if (!empty($strictTokenMatchParts)) {
            $searchRankingParts[] = "({$strictTokenMatchSql} * 140)";
            $searchRankingBindings = array_merge($searchRankingBindings, $strictTokenMatchBindings);
        }

        $searchRankingSql = '(' . implode(' + ', $searchRankingParts) . ')';
        $query->selectRaw("{$searchRankingSql} AS search_score", $searchRankingBindings);
        $query->where(function (Builder $searchQuery) use (
            $nameExpr,
            $skuExpr,
            $keywordExpr,
            $compactSkuExpr,
            $phraseLike,
            $compactPhraseLike,
            $strictTokenMatchSql,
            $strictTokenMatchBindings,
            $minimumRelevantMatches,
            $supplierIdForCodeSearch
        ) {
            $searchQuery
                ->whereRaw("{$nameExpr} ILIKE immutable_unaccent(?)", [$phraseLike])
                ->orWhereRaw("{$skuExpr} ILIKE immutable_unaccent(?)", [$phraseLike])
                ->orWhereRaw("{$keywordExpr} ILIKE immutable_unaccent(?)", [$phraseLike]);

            if ($compactPhraseLike !== null) {
                $searchQuery->orWhereRaw("{$compactSkuExpr} ILIKE immutable_unaccent(?)", [$compactPhraseLike]);
            }

            if ($strictTokenMatchSql !== '0') {
                $searchQuery->orWhereRaw("{$strictTokenMatchSql} >= ?", array_merge($strictTokenMatchBindings, [$minimumRelevantMatches]));
            }

            $searchQuery
                ->orWhereHas('variations', function (Builder $variationQuery) use ($phraseLike, $compactPhraseLike) {
                    $variationNameExpr = "immutable_unaccent(COALESCE(products.name, ''))";
                    $variationSkuExpr = "immutable_unaccent(COALESCE(products.sku, ''))";
                    $variationKeywordExpr = "immutable_unaccent(COALESCE(products.meta_keywords, ''))";
                    $variationCompactSkuExpr = "immutable_unaccent(REGEXP_REPLACE(COALESCE(products.sku, ''), '[^a-zA-Z0-9]', '', 'g'))";

                    $variationQuery
                        ->whereRaw("{$variationNameExpr} ILIKE immutable_unaccent(?)", [$phraseLike])
                        ->orWhereRaw("{$variationSkuExpr} ILIKE immutable_unaccent(?)", [$phraseLike])
                        ->orWhereRaw("{$variationKeywordExpr} ILIKE immutable_unaccent(?)", [$phraseLike]);

                    if ($compactPhraseLike !== null) {
                        $variationQuery->orWhereRaw("{$variationCompactSkuExpr} ILIKE immutable_unaccent(?)", [$compactPhraseLike]);
                    }
                })
                ->orWhereHas('parentConfigurable', function (Builder $parentQuery) use ($phraseLike, $compactPhraseLike) {
                    $parentNameExpr = "immutable_unaccent(COALESCE(products.name, ''))";
                    $parentSkuExpr = "immutable_unaccent(COALESCE(products.sku, ''))";
                    $parentKeywordExpr = "immutable_unaccent(COALESCE(products.meta_keywords, ''))";
                    $parentCompactSkuExpr = "immutable_unaccent(REGEXP_REPLACE(COALESCE(products.sku, ''), '[^a-zA-Z0-9]', '', 'g'))";

                    $parentQuery
                        ->whereRaw("{$parentNameExpr} ILIKE immutable_unaccent(?)", [$phraseLike])
                        ->orWhereRaw("{$parentSkuExpr} ILIKE immutable_unaccent(?)", [$phraseLike])
                        ->orWhereRaw("{$parentKeywordExpr} ILIKE immutable_unaccent(?)", [$phraseLike]);

                    if ($compactPhraseLike !== null) {
                        $parentQuery->orWhereRaw("{$parentCompactSkuExpr} ILIKE immutable_unaccent(?)", [$compactPhraseLike]);
                    }
                })
                ->orWhereHas('supplierPrices', function (Builder $priceQuery) use ($phraseLike, $supplierIdForCodeSearch) {
                    if ($supplierIdForCodeSearch) {
                        $priceQuery->where('supplier_id', $supplierIdForCodeSearch);
                    }

                    $priceQuery->whereRaw("immutable_unaccent(COALESCE(supplier_product_code, '')) ILIKE immutable_unaccent(?)", [$phraseLike]);
                })
                ->orWhereHas('variations.supplierPrices', function (Builder $priceQuery) use ($phraseLike, $supplierIdForCodeSearch) {
                    if ($supplierIdForCodeSearch) {
                        $priceQuery->where('supplier_id', $supplierIdForCodeSearch);
                    }

                    $priceQuery->whereRaw("immutable_unaccent(COALESCE(supplier_product_code, '')) ILIKE immutable_unaccent(?)", [$phraseLike]);
                })
                ->orWhereHas('parentConfigurable.supplierPrices', function (Builder $priceQuery) use ($phraseLike, $supplierIdForCodeSearch) {
                    if ($supplierIdForCodeSearch) {
                        $priceQuery->where('supplier_id', $supplierIdForCodeSearch);
                    }

                    $priceQuery->whereRaw("immutable_unaccent(COALESCE(supplier_product_code, '')) ILIKE immutable_unaccent(?)", [$phraseLike]);
                });
        });

        if ($focusedNamePrefixLike !== null) {
            $focusedSearchQuery = clone $query;
            $this->whereInventoryProductOrRelatedNameStartsWith($focusedSearchQuery, $focusedNamePrefixLike);

            if ($focusedSearchQuery->exists()) {
                $this->whereInventoryProductOrRelatedNameStartsWith($query, $focusedNamePrefixLike);
            }
        }
    }

    private function focusedInventoryProductNamePrefix(string $normalizedSearch): ?string
    {
        $tokens = collect(preg_split('/\s+/', $normalizedSearch, -1, PREG_SPLIT_NO_EMPTY))
            ->map(fn ($token) => trim((string) $token))
            ->filter(fn ($token) => $token !== '')
            ->values();

        if ($tokens->count() < 2) {
            return null;
        }

        $leadingNameTokens = [];
        foreach ($tokens as $token) {
            if (preg_match('/\d/', $token)) {
                break;
            }

            if (mb_strlen($token) < 2) {
                continue;
            }

            $leadingNameTokens[] = $token;
        }

        if (count($leadingNameTokens) < 2) {
            return null;
        }

        return implode(' ', array_slice($leadingNameTokens, 0, 5));
    }

    private function normalizedInventoryProductNamePrefixExpression(string $column = 'products.name'): string
    {
        return "BTRIM(LOWER(REGEXP_REPLACE(immutable_unaccent(COALESCE({$column}, '')), '[^a-zA-Z0-9]+', ' ', 'g')))";
    }

    private function whereInventoryProductOrRelatedNameStartsWith(Builder $query, string $prefixLike): void
    {
        $query->where(function (Builder $nameQuery) use ($prefixLike) {
            $nameQuery
                ->whereRaw($this->normalizedInventoryProductNamePrefixExpression() . ' LIKE ?', [$prefixLike])
                ->orWhereHas('variations', function (Builder $variationQuery) use ($prefixLike) {
                    $variationQuery->whereRaw($this->normalizedInventoryProductNamePrefixExpression() . ' LIKE ?', [$prefixLike]);
                })
                ->orWhereHas('parentConfigurable', function (Builder $parentQuery) use ($prefixLike) {
                    $parentQuery->whereRaw($this->normalizedInventoryProductNamePrefixExpression() . ' LIKE ?', [$prefixLike]);
                });
        });
    }

    private function productSupplierIds(Product $product): array
    {
        $ids = collect();

        if ($product->relationLoaded('suppliers')) {
            $ids = $ids->merge($product->suppliers->pluck('id'));
        }

        if ($product->relationLoaded('supplierPrices')) {
            $ids = $ids->merge($product->supplierPrices->pluck('supplier_id'));
        }

        if (!empty($product->supplier_id)) {
            $ids->push($product->supplier_id);
        }

        return $ids
            ->map(fn ($id) => (int) $id)
            ->filter()
            ->unique()
            ->values()
            ->all();
    }

    private function productSupplierPayload(Product $product): array
    {
        $byId = collect();

        if ($product->relationLoaded('suppliers')) {
            $byId = $byId->merge($product->suppliers->mapWithKeys(function ($supplier) {
                return [(int) $supplier->id => [
                    'id' => (int) $supplier->id,
                    'name' => $supplier->name,
                    'code' => $supplier->code,
                ]];
            }));
        }

        if ($product->relationLoaded('supplierPrices')) {
            $product->supplierPrices
                ->filter(fn ($price) => $price->relationLoaded('supplier') && $price->supplier)
                ->each(function ($price) use (&$byId) {
                    $supplier = $price->supplier;
                    $byId->put((int) $supplier->id, [
                        'id' => (int) $supplier->id,
                        'name' => $supplier->name,
                        'code' => $supplier->code,
                    ]);
                });
        }

        return $byId->values()->all();
    }

    private function productSupplierComparisons(Product $product): array
    {
        if (!$product->relationLoaded('supplierPrices')) {
            return [];
        }

        $comparisons = $product->supplierPrices
            ->filter(function ($price) {
                return $price->relationLoaded('supplier')
                    && $price->supplier
                    && $price->unit_cost !== null
                    && (float) $price->unit_cost > 0;
            })
            ->sortBy('unit_cost')
            ->values();

        $cheapestId = $comparisons->first()?->supplier_id;

        return $comparisons->map(function ($price) use ($cheapestId) {
            return [
                'supplier_id' => (int) $price->supplier_id,
                'supplier_name' => $price->supplier?->name,
                'supplier_code' => $price->supplier?->code,
                'unit_cost' => (float) $price->unit_cost,
                'updated_at' => $price->updated_at,
                'is_lowest' => (int) $price->supplier_id === (int) $cheapestId,
            ];
        })->all();
    }

    private function buildInventoryProductsQuery(Request $request, bool $compact = false)
    {
        $query = Product::query()->select([
            'products.id',
            'products.sku',
            'products.name',
            'products.price',
            'products.expected_cost',
            'products.cost_price',
            'products.inventory_unit_id',
            'products.inventory_import_starred',
            'products.stock_quantity',
            'products.damaged_quantity',
            'products.status',
            'products.type',
            'products.category_id',
            'products.created_at',
            'products.deleted_at',
        ]);

        $importQtySub = $this->buildImportQuantitySubquery($request);
        $exportQtySub = $this->buildExportQuantitySubquery($request);
        $exportAdjustmentQtySub = $this->buildExportAdjustmentQuantitySubquery($request);
        $returnQtySub = $this->buildReturnQuantitySubquery($request);
        $damagedQtySub = $this->buildDamagedQuantitySubquery($request);
        $adjustmentQtySub = $this->buildStockAdjustmentQuantitySubquery($request);
        $variantCountSub = $this->buildVariantCountSubquery();
        $parentIdSub = $this->buildParentProductSubquery();
        $pendingOutboundQtySub = $this->buildPendingOutboundQuantitySubquery($request);
        $pendingReturnQtySub = $this->buildPendingReturnQuantitySubquery($request);
        $recentOutboundQtySub = $this->buildRecentOutboundQuantitySubquery($request, self::INVENTORY_TRACKING_WINDOW_DAYS);
        $variantRollupRequest = $this->requestWithoutInventoryProductIds($request);
        $variantInventoryRollupSub = $this->buildVariantInventoryRollupSubquery($variantRollupRequest);

        $query->leftJoinSub($importQtySub, 'import_totals', function ($join) {
            $join->on('import_totals.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($exportQtySub, 'export_totals', function ($join) {
            $join->on('export_totals.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($exportAdjustmentQtySub, 'export_adjustments', function ($join) {
            $join->on('export_adjustments.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($returnQtySub, 'return_totals', function ($join) {
            $join->on('return_totals.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($damagedQtySub, 'damaged_totals', function ($join) {
            $join->on('damaged_totals.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($adjustmentQtySub, 'stock_adjustments', function ($join) {
            $join->on('stock_adjustments.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($variantCountSub, 'variant_links', function ($join) {
            $join->on('variant_links.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($parentIdSub, 'parent_links', function ($join) {
            $join->on('parent_links.variant_id', '=', 'products.id');
        });
        $query->leftJoinSub($pendingOutboundQtySub, 'pending_outbound', function ($join) {
            $join->on('pending_outbound.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($pendingReturnQtySub, 'pending_returns', function ($join) {
            $join->on('pending_returns.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($recentOutboundQtySub, 'recent_outbound', function ($join) {
            $join->on('recent_outbound.product_id', '=', 'products.id');
        });
        $query->leftJoinSub($variantInventoryRollupSub, 'variant_inventory_rollups', function ($join) {
            $join->on('variant_inventory_rollups.product_id', '=', 'products.id');
        });

        $importQtySql = 'COALESCE(import_totals.total_imported, 0)';
        $exportQtySql = 'COALESCE(export_totals.total_exported, 0)';
        $exportAdjustmentQtySql = 'COALESCE(export_adjustments.total_export_adjusted, 0)';
        $returnQtySql = 'COALESCE(return_totals.total_returned, 0)';
        $damagedQtySql = 'COALESCE(damaged_totals.total_damaged, 0)';
        $adjustmentQtySql = 'COALESCE(stock_adjustments.total_adjusted, 0)';
        $pendingExportQtySql = 'COALESCE(pending_outbound.pending_export_quantity, 0)';
        $pendingReturnQtySql = 'COALESCE(pending_returns.pending_return_quantity, 0)';
        $recentOutboundQtySql = 'COALESCE(recent_outbound.recent_outbound_quantity, 0)';
        $correctedExportQtySql = '(' . $exportQtySql . ' + ' . $exportAdjustmentQtySql . ')';
        $computedStockSql = '('
            . $importQtySql
            . ' - '
            . $correctedExportQtySql
            . ' + '
            . $returnQtySql
            . ' - '
            . $damagedQtySql
            . ' + '
            . $adjustmentQtySql
            . ')';
        $actualStockSql = '(' . $computedStockSql . ' - ' . $pendingExportQtySql . ')';
        $inventoryValueSql = '(GREATEST(' . $actualStockSql . ', 0) * COALESCE(products.cost_price, products.expected_cost, 0))';
        $inventoryValueWithNegativeSql = '(' . $actualStockSql . ' * COALESCE(products.cost_price, products.expected_cost, 0))';
        $trackingDemandQtySql = '(' . $recentOutboundQtySql . ' + ' . $pendingExportQtySql . ')';
        $trackingDailyAverageSql = '(' . $trackingDemandQtySql . ' / ' . self::INVENTORY_TRACKING_WINDOW_DAYS . '.0)';
        $positiveActualStockSql = 'GREATEST(' . $actualStockSql . ', 0)';
        $trackingCoverageDaysSql = '(CASE WHEN ' . $trackingDailyAverageSql . ' > 0 THEN ' . $positiveActualStockSql . ' / ' . $trackingDailyAverageSql . ' ELSE NULL END)';
        $trackingNeedsRestockSql = '(CASE WHEN ' . $trackingDemandQtySql . ' > 0 AND ('
            . $actualStockSql
            . ' <= 0 OR ('
            . $trackingDailyAverageSql
            . ' > 0 AND '
            . $trackingCoverageDaysSql
            . ' < 7)) THEN 1 ELSE 0 END)';
        $trackingPriorityScoreSql = '(('
            . $trackingNeedsRestockSql
            . ' * 1000000) + ('
            . $trackingDemandQtySql
            . ' * 1000) + GREATEST(0 - '
            . $actualStockSql
            . ', 0))';
        $variantImportQtySql = 'COALESCE(variant_inventory_rollups.total_imported, 0)';
        $variantExportQtySql = 'COALESCE(variant_inventory_rollups.total_exported, 0)';
        $variantReturnQtySql = 'COALESCE(variant_inventory_rollups.total_returned, 0)';
        $variantDamagedQtySql = 'COALESCE(variant_inventory_rollups.total_damaged, 0)';
        $variantAdjustmentQtySql = 'COALESCE(variant_inventory_rollups.total_adjusted, 0)';
        $variantComputedStockSql = 'COALESCE(variant_inventory_rollups.computed_stock, 0)';
        $variantPendingExportQtySql = 'COALESCE(variant_inventory_rollups.pending_export_quantity, 0)';
        $variantPendingReturnQtySql = 'COALESCE(variant_inventory_rollups.pending_return_quantity, 0)';
        $variantActualStockSql = 'COALESCE(variant_inventory_rollups.actual_stock, 0)';
        $variantInventoryValueSql = 'COALESCE(variant_inventory_rollups.inventory_value, 0)';
        $variantInventoryValueWithNegativeSql = 'COALESCE(variant_inventory_rollups.inventory_value_with_negative, 0)';
        $variantRecentOutboundQtySql = 'COALESCE(variant_inventory_rollups.recent_outbound_quantity, 0)';
        $variantTrackingDemandQtySql = 'COALESCE(variant_inventory_rollups.tracking_demand_quantity, 0)';
        $variantTrackingDailyAverageSql = '(' . $variantTrackingDemandQtySql . ' / ' . self::INVENTORY_TRACKING_WINDOW_DAYS . '.0)';
        $variantPositiveActualStockSql = 'GREATEST(' . $variantActualStockSql . ', 0)';
        $variantTrackingCoverageDaysSql = '(CASE WHEN ' . $variantTrackingDailyAverageSql . ' > 0 THEN ' . $variantPositiveActualStockSql . ' / ' . $variantTrackingDailyAverageSql . ' ELSE NULL END)';
        $variantTrackingNeedsRestockSql = '(CASE WHEN ' . $variantTrackingDemandQtySql . ' > 0 AND ('
            . $variantActualStockSql
            . ' <= 0 OR ('
            . $variantTrackingDailyAverageSql
            . ' > 0 AND '
            . $variantTrackingCoverageDaysSql
            . ' < 7)) THEN 1 ELSE 0 END)';
        $variantTrackingPriorityScoreSql = '(('
            . $variantTrackingNeedsRestockSql
            . ' * 1000000) + ('
            . $variantTrackingDemandQtySql
            . ' * 1000) + GREATEST(0 - '
            . $variantActualStockSql
            . ', 0))';
        $displayActualStockSql = '(CASE WHEN COALESCE(variant_links.variant_count, 0) > 0 THEN '
            . $variantActualStockSql
            . ' ELSE '
            . $actualStockSql
            . ' END)';
        $displayTrackingDemandQtySql = '(CASE WHEN COALESCE(variant_links.variant_count, 0) > 0 THEN '
            . $variantTrackingDemandQtySql
            . ' ELSE '
            . $trackingDemandQtySql
            . ' END)';
        $displayTrackingDailyAverageSql = '(' . $displayTrackingDemandQtySql . ' / ' . self::INVENTORY_TRACKING_WINDOW_DAYS . '.0)';

        if ($compact) {
            $query = $query
                ->selectRaw('COALESCE(variant_links.variant_count, 0) as variant_count')
                ->selectRaw('parent_links.parent_product_id as parent_product_id')
                ->selectRaw('COALESCE(products.cost_price, products.expected_cost, 0) as display_cost')
                ->selectRaw($variantImportQtySql . ' as variant_total_imported')
                ->selectRaw($variantExportQtySql . ' as variant_total_exported')
                ->selectRaw($variantReturnQtySql . ' as variant_total_returned')
                ->selectRaw($variantDamagedQtySql . ' as variant_total_damaged')
                ->selectRaw($variantAdjustmentQtySql . ' as variant_total_adjusted')
                ->selectRaw($variantComputedStockSql . ' as variant_computed_stock')
                ->selectRaw($variantPendingExportQtySql . ' as variant_pending_export_quantity')
                ->selectRaw($variantPendingReturnQtySql . ' as variant_pending_return_quantity')
                ->selectRaw($variantActualStockSql . ' as variant_actual_stock')
                ->selectRaw($variantInventoryValueSql . ' as variant_inventory_value')
                ->selectRaw($variantInventoryValueWithNegativeSql . ' as variant_inventory_value_with_negative')
                ->selectRaw($variantRecentOutboundQtySql . ' as variant_recent_outbound_quantity')
                ->selectRaw($variantTrackingDemandQtySql . ' as variant_tracking_demand_quantity')
                ->selectRaw($variantTrackingDailyAverageSql . ' as variant_tracking_daily_average')
                ->selectRaw($variantTrackingCoverageDaysSql . ' as variant_tracking_stock_coverage_days')
                ->selectRaw($variantTrackingNeedsRestockSql . ' as variant_tracking_needs_restock')
                ->selectRaw($variantTrackingPriorityScoreSql . ' as variant_tracking_priority_score')
                ->selectRaw($computedStockSql . ' as computed_stock')
                ->selectRaw($pendingExportQtySql . ' as pending_export_quantity')
                ->selectRaw($pendingReturnQtySql . ' as pending_return_quantity')
                ->selectRaw($actualStockSql . ' as actual_stock')
                ->selectRaw($inventoryValueSql . ' as inventory_value')
                ->selectRaw($inventoryValueWithNegativeSql . ' as inventory_value_with_negative')
                ->selectRaw($recentOutboundQtySql . ' as recent_outbound_quantity')
                ->selectRaw($trackingDemandQtySql . ' as tracking_demand_quantity')
                ->selectRaw($trackingDailyAverageSql . ' as tracking_daily_average')
                ->selectRaw($trackingCoverageDaysSql . ' as tracking_stock_coverage_days')
                ->selectRaw($trackingNeedsRestockSql . ' as tracking_needs_restock')
                ->selectRaw($trackingPriorityScoreSql . ' as tracking_priority_score');

            $this->applyInventoryProductFilters($query, $request);
            $this->applyInventoryTrackingFilter($query, $request, $displayTrackingDemandQtySql, $displayTrackingDailyAverageSql);

            return $query;
        }

        $query = $query
            ->selectRaw($importQtySql . ' as total_imported')
            ->selectRaw($correctedExportQtySql . ' as total_exported')
            ->selectRaw($returnQtySql . ' as total_returned')
            ->selectRaw($damagedQtySql . ' as total_damaged')
            ->selectRaw($adjustmentQtySql . ' as total_adjusted')
            ->selectRaw('COALESCE(variant_links.variant_count, 0) as variant_count')
            ->selectRaw('parent_links.parent_product_id as parent_product_id')
            ->selectRaw('COALESCE(products.cost_price, products.expected_cost, 0) as display_cost')
            ->selectRaw($variantImportQtySql . ' as variant_total_imported')
            ->selectRaw($variantExportQtySql . ' as variant_total_exported')
            ->selectRaw($variantReturnQtySql . ' as variant_total_returned')
            ->selectRaw($variantDamagedQtySql . ' as variant_total_damaged')
            ->selectRaw($variantAdjustmentQtySql . ' as variant_total_adjusted')
            ->selectRaw($variantComputedStockSql . ' as variant_computed_stock')
            ->selectRaw($variantPendingExportQtySql . ' as variant_pending_export_quantity')
            ->selectRaw($variantPendingReturnQtySql . ' as variant_pending_return_quantity')
            ->selectRaw($variantActualStockSql . ' as variant_actual_stock')
            ->selectRaw($variantInventoryValueSql . ' as variant_inventory_value')
            ->selectRaw($variantInventoryValueWithNegativeSql . ' as variant_inventory_value_with_negative')
            ->selectRaw($variantRecentOutboundQtySql . ' as variant_recent_outbound_quantity')
            ->selectRaw($variantTrackingDemandQtySql . ' as variant_tracking_demand_quantity')
            ->selectRaw($variantTrackingDailyAverageSql . ' as variant_tracking_daily_average')
            ->selectRaw($variantTrackingCoverageDaysSql . ' as variant_tracking_stock_coverage_days')
            ->selectRaw($variantTrackingNeedsRestockSql . ' as variant_tracking_needs_restock')
            ->selectRaw($variantTrackingPriorityScoreSql . ' as variant_tracking_priority_score')
            ->selectRaw($computedStockSql . ' as computed_stock')
            ->selectRaw($pendingExportQtySql . ' as pending_export_quantity')
            ->selectRaw($pendingReturnQtySql . ' as pending_return_quantity')
            ->selectRaw($actualStockSql . ' as actual_stock')
            ->selectRaw($inventoryValueSql . ' as inventory_value')
            ->selectRaw($inventoryValueWithNegativeSql . ' as inventory_value_with_negative')
            ->selectRaw($recentOutboundQtySql . ' as recent_outbound_quantity')
            ->selectRaw($trackingDemandQtySql . ' as tracking_demand_quantity')
            ->selectRaw($trackingDailyAverageSql . ' as tracking_daily_average')
            ->selectRaw($trackingCoverageDaysSql . ' as tracking_stock_coverage_days')
            ->selectRaw($trackingNeedsRestockSql . ' as tracking_needs_restock')
            ->selectRaw($trackingPriorityScoreSql . ' as tracking_priority_score');

        $this->applyInventoryProductFilters($query, $request);

        $stockAlerts = array_values(array_intersect($this->requestStringList($request, 'stock_alert'), ['low', 'out', 'available']));
        if (!empty($stockAlerts)) {
            $query->where(function ($stockQuery) use ($stockAlerts, $displayActualStockSql) {
                if (in_array('low', $stockAlerts, true)) {
                    $stockQuery->orWhere(function ($itemQuery) use ($displayActualStockSql) {
                        $itemQuery
                            ->whereRaw($displayActualStockSql . ' > 0')
                            ->whereRaw($displayActualStockSql . ' <= 5');
                    });
                }
                if (in_array('out', $stockAlerts, true)) {
                    $stockQuery->orWhereRaw($displayActualStockSql . ' <= 0');
                }
                if (in_array('available', $stockAlerts, true)) {
                    $stockQuery->orWhereRaw($displayActualStockSql . ' > 5');
                }
            });
        }

        $this->applyInventoryTrackingFilter($query, $request, $displayTrackingDemandQtySql, $displayTrackingDailyAverageSql);

        return $query;
    }

    private function buildImportQuantitySubquery(Request $request)
    {
        $query = \App\Models\ImportItem::query()
            ->join('imports', 'imports.id', '=', 'import_items.import_id')
            ->leftJoin('inventory_import_statuses', 'inventory_import_statuses.id', '=', 'imports.inventory_import_status_id')
            ->selectRaw('import_items.product_id')
            ->selectRaw('COALESCE(SUM(import_items.received_quantity), 0) as total_imported')
            ->groupBy('import_items.product_id');

        if (Schema::hasColumn('imports', 'deleted_at')) {
            $query->whereNull('imports.deleted_at');
        }

        $query->where(function ($builder) {
            $builder
                ->whereNull('inventory_import_statuses.id')
                ->orWhere('inventory_import_statuses.affects_inventory', true);
        });

        $this->applyInventoryProductIdScope($query, 'import_items.product_id', $request);
        $this->applyDateRange($query, 'imports.import_date', $request);

        return $query;
    }

    private function buildReturnQuantitySubquery(Request $request)
    {
        $query = \App\Models\InventoryDocumentItem::query()
            ->join('inventory_documents', 'inventory_documents.id', '=', 'inventory_document_items.inventory_document_id')
            ->selectRaw('inventory_document_items.product_id')
            ->selectRaw('COALESCE(SUM(inventory_document_items.quantity), 0) as total_returned')
            ->where('inventory_documents.type', 'return')
            ->groupBy('inventory_document_items.product_id');

        if (Schema::hasColumn('inventory_documents', 'deleted_at')) {
            $query->whereNull('inventory_documents.deleted_at');
        }

        $this->applyInventoryProductIdScope($query, 'inventory_document_items.product_id', $request);
        $this->applyDateRange($query, 'inventory_documents.document_date', $request);

        return $query;
    }

    private function buildDamagedQuantitySubquery(Request $request)
    {
        $query = \App\Models\InventoryDocumentItem::query()
            ->join('inventory_documents', 'inventory_documents.id', '=', 'inventory_document_items.inventory_document_id')
            ->selectRaw('inventory_document_items.product_id')
            ->selectRaw('COALESCE(SUM(inventory_document_items.quantity), 0) as total_damaged')
            ->where('inventory_documents.type', 'damaged')
            ->groupBy('inventory_document_items.product_id');

        if (Schema::hasColumn('inventory_documents', 'deleted_at')) {
            $query->whereNull('inventory_documents.deleted_at');
        }

        $this->applyInventoryProductIdScope($query, 'inventory_document_items.product_id', $request);
        $this->applyDateRange($query, 'inventory_documents.document_date', $request);

        return $query;
    }

    private function buildStockAdjustmentQuantitySubquery(Request $request)
    {
        $query = \App\Models\InventoryDocumentItem::query()
            ->join('inventory_documents', 'inventory_documents.id', '=', 'inventory_document_items.inventory_document_id')
            ->selectRaw('inventory_document_items.product_id')
            ->selectRaw("
                COALESCE(SUM(
                    CASE
                        WHEN inventory_document_items.stock_bucket = 'sellable'
                            AND inventory_document_items.direction = 'in'
                            THEN inventory_document_items.quantity
                        WHEN inventory_document_items.stock_bucket = 'sellable'
                            AND inventory_document_items.direction = 'out'
                            THEN -inventory_document_items.quantity
                        ELSE 0
                    END
                ), 0) as total_adjusted
            ")
            ->where('inventory_documents.type', 'adjustment')
            ->where(function ($builder) {
                $builder
                    ->whereNull('inventory_documents.adjustment_kind')
                    ->orWhere('inventory_documents.adjustment_kind', InventoryDocument::ADJUSTMENT_KIND_STOCK);
            })
            ->groupBy('inventory_document_items.product_id');

        if (Schema::hasColumn('inventory_documents', 'deleted_at')) {
            $query->whereNull('inventory_documents.deleted_at');
        }

        $this->applyInventoryProductIdScope($query, 'inventory_document_items.product_id', $request);
        $this->applyDateRange($query, 'inventory_documents.document_date', $request);

        return $query;
    }

    private function buildVariantCountSubquery()
    {
        return DB::table('product_links')
            ->selectRaw('product_links.product_id')
            ->selectRaw('COUNT(*) as variant_count')
            ->where('product_links.link_type', 'super_link')
            ->groupBy('product_links.product_id');
    }

    private function buildParentProductSubquery()
    {
        return DB::table('product_links')
            ->selectRaw('product_links.linked_product_id as variant_id')
            ->selectRaw('product_links.product_id as parent_product_id')
            ->where('product_links.link_type', 'super_link');
    }

    private function buildVariantInventoryRollupSubquery(Request $request)
    {
        $importQtySub = $this->buildImportQuantitySubquery($request);
        $exportQtySub = $this->buildExportQuantitySubquery($request);
        $exportAdjustmentQtySub = $this->buildExportAdjustmentQuantitySubquery($request);
        $returnQtySub = $this->buildReturnQuantitySubquery($request);
        $damagedQtySub = $this->buildDamagedQuantitySubquery($request);
        $adjustmentQtySub = $this->buildStockAdjustmentQuantitySubquery($request);
        $pendingOutboundQtySub = $this->buildPendingOutboundQuantitySubquery($request);
        $pendingReturnQtySub = $this->buildPendingReturnQuantitySubquery($request);
        $recentOutboundQtySub = $this->buildRecentOutboundQuantitySubquery($request, self::INVENTORY_TRACKING_WINDOW_DAYS);

        $query = DB::table('product_links as inventory_rollup_links')
            ->join('products as inventory_rollup_children', 'inventory_rollup_children.id', '=', 'inventory_rollup_links.linked_product_id')
            ->where('inventory_rollup_links.link_type', 'super_link');

        if (Schema::hasColumn('products', 'deleted_at')) {
            $query->whereNull('inventory_rollup_children.deleted_at');
        }

        $query
            ->leftJoinSub($importQtySub, 'inventory_rollup_import_totals', function ($join) {
                $join->on('inventory_rollup_import_totals.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($exportQtySub, 'inventory_rollup_export_totals', function ($join) {
                $join->on('inventory_rollup_export_totals.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($exportAdjustmentQtySub, 'inventory_rollup_export_adjustments', function ($join) {
                $join->on('inventory_rollup_export_adjustments.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($returnQtySub, 'inventory_rollup_return_totals', function ($join) {
                $join->on('inventory_rollup_return_totals.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($damagedQtySub, 'inventory_rollup_damaged_totals', function ($join) {
                $join->on('inventory_rollup_damaged_totals.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($adjustmentQtySub, 'inventory_rollup_stock_adjustments', function ($join) {
                $join->on('inventory_rollup_stock_adjustments.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($pendingOutboundQtySub, 'inventory_rollup_pending_outbound', function ($join) {
                $join->on('inventory_rollup_pending_outbound.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($pendingReturnQtySub, 'inventory_rollup_pending_returns', function ($join) {
                $join->on('inventory_rollup_pending_returns.product_id', '=', 'inventory_rollup_children.id');
            })
            ->leftJoinSub($recentOutboundQtySub, 'inventory_rollup_recent_outbound', function ($join) {
                $join->on('inventory_rollup_recent_outbound.product_id', '=', 'inventory_rollup_children.id');
            });

        $importQtySql = 'COALESCE(inventory_rollup_import_totals.total_imported, 0)';
        $exportQtySql = 'COALESCE(inventory_rollup_export_totals.total_exported, 0)';
        $exportAdjustmentQtySql = 'COALESCE(inventory_rollup_export_adjustments.total_export_adjusted, 0)';
        $returnQtySql = 'COALESCE(inventory_rollup_return_totals.total_returned, 0)';
        $damagedQtySql = 'COALESCE(inventory_rollup_damaged_totals.total_damaged, 0)';
        $adjustmentQtySql = 'COALESCE(inventory_rollup_stock_adjustments.total_adjusted, 0)';
        $pendingExportQtySql = 'COALESCE(inventory_rollup_pending_outbound.pending_export_quantity, 0)';
        $pendingReturnQtySql = 'COALESCE(inventory_rollup_pending_returns.pending_return_quantity, 0)';
        $recentOutboundQtySql = 'COALESCE(inventory_rollup_recent_outbound.recent_outbound_quantity, 0)';
        $correctedExportQtySql = '(' . $exportQtySql . ' + ' . $exportAdjustmentQtySql . ')';
        $computedStockSql = '('
            . $importQtySql
            . ' - '
            . $correctedExportQtySql
            . ' + '
            . $returnQtySql
            . ' - '
            . $damagedQtySql
            . ' + '
            . $adjustmentQtySql
            . ')';
        $actualStockSql = '(' . $computedStockSql . ' - ' . $pendingExportQtySql . ')';
        $inventoryValueSql = '(GREATEST(' . $actualStockSql . ', 0) * COALESCE(inventory_rollup_children.cost_price, inventory_rollup_children.expected_cost, 0))';
        $inventoryValueWithNegativeSql = '(' . $actualStockSql . ' * COALESCE(inventory_rollup_children.cost_price, inventory_rollup_children.expected_cost, 0))';
        $trackingDemandQtySql = '(' . $recentOutboundQtySql . ' + ' . $pendingExportQtySql . ')';

        return $query
            ->selectRaw('inventory_rollup_links.product_id')
            ->selectRaw('COALESCE(SUM(' . $importQtySql . '), 0) as total_imported')
            ->selectRaw('COALESCE(SUM(' . $correctedExportQtySql . '), 0) as total_exported')
            ->selectRaw('COALESCE(SUM(' . $returnQtySql . '), 0) as total_returned')
            ->selectRaw('COALESCE(SUM(' . $damagedQtySql . '), 0) as total_damaged')
            ->selectRaw('COALESCE(SUM(' . $adjustmentQtySql . '), 0) as total_adjusted')
            ->selectRaw('COALESCE(SUM(' . $computedStockSql . '), 0) as computed_stock')
            ->selectRaw('COALESCE(SUM(' . $pendingExportQtySql . '), 0) as pending_export_quantity')
            ->selectRaw('COALESCE(SUM(' . $pendingReturnQtySql . '), 0) as pending_return_quantity')
            ->selectRaw('COALESCE(SUM(' . $actualStockSql . '), 0) as actual_stock')
            ->selectRaw('COALESCE(SUM(' . $inventoryValueSql . '), 0) as inventory_value')
            ->selectRaw('COALESCE(SUM(' . $inventoryValueWithNegativeSql . '), 0) as inventory_value_with_negative')
            ->selectRaw('COALESCE(SUM(' . $recentOutboundQtySql . '), 0) as recent_outbound_quantity')
            ->selectRaw('COALESCE(SUM(' . $trackingDemandQtySql . '), 0) as tracking_demand_quantity')
            ->groupBy('inventory_rollup_links.product_id');
    }

    private function buildExportQuantitySubquery(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);
        $manualExportScopeSql = "
            CASE
                WHEN inventory_documents.reference_type = 'order'
                    AND inventory_documents.reference_id IS NOT NULL
                    THEN inventory_documents.reference_id
                ELSE -inventory_documents.id
            END
        ";

        $manualExportQtySub = \App\Models\InventoryDocumentItem::query()
            ->join('inventory_documents', 'inventory_documents.id', '=', 'inventory_document_items.inventory_document_id')
            ->selectRaw($manualExportScopeSql . ' as order_id')
            ->selectRaw('inventory_document_items.product_id')
            ->selectRaw('COALESCE(SUM(inventory_document_items.quantity), 0) as manual_export_quantity')
            ->where('inventory_documents.type', 'export')
            ->where('inventory_documents.status', 'completed')
            ->groupByRaw($manualExportScopeSql . ', inventory_document_items.product_id');

        if ($accountId > 0) {
            $manualExportQtySub->where('inventory_documents.account_id', $accountId);
        }

        if (Schema::hasColumn('inventory_documents', 'deleted_at')) {
            $manualExportQtySub->whereNull('inventory_documents.deleted_at');
        }

        $this->applyInventoryProductIdScope($manualExportQtySub, 'inventory_document_items.product_id', $request);
        $this->applyDateRange($manualExportQtySub, 'inventory_documents.document_date', $request);

        $shipmentExportQtySub = DB::table('shipment_items')
            ->join('shipments', 'shipments.id', '=', 'shipment_items.shipment_id')
            ->join('order_items', 'order_items.id', '=', 'shipment_items.order_item_id')
            ->join('orders', 'orders.id', '=', 'shipments.order_id')
            ->selectRaw('shipments.order_id')
            ->selectRaw('COALESCE(order_items.actual_product_id, order_items.product_id) AS product_id')
            ->selectRaw('COALESCE(SUM(shipment_items.qty), 0) as automatic_export_quantity')
            ->where(function ($builder) {
                $builder
                    ->whereNotNull('order_items.actual_product_id')
                    ->orWhereNotNull('order_items.product_id');
            })
            ->groupBy('shipments.order_id')
            ->groupByRaw('COALESCE(order_items.actual_product_id, order_items.product_id)');

        $this->applyInventoryProductIdScope($shipmentExportQtySub, 'COALESCE(order_items.actual_product_id, order_items.product_id)', $request);
        $this->applyExportEligibleOrderScope(
            $shipmentExportQtySub,
            $request,
            'COALESCE(shipments.shipped_at, shipments.out_for_delivery_at, shipments.created_at, orders.shipping_dispatched_at, orders.created_at)'
        );
        $this->applyActiveShipmentFilters($shipmentExportQtySub, 'shipments');

        $legacyAutomaticExportQtySub = OrderItem::query()
            ->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->selectRaw('orders.id as order_id')
            ->selectRaw('COALESCE(order_items.actual_product_id, order_items.product_id) AS product_id')
            ->selectRaw('COALESCE(SUM(order_items.quantity), 0) as automatic_export_quantity')
            ->where(function ($builder) {
                $builder
                    ->whereNotNull('order_items.actual_product_id')
                    ->orWhereNotNull('order_items.product_id');
            })
            ->groupBy('orders.id')
            ->groupByRaw('COALESCE(order_items.actual_product_id, order_items.product_id)');

        $this->applyInventoryProductIdScope($legacyAutomaticExportQtySub, 'COALESCE(order_items.actual_product_id, order_items.product_id)', $request);
        $this->applyExportEligibleOrderScope(
            $legacyAutomaticExportQtySub,
            $request,
            'COALESCE(orders.shipping_dispatched_at, orders.created_at)'
        );

        $legacyAutomaticExportQtySub
            ->where(function ($builder) {
                $builder
                    ->where('orders.type', 'inventory_export')
                    ->orWhere(function ($trackingQuery) {
                        $trackingQuery
                            ->whereNotNull('orders.shipping_tracking_code')
                            ->where('orders.shipping_tracking_code', '!=', '');
                    })
                    ->orWhereExists(function ($shipmentQuery) {
                        $shipmentQuery
                            ->select(DB::raw(1))
                            ->from('shipments')
                            ->whereColumn('shipments.order_id', 'orders.id');

                        $this->applyActiveShipmentFilters($shipmentQuery, 'shipments');
                    });
            })
            ->whereNotExists(function ($shipmentItemQuery) {
                $shipmentItemQuery
                    ->select(DB::raw(1))
                    ->from('shipment_items')
                    ->join('shipments', 'shipments.id', '=', 'shipment_items.shipment_id')
                    ->whereColumn('shipments.order_id', 'orders.id');

                $this->applyActiveShipmentFilters($shipmentItemQuery, 'shipments');
            });

        $automaticExportQtySub = DB::query()
            ->fromSub(
                DB::query()
                    ->fromSub($shipmentExportQtySub, 'shipment_exports')
                    ->selectRaw('order_id, product_id, automatic_export_quantity')
                    ->unionAll(
                        DB::query()
                            ->fromSub($legacyAutomaticExportQtySub, 'legacy_automatic_exports')
                            ->selectRaw('order_id, product_id, automatic_export_quantity')
                    ),
                'automatic_export_sources'
            )
            ->selectRaw('order_id')
            ->selectRaw('product_id')
            ->selectRaw('COALESCE(SUM(automatic_export_quantity), 0) as automatic_export_quantity')
            ->groupBy('order_id', 'product_id');

        $exportKeysSub = DB::query()
            ->fromSub(
                DB::query()
                    ->fromSub($manualExportQtySub, 'manual_export_keys')
                    ->selectRaw('order_id, product_id')
                    ->union(
                        DB::query()
                            ->fromSub($automaticExportQtySub, 'automatic_export_keys')
                            ->selectRaw('order_id, product_id')
                    ),
                'export_keys'
            )
            ->selectRaw('order_id')
            ->selectRaw('product_id');

        return DB::query()
            ->fromSub($exportKeysSub, 'export_keys')
            ->leftJoinSub($manualExportQtySub, 'manual_exports', function ($join) {
                $join
                    ->on('manual_exports.order_id', '=', 'export_keys.order_id')
                    ->on('manual_exports.product_id', '=', 'export_keys.product_id');
            })
            ->leftJoinSub($automaticExportQtySub, 'automatic_exports', function ($join) {
                $join
                    ->on('automatic_exports.order_id', '=', 'export_keys.order_id')
                    ->on('automatic_exports.product_id', '=', 'export_keys.product_id');
            })
            ->selectRaw('export_keys.product_id')
            ->selectRaw('COALESCE(SUM(GREATEST(COALESCE(manual_exports.manual_export_quantity, 0), COALESCE(automatic_exports.automatic_export_quantity, 0))), 0) as total_exported')
            ->groupBy('export_keys.product_id');
    }

    private function buildRecentOutboundQuantitySubquery(Request $request, int $days)
    {
        $trackingDays = max($days, 1);
        $today = now();
        $toDate = $today->toDateString();
        $fromDate = $today->copy()->subDays($trackingDays - 1)->toDateString();
        $recentRequest = $request->duplicate(
            array_merge($request->query->all(), [
                'date_from' => $fromDate,
                'date_to' => $toDate,
            ]),
            array_merge($request->request->all(), [
                'date_from' => $fromDate,
                'date_to' => $toDate,
            ]),
        );

        $recentRequest->setUserResolver($request->getUserResolver());
        $recentRequest->setRouteResolver($request->getRouteResolver());

        return DB::query()
            ->fromSub($this->buildExportQuantitySubquery($recentRequest), 'recent_export_totals')
            ->selectRaw('recent_export_totals.product_id')
            ->selectRaw('COALESCE(SUM(recent_export_totals.total_exported), 0) as recent_outbound_quantity')
            ->groupBy('recent_export_totals.product_id');
    }

    private function buildExportAdjustmentQuantitySubquery(Request $request)
    {
        $query = \App\Models\InventoryDocumentItem::query()
            ->join('inventory_documents', 'inventory_documents.id', '=', 'inventory_document_items.inventory_document_id')
            ->selectRaw('inventory_document_items.product_id')
            ->selectRaw("
                COALESCE(SUM(
                    CASE
                        WHEN inventory_document_items.direction = 'in'
                            THEN inventory_document_items.quantity
                        WHEN inventory_document_items.direction = 'out'
                            THEN -inventory_document_items.quantity
                        ELSE 0
                    END
                ), 0) as total_export_adjusted
            ")
            ->where('inventory_documents.type', 'adjustment')
            ->where('inventory_documents.adjustment_kind', InventoryDocument::ADJUSTMENT_KIND_EXPORT)
            ->where('inventory_document_items.stock_bucket', 'sellable')
            ->groupBy('inventory_document_items.product_id');

        if (Schema::hasColumn('inventory_documents', 'deleted_at')) {
            $query->whereNull('inventory_documents.deleted_at');
        }

        $this->applyInventoryProductIdScope($query, 'inventory_document_items.product_id', $request);
        $this->applyDateRange($query, 'inventory_documents.document_date', $request);

        return $query;
    }

    private function buildPendingOutboundQuantitySubquery(Request $request)
    {
        $accountId = (int) ($this->inventoryAccountId($request) ?? 0);

        $manualExportQtySub = \App\Models\InventoryDocumentItem::query()
            ->join('inventory_documents', 'inventory_documents.id', '=', 'inventory_document_items.inventory_document_id')
            ->selectRaw('inventory_documents.reference_id as order_id')
            ->selectRaw('inventory_document_items.product_id')
            ->selectRaw('COALESCE(SUM(inventory_document_items.quantity), 0) as exported_quantity')
            ->where('inventory_documents.type', 'export')
            ->whereIn('inventory_documents.status', ['draft', 'completed'])
            ->where('inventory_documents.reference_type', 'order')
            ->whereNotNull('inventory_documents.reference_id')
            ->groupBy('inventory_documents.reference_id', 'inventory_document_items.product_id');

        if ($accountId > 0) {
            $manualExportQtySub->where('inventory_documents.account_id', $accountId);
        }

        if (Schema::hasColumn('inventory_documents', 'deleted_at')) {
            $manualExportQtySub->whereNull('inventory_documents.deleted_at');
        }

        $this->applyInventoryProductIdScope($manualExportQtySub, 'inventory_document_items.product_id', $request);

        $pendingOrderItemsSub = OrderItem::query()
            ->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->selectRaw('order_items.order_id')
            ->selectRaw('COALESCE(order_items.actual_product_id, order_items.product_id) AS product_id')
            ->selectRaw('COALESCE(SUM(order_items.quantity), 0) as ordered_quantity')
            ->where(function ($builder) {
                $builder
                    ->whereNotNull('order_items.actual_product_id')
                    ->orWhereNotNull('order_items.product_id');
            })
            ->groupBy('order_items.order_id')
            ->groupByRaw('COALESCE(order_items.actual_product_id, order_items.product_id)');

        $this->applyInventoryProductIdScope($pendingOrderItemsSub, 'COALESCE(order_items.actual_product_id, order_items.product_id)', $request);
        $this->applyPendingOutboundEligibleOrderScope($pendingOrderItemsSub, $request);

        return DB::query()
            ->fromSub($pendingOrderItemsSub, 'pending_order_items')
            ->leftJoinSub($manualExportQtySub, 'manual_exports', function ($join) {
                $join
                    ->on('manual_exports.order_id', '=', 'pending_order_items.order_id')
                    ->on('manual_exports.product_id', '=', 'pending_order_items.product_id');
            })
            ->selectRaw('pending_order_items.product_id')
            ->selectRaw('COALESCE(SUM(GREATEST(pending_order_items.ordered_quantity - COALESCE(manual_exports.exported_quantity, 0), 0)), 0) as pending_export_quantity')
            ->groupBy('pending_order_items.product_id');
    }

    private function buildPendingReturnQuantitySubquery(Request $request)
    {
        $pendingReturnItemsSub = OrderItem::query()
            ->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->selectRaw('order_items.order_id')
            ->selectRaw('COALESCE(order_items.actual_product_id, order_items.product_id) AS product_id')
            ->selectRaw('COALESCE(SUM(order_items.quantity), 0) as pending_return_quantity')
            ->where(function ($builder) {
                $builder
                    ->whereNotNull('order_items.actual_product_id')
                    ->orWhereNotNull('order_items.product_id');
            })
            ->groupBy('order_items.order_id')
            ->groupByRaw('COALESCE(order_items.actual_product_id, order_items.product_id)');

        $this->applyInventoryProductIdScope($pendingReturnItemsSub, 'COALESCE(order_items.actual_product_id, order_items.product_id)', $request);
        $this->applyPendingReturnEligibleOrderScope($pendingReturnItemsSub, $request);

        return DB::query()
            ->fromSub($pendingReturnItemsSub, 'pending_return_items')
            ->selectRaw('pending_return_items.product_id')
            ->selectRaw('COALESCE(SUM(pending_return_items.pending_return_quantity), 0) as pending_return_quantity')
            ->groupBy('pending_return_items.product_id');
    }

    private function applyExportEligibleOrderScope($query, Request $request, $dateColumn): void
    {
        $accountIds = $this->inventoryOrderAccountIds($request);

        if (!empty($accountIds)) {
            $query->whereIn('orders.account_id', $accountIds);
        }

        if (Schema::hasColumn('orders', 'deleted_at')) {
            $query->whereNull('orders.deleted_at');
        }

        $query->where(function ($builder) {
            $builder
                ->where('orders.order_kind', Order::KIND_OFFICIAL)
                ->orWhereNull('orders.order_kind')
                ->orWhere('orders.order_kind', '');
        });

        $this->applyExportInvalidStatusFilter($query, 'orders.status');
        $this->applyDateRangeExpression($query, $dateColumn, $request);
    }

    private function applyPendingOutboundEligibleOrderScope($query, Request $request): void
    {
        $accountIds = $this->inventoryOrderAccountIds($request);

        if (!empty($accountIds)) {
            $query->whereIn('orders.account_id', $accountIds);
        }

        if (Schema::hasColumn('orders', 'deleted_at')) {
            $query->whereNull('orders.deleted_at');
        }

        $query->where(function ($builder) {
            $builder
                ->where('orders.order_kind', Order::KIND_OFFICIAL)
                ->orWhereNull('orders.order_kind')
                ->orWhere('orders.order_kind', '');
        });

        $this->applyPendingOutboundInvalidStatusFilter($query, 'orders.status');
        $this->applyDateRange($query, 'orders.created_at', $request);

        $query
            ->where(function ($builder) {
                $builder
                    ->whereNull('orders.type')
                    ->orWhere('orders.type', '!=', 'inventory_export');
            })
            ->where(function ($builder) {
                $builder
                    ->whereNull('orders.shipping_tracking_code')
                    ->orWhere('orders.shipping_tracking_code', '');
            })
            ->whereNotExists(function ($shipmentQuery) {
                $shipmentQuery
                    ->select(DB::raw(1))
                    ->from('shipments')
                    ->whereColumn('shipments.order_id', 'orders.id');

                $this->applyActiveShipmentFilters($shipmentQuery, 'shipments');
            });
    }

    private function applyPendingReturnEligibleOrderScope($query, Request $request): void
    {
        $accountIds = $this->inventoryOrderAccountIds($request);

        if (!empty($accountIds)) {
            $query->whereIn('orders.account_id', $accountIds);
        }

        if (Schema::hasColumn('orders', 'deleted_at')) {
            $query->whereNull('orders.deleted_at');
        }

        $query->where(function ($builder) {
            $builder
                ->where('orders.order_kind', Order::KIND_OFFICIAL)
                ->orWhereNull('orders.order_kind')
                ->orWhere('orders.order_kind', '');
        });

        $query
            ->where(function ($builder) {
                $builder
                    ->whereNull('orders.type')
                    ->orWhere('orders.type', '!=', 'inventory_export');
            })
            ->whereIn('orders.status', [
                'pending_return',
                'returned',
                OrderStatusCatalog::PARTIAL_DELIVERY_CODE,
            ]);

        $this->orderInventorySlipService->applyAutomaticReturnSlipStartScope($query, 'orders');
        $this->orderInventorySlipService->applyReturnSlipStateFilter($query, 'missing');
        $this->applyDateRange($query, 'orders.created_at', $request);
    }

    private function applyActiveShipmentFilters($query, string $shipmentTable = 'shipments'): void
    {
        if (Schema::hasColumn('shipments', 'deleted_at')) {
            $query->whereNull("{$shipmentTable}.deleted_at");
        }

        $query->whereNotIn("{$shipmentTable}.shipment_status", ['canceled']);
    }

    private function applyPendingOutboundInvalidStatusFilter($query, string $column): void
    {
        $statusExpression = "LOWER(COALESCE({$column}, ''))";

        foreach ([
            'cancel',
            'canceled',
            'cancelled',
            'return',
            'returned',
            'returning',
            'pending return',
            'pending_return',
            'completed',
            'draft',
            'nhap',
            'huy',
            'hoan',
            'void',
        ] as $keyword) {
            $query->whereRaw($statusExpression . ' NOT LIKE ?', ['%' . $keyword . '%']);
        }
    }

    private function applyExportInvalidStatusFilter($query, string $column): void
    {
        $statusExpression = "LOWER(COALESCE({$column}, ''))";

        foreach ([
            'cancel',
            'canceled',
            'cancelled',
            'draft',
            'nhap',
            'huy',
            'void',
        ] as $keyword) {
            $query->whereRaw($statusExpression . ' NOT LIKE ?', ['%' . $keyword . '%']);
        }
    }

    private function applyInventoryTrackingFilter($query, Request $request, string $trackingDemandQtySql, string $trackingDailyAverageSql): void
    {
        $trackingModes = $this->requestStringList($request, 'tracking_mode');
        if (!$request->boolean('tracking_mode') && !in_array('1', $trackingModes, true)) {
            return;
        }

        $query->whereRaw($trackingDemandQtySql . ' > 0');

        $dailyMinimum = $this->inventoryTrackingDailyMinimum($request);
        if ($dailyMinimum > 0) {
            $query->whereRaw($trackingDailyAverageSql . ' >= ?', [$dailyMinimum]);
        }
    }

    private function inventoryTrackingDailyMinimum(Request $request): float
    {
        $rawValue = trim(str_replace(',', '.', (string) $request->input('tracking_daily_min', '1')));
        if ($rawValue === '' || !is_numeric($rawValue)) {
            return 1.0;
        }

        return max((float) $rawValue, 0.0);
    }

    private function requestStringList(Request $request, string $key): array
    {
        $value = $request->input($key, []);
        if (!is_array($value)) {
            $value = explode(',', (string) $value);
        }

        return collect($value)
            ->flatten()
            ->map(fn ($item) => trim((string) $item))
            ->filter(fn ($item) => $item !== '')
            ->unique()
            ->values()
            ->all();
    }

    private function inventoryProductIdsFromRequest(Request $request): array
    {
        $requestedIds = $request->input('ids', []);
        if (!is_array($requestedIds)) {
            $requestedIds = explode(',', (string) $requestedIds);
        }

        return collect($requestedIds)
            ->map(fn ($id) => (int) $id)
            ->filter()
            ->unique()
            ->values()
            ->all();
    }

    private function applyInventoryProductIdScope($query, string $column, Request $request): void
    {
        $productIds = $this->inventoryProductIdsFromRequest($request);
        if (empty($productIds)) {
            return;
        }

        $target = preg_match('/^[A-Za-z0-9_.]+$/', $column) === 1 ? $column : DB::raw($column);
        $query->whereIn($target, $productIds);
    }

    private function applyInventoryProductFilters($query, Request $request): void
    {
        if ($request->boolean('trash')) {
            $query->onlyTrashed();
        }

        $productIds = $this->inventoryProductIdsFromRequest($request);
        if (!empty($productIds)) {
            $query->whereIn('products.id', $productIds);
        }

        if ($request->boolean('import_starred') || $request->boolean('inventory_import_starred')) {
            $this->whereInventoryProductOrRelatedImportStarred($query);
        }

        $supplierIdForCodeSearch = null;
        if ($request->filled('supplier_id') && $request->input('supplier_id') !== 'unassigned') {
            $supplierIdForCodeSearch = (int) $request->input('supplier_id');
        }

        $search = trim((string) ($request->input('quick_search') ?? $request->input('search') ?? ''));
        if ($search !== '') {
            $this->applyInventoryProductSearch($query, $search, $supplierIdForCodeSearch);
        }

        if ($request->filled('sku')) {
            $sku = trim((string) $request->input('sku'));
            $query->where(function ($builder) use ($sku, $supplierIdForCodeSearch) {
                $builder
                    ->where('products.sku', 'like', '%' . $sku . '%')
                    ->orWhereHas('variations', function ($variationQuery) use ($sku) {
                        $variationQuery
                            ->where('products.sku', 'like', '%' . $sku . '%');
                    })
                    ->orWhereHas('parentConfigurable', function ($parentQuery) use ($sku) {
                        $parentQuery->where('products.sku', 'like', '%' . $sku . '%');
                    })
                    ->orWhereHas('supplierPrices', function ($priceQuery) use ($sku, $supplierIdForCodeSearch) {
                        if ($supplierIdForCodeSearch) {
                            $priceQuery->where('supplier_id', $supplierIdForCodeSearch);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $sku . '%');
                    })
                    ->orWhereHas('variations.supplierPrices', function ($priceQuery) use ($sku, $supplierIdForCodeSearch) {
                        if ($supplierIdForCodeSearch) {
                            $priceQuery->where('supplier_id', $supplierIdForCodeSearch);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $sku . '%');
                    })
                    ->orWhereHas('parentConfigurable.supplierPrices', function ($priceQuery) use ($sku, $supplierIdForCodeSearch) {
                        if ($supplierIdForCodeSearch) {
                            $priceQuery->where('supplier_id', $supplierIdForCodeSearch);
                        }

                        $priceQuery->where('supplier_product_code', 'like', '%' . $sku . '%');
                    });
            });
        }

        if ($request->filled('name')) {
            $name = trim((string) $request->input('name'));
            $query->where(function ($builder) use ($name) {
                $builder
                    ->where('products.name', 'like', '%' . $name . '%')
                    ->orWhereHas('variations', function ($variationQuery) use ($name) {
                        $variationQuery->where('products.name', 'like', '%' . $name . '%');
                    })
                    ->orWhereHas('parentConfigurable', function ($parentQuery) use ($name) {
                        $parentQuery->where('products.name', 'like', '%' . $name . '%');
                    });
            });
        }

        $statusValues = array_values(array_intersect($this->requestStringList($request, 'status'), ['active', 'inactive']));
        if (!empty($statusValues)) {
            $statusBooleans = [];
            if (in_array('active', $statusValues, true)) {
                $statusBooleans[] = true;
            }
            if (in_array('inactive', $statusValues, true)) {
                $statusBooleans[] = false;
            }

            if (!empty($statusBooleans)) {
                $query->whereIn('products.status', array_values(array_unique($statusBooleans)));
            }
        }

        $costSources = array_values(array_intersect($this->requestStringList($request, 'cost_source'), ['expected', 'actual', 'empty']));
        if (!empty($costSources)) {
            $query->where(function ($sourceQuery) use ($costSources) {
                if (in_array('expected', $costSources, true)) {
                    $sourceQuery->orWhere(function ($itemQuery) {
                        $itemQuery->whereNull('products.cost_price')->whereNotNull('products.expected_cost');
                    });
                }
                if (in_array('actual', $costSources, true)) {
                    $sourceQuery->orWhereNotNull('products.cost_price');
                }
                if (in_array('empty', $costSources, true)) {
                    $sourceQuery->orWhere(function ($itemQuery) {
                        $itemQuery->whereNull('products.cost_price')->whereNull('products.expected_cost');
                    });
                }
            });
        }

        $categoryIds = array_values(array_filter(
            $this->requestStringList($request, 'category_id'),
            fn ($categoryId) => $categoryId === 'uncategorized' || (int) $categoryId > 0
        ));
        if (!empty($categoryIds)) {
            $query->where(function ($categoryQuery) use ($categoryIds) {
                foreach ($categoryIds as $categoryId) {
                    if ($categoryId === 'uncategorized') {
                        $categoryQuery->orWhereNull('products.category_id');
                        continue;
                    }

                    $numericCategoryId = (int) $categoryId;
                    if ($numericCategoryId <= 0) {
                        continue;
                    }

                    $categoryQuery->orWhere(function ($itemQuery) use ($numericCategoryId) {
                        $this->whereInventoryProductOrParentMatchesCategory($itemQuery, $numericCategoryId);
                    });
                }
            });
        }

        $this->applyInventoryProductAttributeFilters($query, $request);

        if ($request->filled('supplier_id')) {
            $supplierId = $request->input('supplier_id');
            if ($supplierId === 'unassigned') {
                $query
                    ->whereNull('products.supplier_id')
                    ->whereDoesntHave('suppliers')
                    ->whereDoesntHave('supplierPrices');
            } else {
                $this->applyInventorySupplierScopeFilter($query, (int) $supplierId);
            }
        }

        if ($request->boolean('missing_purchase_price')) {
            $query->whereDoesntHave('supplierPrices', function ($priceQuery) {
                $priceQuery
                    ->whereNotNull('unit_cost')
                    ->where('unit_cost', '>', 0);
            });
        }

        if ($request->boolean('multiple_suppliers')) {
            $query->where(function ($builder) {
                $builder
                    ->has('suppliers', '>', 1)
                    ->orWhereIn('products.id', function ($subQuery) {
                        $subQuery
                            ->from('supplier_product_prices')
                            ->select('product_id')
                            ->groupBy('product_id')
                            ->havingRaw('COUNT(DISTINCT supplier_id) > 1');
                    });
            });
        }

        $types = $this->requestStringList($request, 'type');
        if (!empty($types)) {
            $query->whereIn('products.type', $types);
        }

        $variantScopes = array_values(array_intersect($this->requestStringList($request, 'variant_scope'), ['has_variants', 'no_variants', 'only_variants', 'roots', 'parents_only']));
        if (!empty($variantScopes)) {
            $query->where(function ($scopeQuery) use ($variantScopes) {
                foreach ($variantScopes as $variantScope) {
                    if ($variantScope === 'has_variants') {
                        $scopeQuery->orWhere(function ($itemQuery) {
                            $itemQuery->whereHas('variations');
                        });
                    } elseif ($variantScope === 'no_variants') {
                        $scopeQuery->orWhere(function ($itemQuery) {
                            $itemQuery->whereDoesntHave('variations');
                        });
                    } elseif ($variantScope === 'only_variants') {
                        $scopeQuery->orWhere(function ($itemQuery) {
                            $itemQuery->whereHas('parentConfigurable');
                        });
                    } elseif (in_array($variantScope, ['roots', 'parents_only'], true)) {
                        $scopeQuery->orWhere(function ($itemQuery) {
                            $itemQuery->whereDoesntHave('parentConfigurable');
                        });
                    }
                }
            });
        }

        if ($request->filled('has_variants')) {
            if ($request->boolean('has_variants')) {
                $query->whereHas('variations');
            } else {
                $query->whereDoesntHave('variations');
            }
        }
    }

    private function whereInventoryProductOrParentMatchesCategory($query, int $categoryId): void
    {
        $query->where(function ($categoryQuery) use ($categoryId) {
            $categoryQuery
                ->where(function ($directCategoryQuery) use ($categoryId) {
                    $directCategoryQuery
                        ->whereNotExists(function ($parentLinkQuery) {
                            $parentLinkQuery
                                ->select(DB::raw(1))
                                ->from('product_links as inventory_own_parent_links')
                                ->whereColumn('inventory_own_parent_links.linked_product_id', 'products.id')
                                ->where('inventory_own_parent_links.link_type', 'super_link');
                        })
                        ->where(function ($ownCategoryQuery) use ($categoryId) {
                            $ownCategoryQuery
                                ->where('products.category_id', $categoryId)
                                ->orWhereExists(function ($pivotQuery) use ($categoryId) {
                                    $pivotQuery
                                        ->select(DB::raw(1))
                                        ->from('category_product')
                                        ->whereColumn('category_product.product_id', 'products.id')
                                        ->where('category_product.item_type', 'product')
                                        ->where('category_product.category_id', $categoryId);
                                });
                        });
                })
                ->orWhereExists(function ($parentQuery) use ($categoryId) {
                    $parentQuery
                        ->select(DB::raw(1))
                        ->from('product_links as inventory_parent_links')
                        ->join('products as inventory_parent_products', 'inventory_parent_products.id', '=', 'inventory_parent_links.product_id')
                        ->whereColumn('inventory_parent_links.linked_product_id', 'products.id')
                        ->where('inventory_parent_links.link_type', 'super_link')
                        ->whereNull('inventory_parent_products.deleted_at')
                        ->where(function ($parentCategoryQuery) use ($categoryId) {
                            $parentCategoryQuery
                                ->where('inventory_parent_products.category_id', $categoryId)
                                ->orWhereExists(function ($parentPivotQuery) use ($categoryId) {
                                    $parentPivotQuery
                                        ->select(DB::raw(1))
                                        ->from('category_product as inventory_parent_category_product')
                                        ->whereColumn('inventory_parent_category_product.product_id', 'inventory_parent_products.id')
                                        ->where('inventory_parent_category_product.item_type', 'product')
                                        ->where('inventory_parent_category_product.category_id', $categoryId);
                                });
                        });
                });
        });
    }

    private function whereInventoryProductOrRelatedImportStarred($query): void
    {
        $query->where(function ($starQuery) {
            $starQuery
                ->where('products.inventory_import_starred', true)
                ->orWhereHas('variations', function ($variationQuery) {
                    $variationQuery->where('inventory_import_starred', true);
                })
                ->orWhereHas('parentConfigurable', function ($parentQuery) {
                    $parentQuery->where('inventory_import_starred', true);
                });
        });
    }

    private function applyInventoryProductAttributeFilters($query, Request $request): void
    {
        $filterGroups = $this->inventoryAttributeFilterGroups($request->input('attributes', []));
        if (empty($filterGroups)) {
            return;
        }

        foreach ($filterGroups as $filterGroup) {
            $attributeId = (int) $filterGroup['attribute_id'];
            $values = $filterGroup['values'];

            $query->where(function ($attributeQuery) use ($attributeId, $values) {
                $this->whereInventoryProductOrParentMatchesAttribute($attributeQuery, $attributeId, $values);
            });
        }
    }

    private function inventoryAttributeFilterGroups($inputAttributes): array
    {
        if (!is_array($inputAttributes) || empty($inputAttributes)) {
            return [];
        }

        return collect($inputAttributes)
            ->map(function ($values, $attributeId) {
                if (!is_numeric($attributeId)) {
                    return null;
                }

                $normalizedValues = collect(is_array($values) ? $values : explode(',', (string) $values))
                    ->map(function ($value) {
                        if (!is_scalar($value)) {
                            return null;
                        }

                        return trim((string) $value);
                    })
                    ->filter(fn ($value) => $value !== null && $value !== '')
                    ->unique()
                    ->values()
                    ->all();

                if (empty($normalizedValues)) {
                    return null;
                }

                return [
                    'attribute_id' => (int) $attributeId,
                    'values' => $normalizedValues,
                ];
            })
            ->filter()
            ->values()
            ->all();
    }

    private function whereInventoryProductOrParentMatchesAttribute($query, int $attributeId, array $values): void
    {
        $query->where(function ($attributeQuery) use ($attributeId, $values) {
            $attributeQuery
                ->whereHas('attributeValues', function (Builder $attributeValueQuery) use ($attributeId, $values) {
                    $this->applyInventoryAttributeValueConstraint($attributeValueQuery, $attributeId, $values);
                })
                ->orWhereHas('variations.attributeValues', function (Builder $attributeValueQuery) use ($attributeId, $values) {
                    $this->applyInventoryAttributeValueConstraint($attributeValueQuery, $attributeId, $values);
                })
                ->orWhere(function ($parentFallbackQuery) use ($attributeId, $values) {
                    $parentFallbackQuery
                        ->whereDoesntHave('attributeValues', function (Builder $ownAttributeQuery) use ($attributeId) {
                            $ownAttributeQuery->where('attribute_id', $attributeId);
                        })
                        ->whereHas('parentConfigurable.attributeValues', function (Builder $attributeValueQuery) use ($attributeId, $values) {
                            $this->applyInventoryAttributeValueConstraint($attributeValueQuery, $attributeId, $values);
                        });
                });
        });
    }

    private function applyInventoryAttributeValueConstraint(Builder $query, int $attributeId, array $values): void
    {
        $exactValueCandidates = $this->buildInventoryExactAttributeValueCandidates($values);
        $normalizedValueCandidates = collect($values)
            ->map(fn ($value) => $this->normalizeInventoryAttributeFilterValue((string) $value))
            ->filter(fn ($value) => $value !== '')
            ->unique()
            ->values()
            ->all();

        if (empty($exactValueCandidates) && empty($normalizedValueCandidates)) {
            $query->whereRaw('1 = 0');
            return;
        }

        $normalizedValueExpression = $this->normalizedInventoryAttributeFilterExpression('value');

        $query
            ->where('attribute_id', $attributeId)
            ->where(function (Builder $valueQuery) use ($exactValueCandidates, $normalizedValueCandidates, $normalizedValueExpression) {
                foreach ($exactValueCandidates as $candidate) {
                    $valueQuery->orWhere('value', $candidate);
                }

                foreach ($normalizedValueCandidates as $candidate) {
                    $valueQuery->orWhereRaw("{$normalizedValueExpression} = ?", [$candidate]);
                }
            });
    }

    private function buildInventoryExactAttributeValueCandidates(array $values): array
    {
        return collect($values)
            ->flatMap(function ($value) {
                $normalizedValue = trim((string) $value);
                if ($normalizedValue === '') {
                    return [];
                }

                return [
                    $normalizedValue,
                    json_encode([$normalizedValue]),
                    json_encode([$normalizedValue], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                ];
            })
            ->filter(fn ($value) => is_string($value) && trim($value) !== '')
            ->unique()
            ->values()
            ->all();
    }

    private function normalizedInventoryAttributeFilterExpression(string $column): string
    {
        $expression = "TRIM(COALESCE({$column}, ''))";
        $expression = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE({$expression}, '[', ''), ']', ''), '{', ''), '}', ''), '\"', '')";

        return "LOWER({$expression})";
    }

    private function normalizeInventoryAttributeFilterValue(string $value): string
    {
        return (string) Str::of($value)
            ->lower()
            ->ascii()
            ->replace(['[', ']', '{', '}', '"'], ' ')
            ->replaceMatches('/\s+/', ' ')
            ->trim();
    }

    private function inventoryProductSummary($query): array
    {
        $summary = DB::query()
            ->fromSub($query, 'inventory_products')
            ->selectRaw('COUNT(*) as total_products')
            ->selectRaw('COALESCE(SUM(total_imported), 0) as total_imported')
            ->selectRaw('COALESCE(SUM(total_exported), 0) as total_exported')
            ->selectRaw('COALESCE(SUM(total_returned), 0) as total_returned')
            ->selectRaw('COALESCE(SUM(total_damaged), 0) as total_damaged')
            ->selectRaw('COALESCE(SUM(total_adjusted), 0) as total_adjusted')
            ->selectRaw('COALESCE(SUM(GREATEST(computed_stock, 0)), 0) as total_stock')
            ->selectRaw('COALESCE(SUM(pending_export_quantity), 0) as total_pending_export')
            ->selectRaw('COALESCE(SUM(pending_return_quantity), 0) as total_pending_return')
            ->selectRaw('COALESCE(SUM(GREATEST(actual_stock, 0)), 0) as total_actual_stock')
            ->selectRaw('COALESCE(SUM(damaged_quantity), 0) as total_damaged_stock')
            ->selectRaw('COALESCE(SUM(inventory_value), 0) as total_inventory_value')
            ->selectRaw('COALESCE(SUM(inventory_value_with_negative), 0) as total_inventory_value_with_negative')
            ->selectRaw('COALESCE(SUM(recent_outbound_quantity), 0) as total_recent_outbound_quantity')
            ->selectRaw('COALESCE(SUM(tracking_demand_quantity), 0) as total_tracking_demand_quantity')
            ->selectRaw('COALESCE(SUM(CASE WHEN tracking_demand_quantity > 0 THEN 1 ELSE 0 END), 0) as tracking_active_products')
            ->selectRaw('COALESCE(SUM(CASE WHEN tracking_needs_restock = 1 THEN 1 ELSE 0 END), 0) as tracking_needs_restock_products')
            ->first();

        return [
            'total_products' => (int) ($summary->total_products ?? 0),
            'total_imported' => InventoryQuantity::normalize($summary->total_imported ?? 0),
            'total_exported' => InventoryQuantity::normalize($summary->total_exported ?? 0),
            'total_returned' => InventoryQuantity::normalize($summary->total_returned ?? 0),
            'total_damaged' => InventoryQuantity::normalize($summary->total_damaged ?? 0),
            'total_adjusted' => InventoryQuantity::normalize($summary->total_adjusted ?? 0),
            'total_stock' => InventoryQuantity::normalize($summary->total_stock ?? 0),
            'total_pending_export' => InventoryQuantity::normalize($summary->total_pending_export ?? 0),
            'total_pending_return' => InventoryQuantity::normalize($summary->total_pending_return ?? 0),
            'total_actual_stock' => InventoryQuantity::normalize($summary->total_actual_stock ?? 0),
            'total_sellable_stock' => InventoryQuantity::normalize($summary->total_actual_stock ?? 0),
            'total_damaged_stock' => InventoryQuantity::normalize($summary->total_damaged_stock ?? 0),
            'total_inventory_value' => round((float) ($summary->total_inventory_value ?? 0), 2),
            'total_inventory_value_with_negative' => round((float) ($summary->total_inventory_value_with_negative ?? 0), 2),
            'tracking_window_days' => self::INVENTORY_TRACKING_WINDOW_DAYS,
            'total_recent_outbound_quantity' => InventoryQuantity::normalize($summary->total_recent_outbound_quantity ?? 0),
            'total_tracking_demand_quantity' => InventoryQuantity::normalize($summary->total_tracking_demand_quantity ?? 0),
            'tracking_active_products' => (int) ($summary->tracking_active_products ?? 0),
            'tracking_needs_restock_products' => (int) ($summary->tracking_needs_restock_products ?? 0),
        ];
    }

    private function applySupplierImportDateFilter($query, Request $request): void
    {
        $this->applyDateRange($query, 'imports.import_date', $request);

        if ($request->filled('month')) {
            $month = trim((string) $request->input('month'));
            if (preg_match('/^\\d{4}-\\d{2}$/', $month) === 1) {
                [$year, $monthNumber] = explode('-', $month);
                $query->whereYear('imports.import_date', (int) $year)
                    ->whereMonth('imports.import_date', (int) $monthNumber);
            }
        }
    }

    private function completedImportStatusForStockCount(int $accountId): InventoryImportStatus
    {
        $status = InventoryImportStatus::query()
            ->where('affects_inventory', true)
            ->where('is_active', true)
            ->where(function ($query) use ($accountId) {
                if ($accountId > 0) {
                    $query->where('account_id', $accountId);
                }

                $query->orWhereNull('account_id');
            })
            ->orderByRaw('CASE WHEN account_id = ? THEN 0 ELSE 1 END', [$accountId])
            ->orderByRaw("CASE WHEN code = 'hoan_thanh' THEN 0 ELSE 1 END")
            ->orderBy('sort_order')
            ->orderBy('id')
            ->first();

        if (!$status) {
            throw ValidationException::withMessages([
                'mode' => ['Chưa có trạng thái phiếu nhập nào tác động tồn kho.'],
            ]);
        }

        return $status;
    }

    private function applyDateRange($query, string $column, Request $request): void
    {
        $this->applyDateRangeExpression($query, $column, $request);
    }

    private function applyDateRangeExpression($query, string $expression, Request $request): void
    {
        if ($request->filled('date_from')) {
            $query->whereRaw("({$expression}) >= ?", [
                Carbon::parse((string) $request->input('date_from'))->startOfDay()->toDateTimeString(),
            ]);
        }

        if ($request->filled('date_to')) {
            $query->whereRaw("({$expression}) < ?", [
                Carbon::parse((string) $request->input('date_to'))->addDay()->startOfDay()->toDateTimeString(),
            ]);
        }
    }

    private function supplierPriceMap(Request $request, $productIds)
    {
        if (!$request->filled('supplier_id')) {
            return collect();
        }

        return $this->supplierPriceMapBySupplierId((int) $request->input('supplier_id'), $productIds);
    }

    private function supplierPriceMapBySupplierId(int $supplierId, $productIds)
    {
        if (!$supplierId) {
            return collect();
        }

        $ids = collect($productIds)->map(fn ($id) => (int) $id)->filter()->unique()->values()->all();
        if (empty($ids)) {
            return collect();
        }

        return SupplierProductPrice::withoutGlobalScopes()
            ->where('supplier_id', $supplierId)
            ->whereIn('product_id', $ids)
            ->with(['updater:id,name'])
            ->get()
            ->keyBy('product_id');
    }

    private function latestSupplierPriceMap($productIds, array $supplierIds = [])
    {
        $ids = collect($productIds)->map(fn ($id) => (int) $id)->filter()->unique()->values()->all();
        if (empty($ids)) {
            return collect();
        }

        $latestPriceIds = SupplierProductPrice::withoutGlobalScopes()
            ->selectRaw('MAX(id)')
            ->whereIn('product_id', $ids)
            ->when(!empty($supplierIds), function ($builder) use ($supplierIds) {
                $builder->whereIn('supplier_id', $supplierIds);
            })
            ->groupBy('product_id');

        return SupplierProductPrice::withoutGlobalScopes()
            ->whereIn('id', $latestPriceIds)
            ->with(['supplier:id,name,code', 'updater:id,name'])
            ->get()
            ->keyBy('product_id');
    }

    private function validatedImportPayload(Request $request): array
    {
        $payload = $request->all();
        $payload['items'] = $this->decodeJsonArrayInput($request->input('items', $payload['items'] ?? []));
        $payload['attachments'] = $this->decodeJsonArrayInput($request->input('attachments', $payload['attachments'] ?? []));
        $payload['attachments'] = array_merge(
            is_array($payload['attachments']) ? $payload['attachments'] : [],
            $this->storeImportAttachmentFiles($request)
        );

        if (($payload['invoice_analysis_log_id'] ?? null) === '') {
            unset($payload['invoice_analysis_log_id']);
        }

        return validator($payload, [
            'supplier_id' => 'nullable|integer|exists:suppliers,id',
            'inventory_import_status_id' => 'nullable|integer|exists:inventory_import_statuses,id',
            'import_date' => 'required|date',
            'notes' => 'nullable|string|max:5000',
            'entry_mode' => 'nullable|string|max:50',
            'extra_charge_percent' => 'nullable|numeric|between:-100000,100000',
            'extra_charge_mode' => ['nullable', 'string', Rule::in(['percent', 'amount', 'mixed'])],
            'extra_charge_value' => 'nullable|numeric|between:-999999999999.99,999999999999.99',
            'extra_charge_amount' => 'nullable|numeric|between:-999999999999.99,999999999999.99',
            'invoice_analysis_log_id' => 'nullable|integer|exists:inventory_invoice_analysis_logs,id',
            'update_supplier_prices' => 'nullable|boolean',
            'status_is_manual' => 'nullable|boolean',
            'has_purchase_invoice' => 'nullable|boolean',
            'attachments' => 'nullable|array',
            'attachments.*.id' => 'nullable|integer',
            'attachments.*.file_path' => 'required|string|max:1000',
            'attachments.*.disk' => 'nullable|string|max:50',
            'attachments.*.original_name' => 'nullable|string|max:255',
            'attachments.*.mime_type' => 'nullable|string|max:150',
            'attachments.*.file_size' => 'nullable|integer|min:0',
            'attachments.*.source_type' => 'nullable|string|max:30',
            'attachments.*.invoice_analysis_log_id' => 'nullable|integer|exists:inventory_invoice_analysis_logs,id',
            'items' => 'required|array|min:1',
            'items.*.product_id' => 'required|integer|distinct|exists:products,id',
            'items.*.quantity' => 'required|numeric|min:0.001',
            'items.*.received_quantity' => 'nullable|numeric|min:0',
            'items.*.unit_cost' => 'required|numeric|min:0',
            'items.*.supplier_product_code' => 'nullable|string|max:255',
            'items.*.unit_name' => 'nullable|string|max:80',
            'items.*.update_supplier_price' => 'nullable|boolean',
            'items.*.notes' => 'nullable|string|max:1000',
            'items.*.price_notes' => 'nullable|string|max:1000',
        ], [
            'items.*.product_id.distinct' => 'Sản phẩm đã tồn tại trong phiếu nhập. Mỗi sản phẩm chỉ được chọn 1 lần.',
        ])->validate();
    }

    private function decodeJsonArrayInput($value): array
    {
        if (is_array($value)) {
            return $value;
        }

        if (!is_string($value) || trim($value) === '') {
            return [];
        }

        $decoded = json_decode($value, true);

        return is_array($decoded) ? $decoded : [];
    }

    private function importAttachmentsPayload(InventoryImport $import): array
    {
        $import->loadMissing([
            'supplier:id,name',
            'attachments' => function ($builder) {
                $builder->latest('created_at')->latest('id');
            },
            'attachments.invoiceAnalysisLog:id,status,provider',
        ]);
        $import->loadCount('attachments');

        return [
            'import' => [
                'id' => $import->id,
                'import_number' => $import->import_number,
                'import_date' => $import->import_date?->toDateString(),
                'supplier_name' => $import->supplier?->name ?: $import->supplier_name,
                'attachments_count' => (int) ($import->attachments_count ?? $import->attachments->count()),
            ],
            'attachments' => $import->attachments->values(),
        ];
    }

    private function validatedStoredImportAttachmentFiles(Request $request): array
    {
        validator([
            'attachments' => $request->file('attachments'),
            'attachment_files' => $request->file('attachment_files'),
        ], [
            'attachments.*' => 'file|max:15360|mimes:pdf,jpg,jpeg,png,webp,gif,bmp',
            'attachment_files.*' => 'file|max:15360|mimes:pdf,jpg,jpeg,png,webp,gif,bmp',
        ])->validate();

        $files = $this->storeImportAttachmentFiles($request);

        if (empty($files)) {
            throw ValidationException::withMessages([
                'attachments' => ['Vui lòng chọn ít nhất một hóa đơn dạng ảnh hoặc PDF.'],
            ]);
        }

        return $files;
    }

    private function validatedStoredImportAttachmentFile(Request $request): array
    {
        validator([
            'file' => $request->file('file'),
        ], [
            'file' => 'required|file|max:15360|mimes:pdf,jpg,jpeg,png,webp,gif,bmp',
        ])->validate();

        $file = $request->file('file');
        $path = $file->store('uploads/inventory/import-attachments', 'public');

        return [
            'disk' => 'public',
            'file_path' => $path,
            'original_name' => $file->getClientOriginalName(),
            'mime_type' => $file->getMimeType(),
            'file_size' => $file->getSize(),
        ];
    }

    private function storeImportAttachmentFiles(Request $request): array
    {
        $files = [];

        foreach (['attachments', 'attachment_files'] as $key) {
            $input = $request->file($key);
            if (!$input) {
                continue;
            }

            $stack = is_array($input) ? $input : [$input];
            array_walk_recursive($stack, function ($file) use (&$files) {
                if ($file instanceof \Illuminate\Http\UploadedFile) {
                    $path = $file->store('uploads/inventory/import-attachments', 'public');
                    $files[] = [
                        'disk' => 'public',
                        'file_path' => $path,
                        'original_name' => $file->getClientOriginalName(),
                        'mime_type' => $file->getMimeType(),
                        'file_size' => $file->getSize(),
                        'source_type' => 'manual',
                    ];
                }
            });
        }

        return $files;
    }

    private function deduplicateImportStatusesForResponse($statuses)
    {
        $seen = [];

        return collect($statuses)
            ->filter(function (InventoryImportStatus $status) use (&$seen) {
                $key = $this->importStatusResponseKey($status);
                if ($key === '' || isset($seen[$key])) {
                    return false;
                }

                $seen[$key] = true;
                return true;
            })
            ->values();
    }

    private function importStatusResponseKey(InventoryImportStatus $status): string
    {
        $code = $this->normalizeImportStatusText($status->code);
        $name = $this->normalizeImportStatusText($status->name);

        if (in_array($code, ['moi', 'new'], true) || in_array($name, ['moi', 'new'], true)) {
            return 'new';
        }

        if (in_array($code, ['hoan_thanh', 'completed', 'complete', 'done'], true) || in_array($name, ['hoan_thanh', 'completed', 'complete', 'done'], true)) {
            return 'completed';
        }

        return $code !== '' ? $code : $name;
    }

    private function normalizeImportStatusText(?string $value): string
    {
        return (string) Str::of((string) $value)
            ->ascii()
            ->lower()
            ->replaceMatches('/[^a-z0-9]+/', '_')
            ->trim('_');
    }

    private function uniqueImportStatusCode(string $name, int $accountId): string
    {
        $base = Str::slug($name, '_');
        $code = $base !== '' ? $base : 'status_' . Str::lower(Str::random(4));
        $suffix = 1;

        while (
            InventoryImportStatus::query()
                ->where(function ($builder) use ($accountId) {
                    $builder
                        ->whereNull('account_id')
                        ->orWhere('account_id', $accountId);
                })
                ->where('code', $code)
                ->exists()
        ) {
            $code = ($base !== '' ? $base : 'status') . '_' . $suffix;
            $suffix++;
        }

        return $code;
    }

    private function normalizeAdjustmentKind(?string $kind): string
    {
        return (string) $kind === InventoryDocument::ADJUSTMENT_KIND_EXPORT
            ? InventoryDocument::ADJUSTMENT_KIND_EXPORT
            : InventoryDocument::ADJUSTMENT_KIND_STOCK;
    }

    private function normalizeAdjustmentSource(?string $source, string $adjustmentKind): string
    {
        if ($adjustmentKind === InventoryDocument::ADJUSTMENT_KIND_EXPORT) {
            return InventoryDocument::ADJUSTMENT_SOURCE_RETURN_RECONCILIATION;
        }

        $normalized = trim((string) ($source ?? ''));

        return $normalized !== ''
            ? $normalized
            : InventoryDocument::ADJUSTMENT_SOURCE_MANUAL;
    }

    private function serializeAdjustmentDocumentListRow(InventoryDocument $document): array
    {
        $adjustmentKind = $this->normalizeAdjustmentKind($document->adjustment_kind ?? null);
        $adjustmentSource = $this->normalizeAdjustmentSource($document->adjustment_source ?? null, $adjustmentKind);
        $meta = is_array($document->meta) ? $document->meta : [];
        $sourceDocumentType = $meta['source_document_type'] ?? $document->parentDocument?->type;
        $sourceDocumentId = (int) ($meta['source_document_id'] ?? $document->parent_document_id ?? 0) ?: null;
        $sourceDocumentNumber = $meta['source_document_number'] ?? $document->parentDocument?->document_number;
        $sourceOrderNumbers = collect($meta['source_order_numbers'] ?? [])
            ->map(fn ($value) => trim((string) $value))
            ->filter()
            ->values()
            ->all();
        $adjustmentLines = $document->items
            ->map(function ($item) use ($adjustmentKind) {
                return $this->serializeAdjustmentDocumentLine($item, $adjustmentKind);
            })
            ->values()
            ->all();

        return [
            'id' => (int) $document->id,
            'document_number' => $document->document_number,
            'document_date' => optional($document->document_date)->toDateString(),
            'supplier_id' => $document->supplier_id ? (int) $document->supplier_id : null,
            'supplier' => $document->supplier ? [
                'id' => (int) $document->supplier->id,
                'name' => $document->supplier->name,
            ] : null,
            'notes' => $document->notes,
            'total_quantity' => InventoryQuantity::normalize($document->total_quantity ?? 0),
            'total_amount' => round((float) ($document->total_amount ?? 0), 2),
            'items_count' => (int) ($document->items_count ?? $document->items->count()),
            'adjustment_kind' => $adjustmentKind,
            'adjustment_source' => $adjustmentSource,
            'source_document_type' => $sourceDocumentType,
            'source_document_id' => $sourceDocumentId,
            'source_document_number' => $sourceDocumentNumber,
            'source_order_numbers' => $sourceOrderNumbers,
            'adjustment_lines' => $adjustmentLines,
            'can_edit' => $adjustmentKind === InventoryDocument::ADJUSTMENT_KIND_STOCK,
            'can_open_source' => $sourceDocumentType === 'return' && $sourceDocumentId !== null,
            'creator' => $document->creator ? [
                'id' => (int) $document->creator->id,
                'name' => $document->creator->name,
            ] : null,
        ];
    }

    private function serializeAdjustmentDocumentLine($item, string $adjustmentKind): array
    {
        $meta = is_array($item->meta) ? $item->meta : [];
        $differenceQuantity = array_key_exists('difference_quantity', $meta)
            ? InventoryQuantity::normalize($meta['difference_quantity'])
            : $this->signedAdjustmentDocumentLineQuantity($item);
        $oldQuantity = array_key_exists('old_quantity', $meta) ? InventoryQuantity::normalize($meta['old_quantity']) : null;
        $newQuantity = array_key_exists('new_quantity', $meta)
            ? InventoryQuantity::normalize($meta['new_quantity'])
            : ($oldQuantity !== null ? $oldQuantity + $differenceQuantity : null);
        $quantityScope = $meta['quantity_scope']
            ?? ($adjustmentKind === InventoryDocument::ADJUSTMENT_KIND_EXPORT
                ? 'export_quantity'
                : ((string) ($item->stock_bucket ?? 'sellable') === 'damaged' ? 'damaged_stock' : 'sellable_stock'));

        return [
            'id' => (int) $item->id,
            'product_id' => (int) $item->product_id,
            'product_name' => $item->product_name_snapshot ?: $item->product?->name ?: ('Product #' . (int) $item->product_id),
            'product_sku' => $item->product_sku_snapshot ?: $item->product?->sku,
            'quantity_scope' => $quantityScope,
            'old_quantity' => $oldQuantity,
            'new_quantity' => $newQuantity,
            'difference_quantity' => $differenceQuantity,
            'impact_code' => $adjustmentKind === InventoryDocument::ADJUSTMENT_KIND_EXPORT
                ? 'export_rewrite'
                : ($differenceQuantity >= 0 ? 'stock_in' : 'stock_out'),
            'stock_bucket' => (string) ($item->stock_bucket ?? 'sellable'),
            'direction' => (string) ($item->direction ?? 'in'),
            'order_breakdown' => collect($meta['source_order_breakdown'] ?? [])
                ->filter(fn ($row) => is_array($row))
                ->values()
                ->all(),
            'notes' => $item->notes,
        ];
    }

    private function signedAdjustmentDocumentLineQuantity($item): float
    {
        $quantity = abs(InventoryQuantity::normalize($item->quantity ?? 0));

        return (string) ($item->direction ?? 'in') === 'out'
            ? -$quantity
            : $quantity;
    }

    private function productStorageLocationPayload(Product $product): ?array
    {
        if (!$product->relationLoaded('storageLocation') || !$product->storageLocation) {
            return null;
        }

        $location = $product->storageLocation;
        if (!$location instanceof ProductStorageLocation) {
            return null;
        }

        $shelf = $location->relationLoaded('shelf') ? $location->shelf : null;
        $warehouse = $shelf?->relationLoaded('warehouse') ? $shelf->warehouse : null;
        $floorNumber = (int) $location->floor_number;
        $shelfName = trim((string) ($shelf?->name ?? ''));
        $shelfCode = trim((string) ($shelf?->code ?? ''));
        $shelfLabel = $shelfName !== '' ? $shelfName : $shelfCode;
        $locationCode = $shelfCode !== '' ? "{$shelfCode}-T{$floorNumber}" : '';
        $locationLabel = $shelfLabel !== '' ? "{$shelfLabel} - Tầng {$floorNumber}" : '';

        return [
            'id' => (int) $location->id,
            'product_id' => (int) $location->product_id,
            'warehouse_shelf_id' => (int) $location->warehouse_shelf_id,
            'shelf_id' => (int) $location->warehouse_shelf_id,
            'shelf_name' => $shelfName !== '' ? $shelfName : null,
            'shelf_code' => $shelfCode !== '' ? $shelfCode : null,
            'warehouse_id' => $shelf?->warehouse_id ? (int) $shelf->warehouse_id : null,
            'warehouse_name' => $warehouse?->name,
            'warehouse_code' => $warehouse?->code,
            'floor_number' => $floorNumber,
            'position_note' => $location->position_note,
            'location_code' => $locationCode,
            'location_label' => $locationLabel,
            'updated_at' => $location->updated_at,
        ];
    }

    private function inventoryProductPayload(Product $product, ?SupplierProductPrice $supplierPrice = null, $supplierPriceMap = null, bool $compact = false): array
    {
        $currentCost = $product->cost_price !== null ? (float) $product->cost_price : null;
        $expectedCost = $product->expected_cost !== null ? (float) $product->expected_cost : null;
        $costSource = $currentCost !== null ? 'current_cost' : ($expectedCost !== null ? 'expected_cost' : 'empty');
        $parentProduct = $product->relationLoaded('parentConfigurable') ? $product->parentConfigurable->first() : null;
        $variantCount = (int) ($product->variant_count ?? ($product->relationLoaded('variations') ? $product->variations->count() : 0));
        $warehouseSequence = $product->warehouse_sequence !== null && Product::usesWarehouseSequence($product->type) && $variantCount <= 0
            ? (int) $product->warehouse_sequence
            : null;
        $storageLocationPayload = $this->productStorageLocationPayload($product);
        $fallbackSupplierPrice = $supplierPrice;

        if (!$fallbackSupplierPrice && $product->relationLoaded('supplierPrices')) {
            $fallbackSupplierPrice = $product->supplierPrices
                ->first(function ($price) {
                    return filled($price->supplier_product_code) || $price->unit_cost !== null;
                });
        }

        $supplierComparisons = $compact ? [] : $this->productSupplierComparisons($product);
        $supplierPayload = $compact ? [] : $this->productSupplierPayload($product);
        $supplierIds = $compact ? [] : $this->productSupplierIds($product);
        $hasVariantRollupMetrics = array_key_exists('variant_computed_stock', $product->getAttributes());
        $usesVariantRollupMetrics = $variantCount > 0 && $hasVariantRollupMetrics;
        $totalImported = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_total_imported ?? 0) : ($product->total_imported ?? 0));
        $totalExported = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_total_exported ?? 0) : ($product->total_exported ?? 0));
        $totalReturned = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_total_returned ?? 0) : ($product->total_returned ?? 0));
        $totalDamaged = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_total_damaged ?? 0) : ($product->total_damaged ?? 0));
        $totalAdjusted = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_total_adjusted ?? 0) : ($product->total_adjusted ?? 0));
        $computedStock = $usesVariantRollupMetrics
            ? InventoryQuantity::normalize($product->variant_computed_stock ?? 0)
            : ($product->computed_stock !== null
                ? InventoryQuantity::normalize($product->computed_stock)
                : ($totalImported - $totalExported + $totalReturned - $totalDamaged + $totalAdjusted));
        $pendingExportQuantity = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_pending_export_quantity ?? 0) : ($product->pending_export_quantity ?? 0));
        $pendingReturnQuantity = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_pending_return_quantity ?? 0) : ($product->pending_return_quantity ?? 0));
        $actualStock = $usesVariantRollupMetrics
            ? InventoryQuantity::normalize($product->variant_actual_stock ?? ($computedStock - $pendingExportQuantity))
            : ($product->actual_stock !== null
                ? InventoryQuantity::normalize($product->actual_stock)
                : ($computedStock - $pendingExportQuantity));
        $recentOutboundQuantity = InventoryQuantity::normalize($usesVariantRollupMetrics ? ($product->variant_recent_outbound_quantity ?? 0) : ($product->recent_outbound_quantity ?? 0));
        $trackingDemandQuantity = InventoryQuantity::normalize($usesVariantRollupMetrics
            ? ($product->variant_tracking_demand_quantity ?? ($recentOutboundQuantity + $pendingExportQuantity))
            : ($product->tracking_demand_quantity ?? ($recentOutboundQuantity + $pendingExportQuantity)));
        $trackingDailyAverage = round((float) ($usesVariantRollupMetrics
            ? ($product->variant_tracking_daily_average ?? ($trackingDemandQuantity / self::INVENTORY_TRACKING_WINDOW_DAYS))
            : ($product->tracking_daily_average ?? ($trackingDemandQuantity / self::INVENTORY_TRACKING_WINDOW_DAYS))), 3);
        $trackingStockCoverageDays = $usesVariantRollupMetrics
            ? ($product->variant_tracking_stock_coverage_days !== null
                ? round((float) $product->variant_tracking_stock_coverage_days, 1)
                : ($trackingDailyAverage > 0 ? round(max($actualStock, 0) / $trackingDailyAverage, 1) : null))
            : ($product->tracking_stock_coverage_days !== null
                ? round((float) $product->tracking_stock_coverage_days, 1)
                : ($trackingDailyAverage > 0 ? round(max($actualStock, 0) / $trackingDailyAverage, 1) : null));
        $trackingNeedsRestock = (bool) (int) ($usesVariantRollupMetrics
            ? ($product->variant_tracking_needs_restock ?? (
                $trackingDemandQuantity > 0
                && ($actualStock <= 0 || ($trackingStockCoverageDays !== null && $trackingStockCoverageDays < 7))
            ))
            : ($product->tracking_needs_restock ?? (
                $trackingDemandQuantity > 0
                && ($actualStock <= 0 || ($trackingStockCoverageDays !== null && $trackingStockCoverageDays < 7))
            )));
        if ($trackingDemandQuantity <= 0) {
            $trackingLevel = 'slow';
            $trackingLevelLabel = "B\u{00E1}n ch\u{1EAD}m";
        } elseif ($trackingNeedsRestock) {
            $trackingLevel = 'restock';
            $trackingLevelLabel = "C\u{1EA7}n nh\u{1EAD}p";
        } elseif ($recentOutboundQuantity >= 10 || $trackingDailyAverage >= 0.7) {
            $trackingLevel = 'fast';
            $trackingLevelLabel = "B\u{00E1}n m\u{1EA1}nh";
        } else {
            $trackingLevel = 'watch';
            $trackingLevelLabel = "Theo d\u{00F5}i";
        }
        $displayCost = round((float) ($product->display_cost ?? ($currentCost ?? $expectedCost ?? 0)), 2);
        $inventoryValue = $usesVariantRollupMetrics
            ? round((float) ($product->variant_inventory_value ?? 0), 2)
            : ($product->inventory_value !== null
                ? round((float) $product->inventory_value, 2)
                : round(max($actualStock, 0) * $displayCost, 2));
        $inventoryValueWithNegative = $usesVariantRollupMetrics
            ? round((float) ($product->variant_inventory_value_with_negative ?? 0), 2)
            : ($product->inventory_value_with_negative !== null
                ? round((float) $product->inventory_value_with_negative, 2)
                : round($actualStock * $displayCost, 2));
        $stockAlert = $actualStock <= 0
            ? 'out'
            : ($actualStock <= 5 ? 'low' : 'available');

        $payload = [
            'id' => $product->id,
            'sku' => $product->sku,
            'supplier_product_code' => $supplierPrice?->supplier_product_code ?? $fallbackSupplierPrice?->supplier_product_code,
            'name' => $product->name,
            'inventory_unit_id' => $product->inventory_unit_id ? (int) $product->inventory_unit_id : null,
            'inventory_import_starred' => (bool) ($product->inventory_import_starred ?? false),
            'warehouse_sequence' => $warehouseSequence,
            'storage_location' => $storageLocationPayload,
            'storage_location_label' => $storageLocationPayload['location_label'] ?? null,
            'unit_name' => $product->relationLoaded('unit') ? $product->unit?->name : null,
            'price' => (float) ($product->price ?? 0),
            'stock_quantity' => InventoryQuantity::normalize($product->stock_quantity ?? 0),
            'damaged_quantity' => InventoryQuantity::normalize($product->damaged_quantity ?? 0),
            'status' => (bool) $product->status,
            'type' => $product->type,
            'type_label' => match ($product->type) {
                'configurable' => 'Sản phẩm có biến thể',
                'bundle' => 'Bộ sản phẩm',
                'grouped' => 'Nhóm sản phẩm',
                'virtual' => 'Sản phẩm ảo',
                'downloadable' => 'Tải về',
                default => 'Sản phẩm thường',
            },
            'category_id' => $product->category_id,
            'category_name' => $product->relationLoaded('category') ? $product->category?->name : null,
            'attribute_values' => $product->relationLoaded('attributeValues')
                ? $product->attributeValues->map(fn ($attributeValue) => [
                    'attribute_id' => (int) $attributeValue->attribute_id,
                    'value' => $attributeValue->value,
                ])->values()
                : [],
            'current_cost' => $currentCost,
            'expected_cost' => $expectedCost,
            'display_cost' => $displayCost,
            'cost_source' => $costSource,
            'price_status' => match ($costSource) {
                'current_cost' => 'Đang dùng giá vốn',
                'expected_cost' => 'Đang dùng giá dự kiến',
                default => 'Chưa có giá',
            },
            'total_imported' => $totalImported,
            'total_exported' => $totalExported,
            'total_returned' => $totalReturned,
            'total_damaged' => $totalDamaged,
            'total_adjusted' => $totalAdjusted,
            'computed_stock' => $computedStock,
            'pending_export_quantity' => $pendingExportQuantity,
            'pending_return_quantity' => $pendingReturnQuantity,
            'actual_stock' => $actualStock,
            'inventory_value' => $inventoryValue,
            'inventory_value_with_negative' => $inventoryValueWithNegative,
            'tracking_window_days' => self::INVENTORY_TRACKING_WINDOW_DAYS,
            'recent_outbound_quantity' => $recentOutboundQuantity,
            'tracking_demand_quantity' => $trackingDemandQuantity,
            'tracking_daily_average' => $trackingDailyAverage,
            'tracking_stock_coverage_days' => $trackingStockCoverageDays,
            'tracking_needs_restock' => $trackingNeedsRestock,
            'tracking_level' => $trackingLevel,
            'tracking_level_label' => $trackingLevelLabel,
            'tracking_priority_score' => round((float) ($usesVariantRollupMetrics ? ($product->variant_tracking_priority_score ?? 0) : ($product->tracking_priority_score ?? 0)), 3),
            'stock_alert' => $stockAlert,
            'stock_alert_label' => match ($stockAlert) {
                'out' => "H\u{1EBF}t h\u{00E0}ng",
                'low' => "S\u{1EAF}p h\u{1EBF}t",
                default => "An to\u{00E0}n",
            },
            'is_parent_product' => $variantCount > 0,
            'stock_rollup_source' => $usesVariantRollupMetrics ? 'children' : 'self',
            'has_variants' => $variantCount > 0,
            'variant_count' => $variantCount,
            'is_variant' => $parentProduct !== null || !empty($product->parent_product_id),
            'parent_id' => $parentProduct?->id ?? (!empty($product->parent_product_id) ? (int) $product->parent_product_id : null),
            'parent_name' => $parentProduct?->name,
            'parent_sku' => $parentProduct?->sku,
            'suppliers' => $supplierPayload,
            'supplier_ids' => $supplierIds,
            'supplier_count' => max(count($supplierPayload), count($supplierIds), count(array_unique(array_column($supplierComparisons, 'supplier_id')))),
            'has_multiple_suppliers' => max(count($supplierPayload), count($supplierIds), count(array_unique(array_column($supplierComparisons, 'supplier_id')))) > 1,
            'supplier_price_comparisons' => $supplierComparisons,
            'supplier_unit_cost' => $supplierPrice ? (float) $supplierPrice->unit_cost : null,
            'supplier_price_id' => $supplierPrice?->id,
            'supplier_price_updated_at' => $supplierPrice?->updated_at,
            'supplier_notes' => $supplierPrice?->notes,
            'supplier_updater_name' => $supplierPrice?->relationLoaded('updater') ? $supplierPrice->updater?->name : null,
            'deleted_at' => $product->deleted_at,
            'created_at' => $product->created_at,
        ];

        if ($product->relationLoaded('variations')) {
            $payload['variants'] = $product->variations->map(function (Product $variant) use ($supplierPriceMap, $compact) {
                return $this->inventoryProductPayload($variant, $supplierPriceMap?->get($variant->id), null, $compact);
            })->values();
        }

        return $payload;
    }

    private function productPayload(Product $product, ?SupplierProductPrice $supplierPrice = null): array
    {
        $currentCost = $product->cost_price !== null ? (float) $product->cost_price : null;
        $expectedCost = $product->expected_cost !== null ? (float) $product->expected_cost : null;
        $costSource = $currentCost !== null ? 'current_cost' : ($expectedCost !== null ? 'expected_cost' : 'empty');
        $supplierIds = $this->productSupplierIds($product);

        return [
            'id' => $product->id,
            'sku' => $product->sku,
            'supplier_product_code' => $supplierPrice?->supplier_product_code,
            'name' => $product->name,
            'inventory_unit_id' => $product->inventory_unit_id ? (int) $product->inventory_unit_id : null,
            'inventory_import_starred' => (bool) ($product->inventory_import_starred ?? false),
            'unit_name' => $product->relationLoaded('unit') ? $product->unit?->name : null,
            'price' => (float) ($product->price ?? 0),
            'stock_quantity' => InventoryQuantity::normalize($product->stock_quantity ?? 0),
            'damaged_quantity' => InventoryQuantity::normalize($product->damaged_quantity ?? 0),
            'status' => (bool) $product->status,
            'current_cost' => $currentCost,
            'expected_cost' => $expectedCost,
            'cost_source' => $costSource,
            'price_status' => match ($costSource) {
                'current_cost' => 'Đang dùng giá vốn',
                'expected_cost' => 'Đang dùng giá dự kiến',
                default => 'Chưa có giá',
            },
            'supplier_ids' => $supplierIds,
            'supplier_count' => count($supplierIds),
            'has_multiple_suppliers' => count($supplierIds) > 1,
            'supplier_unit_cost' => $supplierPrice ? (float) $supplierPrice->unit_cost : null,
            'supplier_price_id' => $supplierPrice?->id,
            'supplier_price_updated_at' => $supplierPrice?->updated_at,
            'deleted_at' => $product->deleted_at,
            'created_at' => $product->created_at,
        ];
    }

    private function supplierPricePayload(SupplierProductPrice $price): array
    {
        $product = $price->relationLoaded('product')
            ? $price->product
            : $price->product()->with('category:id,name')->first();
        $productPayload = $product ? $this->productPayload($product, $price) : null;
        $unitCost = $price->unit_cost !== null ? (float) $price->unit_cost : null;

        return [
            'id' => (int) $price->id,
            'supplier_id' => (int) $price->supplier_id,
            'product_id' => (int) $price->product_id,
            'supplier_product_code' => $price->supplier_product_code,
            'unit_cost' => $unitCost,
            'supplier_unit_cost' => $unitCost,
            'notes' => $price->notes,
            'updated_at' => $price->updated_at,
            'updated_by' => $price->updated_by ? (int) $price->updated_by : null,
            'updater' => $price->relationLoaded('updater') && $price->updater
                ? [
                    'id' => (int) $price->updater->id,
                    'name' => $price->updater->name,
                ]
                : null,
            'updater_name' => $price->relationLoaded('updater') ? $price->updater?->name : null,
            'expected_cost' => $productPayload['expected_cost'] ?? null,
            'product' => $productPayload,
        ];
    }

    private function attachSupplierToProduct(Product $product, Supplier $supplier): void
    {
        DB::table('product_suppliers')->upsert(
            [[
                'product_id' => (int) $product->id,
                'supplier_id' => (int) $supplier->id,
                'account_id' => $supplier->account_id ?? $product->account_id,
                'updated_at' => now(),
                'created_at' => now(),
            ]],
            ['product_id', 'supplier_id'],
            ['account_id', 'updated_at']
        );
    }

    private function normalizeSupplierProductCode($value): ?string
    {
        $normalized = trim((string) $value);

        return $normalized !== '' ? $normalized : null;
    }

    private function supplierProductCodeLookupKey(?string $value): ?string
    {
        $normalized = $this->normalizeSupplierProductCode($value);

        return $normalized !== null ? mb_strtolower($normalized) : null;
    }

    private function ensureUniqueSupplierProductCodes(int $supplierId, array $items): void
    {
        $normalizedItems = collect($items)
            ->map(function ($item) {
                return [
                    'product_id' => (int) ($item['product_id'] ?? 0),
                    'supplier_product_code' => $this->normalizeSupplierProductCode($item['supplier_product_code'] ?? null),
                ];
            })
            ->filter(fn ($item) => $item['product_id'] > 0 && $item['supplier_product_code'] !== null)
            ->values();

        if ($normalizedItems->isEmpty()) {
            return;
        }

        $codesByLookupKey = [];
        foreach ($normalizedItems as $item) {
            $lookupKey = $this->supplierProductCodeLookupKey($item['supplier_product_code']);
            if ($lookupKey === null) {
                continue;
            }

            if (isset($codesByLookupKey[$lookupKey]) && $codesByLookupKey[$lookupKey]['product_id'] !== $item['product_id']) {
                throw ValidationException::withMessages([
                    'supplier_product_code' => [sprintf('Mã NCC "%s" đang bị trùng trong bảng giá của nhà cung cấp này.', $item['supplier_product_code'])],
                ]);
            }

            $codesByLookupKey[$lookupKey] = [
                'product_id' => $item['product_id'],
                'supplier_product_code' => $item['supplier_product_code'],
            ];
        }

        if (empty($codesByLookupKey)) {
            return;
        }

        $lookupKeys = array_keys($codesByLookupKey);
        $ignoredProductIds = $normalizedItems
            ->pluck('product_id')
            ->filter()
            ->unique()
            ->values()
            ->all();
        $placeholders = implode(', ', array_fill(0, count($lookupKeys), '?'));

        $conflictQuery = SupplierProductPrice::withoutGlobalScopes()
            ->with(['product:id,sku,name'])
            ->where('supplier_id', $supplierId)
            ->whereNotNull('supplier_product_code')
            ->where('supplier_product_code', '<>', '')
            ->whereRaw("LOWER(BTRIM(COALESCE(supplier_product_code, ''))) IN ({$placeholders})", $lookupKeys);

        if (!empty($ignoredProductIds)) {
            $conflictQuery->whereNotIn('product_id', $ignoredProductIds);
        }

        $conflict = $conflictQuery
            ->orderBy('id')
            ->first();

        if (!$conflict) {
            return;
        }

        $conflictCode = $this->normalizeSupplierProductCode($conflict->supplier_product_code) ?? ($codesByLookupKey[$this->supplierProductCodeLookupKey($conflict->supplier_product_code) ?? '']['supplier_product_code'] ?? null);
        $productLabel = $this->supplierProductConflictLabel($conflict);

        throw ValidationException::withMessages([
            'supplier_product_code' => [sprintf(
                'Mã NCC "%s" đã tồn tại ở %s.',
                $conflictCode ?? 'đã nhập',
                $productLabel
            )],
        ]);
    }

    private function supplierProductConflictLabel(SupplierProductPrice $price): string
    {
        $sku = trim((string) ($price->product?->sku ?? ''));
        $name = trim((string) ($price->product?->name ?? ''));
        $parts = array_values(array_filter([$sku, $name]));

        if (!empty($parts)) {
            return 'sản phẩm ' . implode(' - ', $parts);
        }

        return 'một sản phẩm khác';
    }

    private function normalizeSupplierUnitCost($value): float
    {
        return round((float) $value, 2);
    }

    private function applyLegacyExpectedCostAlias(Request $request, array &$validated): void
    {
        if (array_key_exists('cost_price', $validated)) {
            unset($validated['cost_price']);
        }

        if (array_key_exists('expected_cost', $validated)) {
            return;
        }

        if (!array_key_exists('cost_price', $request->all())) {
            return;
        }

        $validated['expected_cost'] = $request->input('cost_price');
    }
}
