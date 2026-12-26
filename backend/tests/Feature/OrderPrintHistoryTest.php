<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OrderPrintHistoryTest extends TestCase
{
    use RefreshDatabase;

    public function test_history_reprints_snapshot_stays_in_account_and_expires_after_three_days(): void
    {
        $account = $this->makeAccount();
        $otherAccount = $this->makeAccount();
        $user = User::factory()->create(['is_admin' => true]);
        $user->accounts()->attach($account->id, ['role' => 'owner']);
        $user->accounts()->attach($otherAccount->id, ['role' => 'owner']);
        Sanctum::actingAs($user, ['*']);

        $order = Order::query()->create([
            'user_id' => $user->id,
            'account_id' => $account->id,
            'order_number' => 'OR-PRINT-HISTORY-1',
            'order_kind' => Order::KIND_OFFICIAL,
            'order_type' => Order::TYPE_STANDARD,
            'total_price' => 150000,
            'status' => 'new',
            'customer_name' => 'Khach ban dau',
            'customer_email' => 'history@example.com',
            'customer_phone' => '0901234567',
            'shipping_address' => '123 Nguyen Trai',
            'shipping_fee' => 0,
            'discount' => 0,
            'cost_total' => 0,
            'profit_total' => 150000,
        ]);

        $this->withHeaders($this->headers($account))->postJson('/api/orders/mark-printed', [
            'ids' => [$order->id],
            'template' => 'customer',
        ])->assertOk();

        $history = $this->withHeaders($this->headers($account))
            ->getJson('/api/orders/print-history')
            ->assertOk()
            ->assertJsonPath('retention_days', 3)
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.order_count', 1)
            ->assertJsonPath('data.0.template', 'customer')
            ->assertJsonPath('data.0.orders.0.order_number', $order->order_number);
        $batchId = (int) $history->json('data.0.id');

        $this->withHeaders($this->headers($account))
            ->getJson("/api/orders/print-history/{$batchId}")
            ->assertOk()
            ->assertJsonPath('data.orders.0.customer_name', 'Khach ban dau');

        $order->update(['customer_name' => 'Khach da sua']);
        $this->withHeaders($this->headers($account))
            ->postJson('/api/orders/mark-printed', [
                'ids' => [$order->id],
                'source_history_id' => $batchId,
            ])
            ->assertOk()
            ->assertJsonPath('recorded_count', 1);
        $reprintId = (int) $this->withHeaders($this->headers($account))
            ->getJson('/api/orders/print-history')
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->json('data.0.id');
        $this->withHeaders($this->headers($account))
            ->getJson("/api/orders/print-history/{$reprintId}")
            ->assertOk()
            ->assertJsonPath('data.orders.0.customer_name', 'Khach ban dau');

        $this->withHeaders($this->headers($otherAccount))
            ->getJson('/api/orders/print-history')
            ->assertOk()
            ->assertJsonCount(0, 'data');
        $this->withHeaders($this->headers($otherAccount))
            ->getJson("/api/orders/print-history/{$batchId}")
            ->assertNotFound();

        DB::table('order_print_batches')->where('id', $batchId)
            ->update(['printed_at' => now()->subDays(4)]);
        $this->withHeaders($this->headers($account))
            ->getJson('/api/orders/print-history')
            ->assertOk()
            ->assertJsonCount(1, 'data');
        $this->assertDatabaseMissing('order_print_batches', ['id' => $batchId]);
    }

    private function makeAccount(): Account
    {
        $slug = Str::lower(Str::random(8));
        return Account::query()->create([
            'name' => 'Print history ' . $slug,
            'domain' => $slug . '.local',
            'subdomain' => $slug,
            'status' => true,
        ]);
    }

    private function headers(Account $account): array
    {
        return ['X-Account-Id' => (string) $account->id, 'Accept' => 'application/json'];
    }
}
