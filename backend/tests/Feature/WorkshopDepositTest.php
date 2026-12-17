<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\DebtSubject;
use App\Models\FinAccount;
use App\Models\FinTransaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class WorkshopDepositTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware();
    }

    public function test_workshop_returns_reduce_only_the_workshop_balance(): void
    {
        [$account, $workshop, $cash] = $this->makeWorkshop();

        $this->record($account, $workshop, 'workshop_deposit', 'pay_principal', 50000000, '2026-11-29 09:00:00', $cash->id)->assertOk();
        $this->assertBalances($account, 15000000, 50000000);

        $this->record($account, $workshop, 'workshop_goods_return', 'borrow', 30000000, '2026-11-29 10:00:00')->assertOk();
        $this->assertBalances($account, 15000000, 20000000);

        $this->record($account, $workshop, 'workshop_goods_return', 'borrow', 10000000, '2026-11-30 10:00:00')->assertOk();
        $this->assertBalances($account, 15000000, 10000000);

        $history = $this->withHeaders($this->headers($account))
            ->getJson("/api/finance/debts/transactions/{$workshop->id}")
            ->assertOk();
        $this->assertSame(10000000.0, (float) $history->json('data.0.workshop_balance'));
        $this->assertSame(15000000.0, (float) $history->json('data.0.running_balance'));
        $this->assertSame(1, FinTransaction::query()->where('account_id', $account->id)->count());
        $this->assertSame(10000000.0, (float) $cash->fresh()->balance);

        $assets = $this->withHeaders($this->headers($account))
            ->getJson('/api/finance/funds/asset-summary')
            ->assertOk();
        $this->assertSame(10000000.0, (float) $assets->json('data.summary.workshop_receivable'));
        $this->assertSame(15000000.0, (float) $assets->json('data.summary.debt_payable'));
    }

    public function test_workshop_balance_can_go_negative_when_returns_exceed_deposit(): void
    {
        [$account, $workshop, $cash] = $this->makeWorkshop();

        $this->record($account, $workshop, 'workshop_goods_return', 'borrow', 60000000, '2026-11-28 10:00:00')->assertOk();
        $this->assertBalances($account, 15000000, -60000000);

        $deposit = $this->record($account, $workshop, 'workshop_deposit', 'pay_principal', 50000000, '2026-11-29 09:00:00', $cash->id)->assertOk();
        $this->assertBalances($account, 15000000, -10000000);

        $history = $this->withHeaders($this->headers($account))
            ->getJson("/api/finance/debts/transactions/{$workshop->id}")
            ->assertOk();
        $this->assertSame(-60000000.0, (float) $history->json('data.1.workshop_balance'));
        $this->assertSame(-10000000.0, (float) $history->json('data.0.workshop_balance'));

        $assets = $this->withHeaders($this->headers($account))
            ->getJson('/api/finance/funds/asset-summary')
            ->assertOk();
        $this->assertSame(-10000000.0, (float) $assets->json('data.summary.workshop_receivable'));

        $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'id' => $deposit->json('data.id'),
                'debt_subject_id' => $workshop->id,
                'transaction_date' => '2026-11-29 09:00:00',
                'type' => 'pay_principal',
                'entry_type' => 'workshop_deposit',
                'amount' => 20000000,
                'fin_account_id' => $cash->id,
            ])
            ->assertOk();
        $this->assertBalances($account, 15000000, -40000000);

        $this->withHeaders($this->headers($account))
            ->deleteJson('/api/finance/debts/transactions/'.$deposit->json('data.id'))
            ->assertOk();
        $this->assertBalances($account, 15000000, -60000000);
        $this->assertSame(60000000.0, (float) $cash->fresh()->balance);
        $this->assertSame(0, FinTransaction::query()->where('account_id', $account->id)->count());
    }

    public function test_goods_debt_can_be_corrected_to_workshop_return_beyond_deposit(): void
    {
        [$account, $workshop] = $this->makeWorkshop();
        $this->record($account, $workshop, 'deposit_opening', 'pay_principal', 10000000, '2026-11-29 09:00:00')->assertOk();

        $goodsDebt = $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'debt_subject_id' => $workshop->id,
                'transaction_date' => '2026-11-29 10:00:00',
                'type' => 'borrow',
                'amount' => 20000000,
                'skip_finance_transaction' => true,
            ])->assertOk();
        $this->assertBalances($account, 35000000, 10000000);

        $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'id' => $goodsDebt->json('data.id'),
                'debt_subject_id' => $workshop->id,
                'transaction_date' => '2026-11-29 10:00:00',
                'type' => 'borrow',
                'entry_type' => 'workshop_goods_return',
                'amount' => 20000000,
                'skip_finance_transaction' => true,
            ])->assertOk();

        $this->assertBalances($account, 15000000, -10000000);
        $this->assertSame(0, FinTransaction::query()->where('account_id', $account->id)->count());
    }

    public function test_existing_historical_deposit_remains_a_workshop_receivable(): void
    {
        [$account, $workshop] = $this->makeWorkshop();

        $this->record($account, $workshop, 'deposit_opening', 'pay_principal', 75649000, '2026-11-28 04:59:00')->assertOk();
        $this->assertBalances($account, 15000000, 75649000);
    }

    private function makeWorkshop(): array
    {
        $account = Account::query()->create(['name' => 'Store A', 'status' => true]);
        $workshop = DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Xưởng thử nghiệm',
            'interest_rate_percent' => 0,
            'initial_debt' => 15000000,
        ]);
        $cash = FinAccount::query()->create([
            'account_id' => $account->id,
            'name' => 'Tiền mặt',
            'type' => 'cash',
            'initial_balance' => 60000000,
            'balance' => 60000000,
        ]);

        return [$account, $workshop, $cash];
    }

    private function record(Account $account, DebtSubject $workshop, string $entryType, string $type, int $amount, string $date, ?int $fundAccountId = null)
    {
        return $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'debt_subject_id' => $workshop->id,
                'transaction_date' => $date,
                'type' => $type,
                'entry_type' => $entryType,
                'amount' => $amount,
                'fin_account_id' => $fundAccountId,
            ]);
    }

    private function assertBalances(Account $account, int $debt, int $workshopBalance): void
    {
        $response = $this->withHeaders($this->headers($account))
            ->getJson('/api/finance/debts/subjects')
            ->assertOk();
        $this->assertSame((float) $debt, (float) $response->json('data.0.remaining_debt'));
        $this->assertSame((float) $workshopBalance, (float) $response->json('data.0.workshop_balance'));
        $this->assertSame((float) $workshopBalance, (float) $response->json('summary.total_workshop_balance'));
    }

    private function headers(Account $account): array
    {
        return ['X-Account-Id' => (string) $account->id];
    }
}
