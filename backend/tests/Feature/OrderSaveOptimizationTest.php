<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\InventoryBatch;
use App\Models\InventoryBatchAllocation;
use App\Models\Order;
use App\Models\Product;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OrderSaveOptimizationTest extends TestCase
{
    use RefreshDatabase;

    public function test_many_line_order_saves_with_one_batch_lookup_and_one_allocation_insert(): void
    {
        [$account] = $this->authenticate();
        $items = [];

        for ($index = 0; $index < 12; $index++) {
            $product = $this->createProduct($account, $index);
            InventoryBatch::query()->create([
                'account_id' => $account->id,
                'product_id' => $product->id,
                'batch_number' => 'SAVE-OPT-' . $index,
                'received_at' => now(),
                'quantity' => 10,
                'remaining_quantity' => 10,
                'unit_cost' => 40000,
                'status' => 'open',
            ]);
            $items[] = ['product_id' => $product->id, 'quantity' => 1, 'price' => 100000];
        }

        DB::connection()->enableQueryLog();
        DB::connection()->flushQueryLog();
        $started = microtime(true);
        $response = $this->withHeaders($this->headers($account))->postJson('/api/orders', [
            'order_kind' => Order::KIND_OFFICIAL,
            'customer_name' => 'Khach nhieu san pham',
            'customer_phone' => '0912345678',
            'shipping_address' => '123 Nguyen Trai',
            'items' => $items,
        ]);
        $elapsedMs = (microtime(true) - $started) * 1000;
        $queries = DB::connection()->getQueryLog();
        DB::connection()->disableQueryLog();

        $response->assertCreated();
        $order = Order::query()->findOrFail((int) $response->json('id'));
        $this->assertCount(12, $order->items);
        $this->assertSame(12, InventoryBatchAllocation::query()->where('order_id', $order->id)->count());
        $this->assertEquals(1200000, $order->total_price);
        $this->assertSame(9, (int) InventoryBatch::query()->where('product_id', $items[0]['product_id'])->value('remaining_quantity'));

        $batchLookups = collect($queries)->filter(fn ($query) =>
            str_contains(strtolower($query['query']), 'from "inventory_batches"')
            && str_contains(strtolower($query['query']), '"account_id" in')
            && str_contains(strtolower($query['query']), '"product_id" in')
        );
        $allocationInserts = collect($queries)->filter(fn ($query) =>
            str_contains(strtolower($query['query']), 'insert into "inventory_batch_allocations"')
        );
        $this->assertCount(1, $batchLookups);
        $this->assertCount(1, $allocationInserts);
        fwrite(STDERR, sprintf("12-line order save: %.0f ms, %d SQL queries\n", $elapsedMs, count($queries)));
    }

    public function test_unchanged_official_items_skip_inventory_reallocation_but_changed_quantity_updates_it(): void
    {
        [$account] = $this->authenticate();
        $product = $this->createProduct($account, 1);
        $batch = InventoryBatch::query()->create([
            'account_id' => $account->id,
            'product_id' => $product->id,
            'batch_number' => 'SAVE-OPT-UNCHANGED',
            'received_at' => now(),
            'quantity' => 10,
            'remaining_quantity' => 10,
            'unit_cost' => 40000,
            'status' => 'open',
        ]);
        $payload = [
            'order_kind' => Order::KIND_OFFICIAL,
            'customer_name' => 'Khach sua don',
            'customer_phone' => '0912345678',
            'shipping_address' => '123 Nguyen Trai',
            'items' => [['product_id' => $product->id, 'quantity' => 2, 'price' => 100000]],
        ];
        $created = $this->withHeaders($this->headers($account))->postJson('/api/orders', $payload)->assertCreated();
        $orderId = (int) $created->json('id');
        $itemId = (int) Order::query()->findOrFail($orderId)->items()->value('id');
        $allocationId = (int) InventoryBatchAllocation::query()->where('order_id', $orderId)->value('id');

        $payload['notes'] = 'Da sua ghi chu';
        $payload['items'][0]['order_item_id'] = $itemId;
        $this->withHeaders($this->headers($account))
            ->putJson("/api/orders/{$orderId}", $payload)
            ->assertOk()
            ->assertJsonPath('notes', 'Da sua ghi chu');
        $this->assertSame($itemId, (int) Order::query()->findOrFail($orderId)->items()->value('id'));
        $this->assertSame($allocationId, (int) InventoryBatchAllocation::query()->where('order_id', $orderId)->value('id'));
        $this->assertSame(8, (int) $batch->fresh()->remaining_quantity);

        $payload['items'][0]['quantity'] = 3;
        $this->withHeaders($this->headers($account))->putJson("/api/orders/{$orderId}", $payload)->assertOk();
        $this->assertSame(7, (int) $batch->fresh()->remaining_quantity);
        $this->assertEquals(300000, Order::query()->findOrFail($orderId)->total_price);
    }

    private function authenticate(): array
    {
        $account = Account::query()->create([
            'name' => 'Save Optimization Account',
            'domain' => 'save-' . Str::lower(Str::random(6)) . '.local',
            'subdomain' => 'save-' . Str::lower(Str::random(6)),
            'status' => true,
        ]);
        $user = User::query()->create([
            'name' => 'Order Admin',
            'email' => 'save-' . Str::lower(Str::random(6)) . '@example.com',
            'password' => 'password',
            'is_admin' => true,
        ]);
        $user->accounts()->attach($account->id, ['role' => 'owner']);
        Sanctum::actingAs($user, ['*']);

        return [$account, $user];
    }

    private function headers(Account $account): array
    {
        return ['X-Account-Id' => (string) $account->id, 'Accept' => 'application/json'];
    }

    private function createProduct(Account $account, int $index): Product
    {
        return Product::query()->create([
            'account_id' => $account->id,
            'type' => 'simple',
            'name' => 'San pham ' . $index,
            'slug' => 'save-opt-' . $index . '-' . Str::lower(Str::random(5)),
            'sku' => 'SAVE-OPT-' . $index . '-' . Str::upper(Str::random(5)),
            'price' => 100000,
            'stock_quantity' => 10,
            'status' => true,
        ]);
    }
}
