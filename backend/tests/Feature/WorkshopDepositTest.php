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

    public function test_paid_deposit_is_reduced_by_each_goods_receipt(): void
    {
        $account = Account::query()->create(['name' => 'Store A', 'status' => true]);
        $workshop = DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Xưởng Vũ Hòa',
            'interest_rate_percent' => 0,
            'initial_debt' => 0,
        ]);
        $cash = FinAccount::query()->create([
            'account_id' => $account->id,
            'name' => 'Cash',
            'type' => 'cash',
            'initial_balance' => 60000000,
            'balance' => 60000000,
        ]);

        $this->postDebt($account, $workshop, 'deposit_paid', 'pay_principal', 50000000, '2026-11-29 09:00:00', $cash->id);
        $this->assertBalance($account, 0, 50000000);

        $this->postDebt($account, $workshop, 'goods_received', 'borrow', 30000000, '2026-11-29 10:00:00');
        $this->assertBalance($account, 0, 20000000);

        $this->postDebt($account, $workshop, 'goods_received', 'borrow', 10000000, '2026-11-30 10:00:00');
        $this->assertBalance($account, 0, 10000000);
        $this->assertSame(10000000.0, (float) $cash->fresh()->balance);
        $this->assertSame(1, FinTransaction::query()->where('account_id', $account->id)->count());
    }

    public function test_goods_receipts_use_existing_deposit_before_creating_workshop_debt(): void
    {
        $account = Account::query()->create(['name' => 'Store A', 'status' => true]);
        $workshop = DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Xưởng Vũ Hòa',
            'interest_rate_percent' => 0,
            'initial_debt' => 0,
        ]);

        $this->postDebt($account, $workshop, 'deposit_opening', 'pay_principal', 75649000, '2026-11-28 04:59:00');
        $this->assertBalance($account, 0, 75649000);

        $this->postDebt($account, $workshop, 'goods_received', 'borrow', 30000000, '2026-11-29 09:00:00');
        $this->assertBalance($account, 0, 45649000);

        $this->postDebt($account, $workshop, 'goods_received', 'borrow', 60000000, '2026-11-29 10:00:00');
        $this->assertBalance($account, 14351000, 0);

        $transactions = $this->withHeaders($this->headers($account))
            ->getJson("/api/finance/debts/transactions/{$workshop->id}")
            ->assertOk();

        $this->assertSame(45649000.0, (float) $transactions->json('data.0.deposit_applied'));
        $this->assertSame(14351000.0, (float) $transactions->json('data.0.remaining_debt'));
        $this->assertSame(30000000.0, (float) $transactions->json('data.1.deposit_applied'));
        $this->assertSame(0, FinTransaction::query()->where('account_id', $account->id)->count());
    }

    public function test_paid_and_refunded_deposits_sync_cash_without_counting_as_debt(): void
    {
        $account = Account::query()->create(['name' => 'Store A', 'status' => true]);
        $workshop = DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Workshop',
            'interest_rate_percent' => 0,
            'initial_debt' => 0,
        ]);
        $cash = FinAccount::query()->create([
            'account_id' => $account->id,
            'name' => 'Cash',
            'type' => 'cash',
            'initial_balance' => 1000,
            'balance' => 1000,
        ]);

        $this->postDebt($account, $workshop, 'deposit_paid', 'pay_principal', 300, '2026-11-29 09:00:00', $cash->id);
        $this->assertBalance($account, 0, 300);
        $this->assertSame(700.0, (float) $cash->fresh()->balance);

        $this->postDebt($account, $workshop, 'deposit_refund', 'borrow', 100, '2026-11-29 10:00:00', $cash->id);
        $this->assertBalance($account, 0, 200);
        $this->assertSame(800.0, (float) $cash->fresh()->balance);
        $this->assertSame(2, FinTransaction::query()->where('account_id', $account->id)->count());

        $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'debt_subject_id' => $workshop->id,
                'transaction_date' => '2026-11-29 11:00:00',
                'type' => 'borrow',
                'entry_type' => 'deposit_refund',
                'amount' => 201,
                'fin_account_id' => $cash->id,
            ])
            ->assertStatus(422);

        $assetSummary = $this->withHeaders($this->headers($account))
            ->getJson('/api/finance/funds/asset-summary')
            ->assertOk();
        $this->assertSame(200.0, (float) $assetSummary->json('data.summary.workshop_deposit'));
        $this->assertSame(0.0, (float) $assetSummary->json('data.summary.debt_payable'));
        $this->assertSame(1000.0, (float) $assetSummary->json('data.summary.net_assets'));
    }

    public function test_workshop_deposit_does_not_hide_a_different_creditors_debt(): void
    {
        $account = Account::query()->create(['name' => 'Store A', 'status' => true]);
        $workshop = DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Workshop',
            'interest_rate_percent' => 0,
            'initial_debt' => 0,
        ]);
        DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Creditor',
            'interest_rate_percent' => 0,
            'initial_debt' => 1000,
        ]);

        $this->postDebt($account, $workshop, 'deposit_opening', 'pay_principal', 300, '2026-11-29 09:00:00');

        $summary = $this->withHeaders($this->headers($account))
            ->getJson('/api/finance/debts/subjects')
            ->assertOk();
        $this->assertSame(1000.0, (float) $summary->json('summary.total_debt'));
        $this->assertSame(300.0, (float) $summary->json('summary.total_deposit'));
    }

    public function test_existing_goods_debt_can_be_reclassified_as_historical_deposit_without_cash_entry(): void
    {
        $account = Account::query()->create(['name' => 'Store A', 'status' => true]);
        $workshop = DebtSubject::query()->create([
            'account_id' => $account->id,
            'name' => 'Xưởng Vũ Hòa',
            'interest_rate_percent' => 0,
            'initial_debt' => 0,
        ]);
        $legacy = $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'debt_subject_id' => $workshop->id,
                'transaction_date' => '2026-11-28 04:59:00',
                'type' => 'borrow',
                'amount' => 75649000,
                'note' => 'đang dương',
                'skip_finance_transaction' => true,
            ])
            ->assertOk();

        $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'id' => $legacy->json('data.id'),
                'debt_subject_id' => $workshop->id,
                'transaction_date' => '2026-11-28 04:59:00',
                'type' => 'pay_principal',
                'entry_type' => 'deposit_opening',
                'amount' => 75649000,
                'note' => 'đang dương',
            ])
            ->assertOk();

        $this->assertBalance($account, 0, 75649000);
        $this->assertSame(0, FinTransaction::query()->where('account_id', $account->id)->count());
    }

    private function postDebt(Account $account, DebtSubject $workshop, string $entryType, string $type, int $amount, string $date, ?int $cashAccountId = null): void
    {
        $this->withHeaders($this->headers($account))
            ->postJson('/api/finance/debts/transactions', [
                'debt_subject_id' => $workshop->id,
                'transaction_date' => $date,
                'type' => $type,
                'entry_type' => $entryType,
                'amount' => $amount,
                'fin_account_id' => $cashAccountId,
            ])
            ->assertOk()
            ->assertJsonPath('status', 'success');
    }

    private function assertBalance(Account $account, int $debt, int $deposit): void
    {
        $response = $this->withHeaders($this->headers($account))
            ->getJson('/api/finance/debts/subjects')
            ->assertOk();

        $this->assertSame((float) $debt, (float) $response->json('data.0.remaining_debt'));
        $this->assertSame((float) $deposit, (float) $response->json('data.0.deposit_balance'));
        $this->assertSame((float) $debt, (float) $response->json('summary.total_debt'));
        $this->assertSame((float) $deposit, (float) $response->json('summary.total_deposit'));
    }

    private function headers(Account $account): array
    {
        return ['X-Account-Id' => (string) $account->id];
    }
}
