<?php

namespace App\Http\Controllers;

use App\Models\DebtSubject;
use App\Models\DebtTransaction;
use App\Models\FinCategory;
use App\Models\FinTransaction;
use App\Services\AccountDataScopeService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class DebtController extends Controller
{
    private const WORKSHOP_DEPOSITS = ['workshop_deposit', 'deposit_opening', 'deposit_paid'];
    private const WORKSHOP_RETURNS = ['workshop_goods_return', 'deposit_refund'];

    public function getSubjects(Request $request)
    {
        $accountId = $this->accountId($request);
        $subjects = DebtSubject::with([
            'transactions' => fn ($query) => $query->where('account_id', $accountId),
        ])
            ->where('account_id', $accountId)
            ->get();

        $data = $subjects->map(function ($subject) {
            $ordinaryTransactions = $subject->transactions->reject(fn ($transaction) => $this->isWorkshopTransaction($transaction->entry_type));
            $borrowSum = $ordinaryTransactions->where('type', 'borrow')->sum('amount');
            $payPrincipalSum = $ordinaryTransactions->where('type', 'pay_principal')->sum('amount');
            $remainingDebt = max(0, $subject->initial_debt + $borrowSum - $payPrincipalSum);
            $workshopBalance = $subject->transactions->whereIn('entry_type', self::WORKSHOP_DEPOSITS)->sum('amount')
                - $subject->transactions->whereIn('entry_type', self::WORKSHOP_RETURNS)->sum('amount');
            $monthlyInterest = $remainingDebt * ($subject->interest_rate_percent / 100);
            $totalInterestPaid = $subject->transactions->where('type', 'pay_interest')->sum('amount');

            return [
                'id' => $subject->id,
                'name' => $subject->name,
                'interest_rate_percent' => (float) $subject->interest_rate_percent,
                'initial_debt' => (float) $subject->initial_debt,
                'remaining_debt' => $remainingDebt,
                'workshop_balance' => max(0, (float) $workshopBalance),
                'monthly_interest' => $monthlyInterest,
                'total_interest_paid' => $totalInterestPaid,
            ];
        });

        return response()->json([
            'status' => 'success',
            'data' => $data,
            'summary' => [
                'total_debt' => $data->sum('remaining_debt'),
                'total_workshop_balance' => $data->sum('workshop_balance'),
                'total_monthly_interest' => $data->sum('monthly_interest'),
            ],
        ]);
    }

    public function saveSubject(Request $request)
    {
        $accountId = $this->accountId($request);
        $request->validate([
            'id' => 'nullable|integer',
            'name' => 'required|string',
            'interest_rate_percent' => 'numeric',
            'initial_debt' => 'numeric',
        ]);

        if ($request->id) {
            $subject = DebtSubject::query()
                ->where('account_id', $accountId)
                ->findOrFail($request->id);
            $subject->update($request->only(['name', 'interest_rate_percent', 'initial_debt']));
        } else {
            $subject = DebtSubject::create([
                ...$request->only(['name', 'interest_rate_percent', 'initial_debt']),
                'account_id' => $accountId,
            ]);
        }

        return response()->json(['status' => 'success', 'data' => $subject]);
    }

    public function deleteSubject(Request $request, int $id)
    {
        $accountId = $this->accountId($request);

        DebtSubject::query()
            ->where('account_id', $accountId)
            ->findOrFail($id)
            ->delete();

        return response()->json(['status' => 'success']);
    }

    public function getTransactions(Request $request, int $subjectId)
    {
        $accountId = $this->accountId($request);
        $subject = DebtSubject::query()
            ->where('account_id', $accountId)
            ->findOrFail($subjectId);

        $transactions = DebtTransaction::query()
            ->where('account_id', $accountId)
            ->where('debt_subject_id', $subject->id)
            ->orderBy('transaction_date', 'asc')
            ->orderBy('id', 'asc')
            ->get();

        $runningBalance = $subject->initial_debt;
        $workshopBalance = 0;
        $data = $transactions->map(function ($transaction) use (&$runningBalance, &$workshopBalance) {
            if (in_array($transaction->entry_type, self::WORKSHOP_DEPOSITS, true)) {
                $workshopBalance += $transaction->amount;
            } elseif (in_array($transaction->entry_type, self::WORKSHOP_RETURNS, true)) {
                $workshopBalance -= $transaction->amount;
            } elseif ($transaction->type === 'borrow') {
                $runningBalance += $transaction->amount;
            } elseif ($transaction->type === 'pay_principal') {
                $runningBalance -= $transaction->amount;
            }

            return [
                'id' => $transaction->id,
                'debt_subject_id' => $transaction->debt_subject_id,
                'transaction_date' => $transaction->transaction_date,
                'type' => $transaction->type,
                'entry_type' => $transaction->entry_type,
                'amount' => (float) $transaction->amount,
                'note' => $transaction->note,
                'fin_account_id' => $transaction->fin_account_id,
                'fin_transaction_id' => $transaction->fin_transaction_id,
                'is_goods_debt' => !$this->isWorkshopTransaction($transaction->entry_type) && $transaction->type === 'borrow' && !$transaction->fin_transaction_id,
                'running_balance' => $runningBalance,
                'workshop_balance' => $workshopBalance,
            ];
        });

        return response()->json(['status' => 'success', 'data' => $data->reverse()->values()]);
    }

    public function saveTransaction(Request $request)
    {
        $accountId = $this->accountId($request);
        $entryType = $request->input('entry_type');
        $entryConfigs = [
            'workshop_deposit' => ['type' => 'pay_principal', 'skip_finance' => false],
            'workshop_goods_return' => ['type' => 'borrow', 'skip_finance' => true],
            'deposit_opening' => ['type' => 'pay_principal', 'skip_finance' => true],
            'deposit_paid' => ['type' => 'pay_principal', 'skip_finance' => false],
            'deposit_refund' => ['type' => 'borrow', 'skip_finance' => false],
            'goods_received' => ['type' => 'borrow', 'skip_finance' => true],
        ];
        $entryConfig = is_string($entryType) ? ($entryConfigs[$entryType] ?? null) : null;
        $skipFinanceTransaction = $entryConfig ? $entryConfig['skip_finance'] : $request->boolean('skip_finance_transaction');

        $request->validate([
            'id' => 'nullable|integer',
            'debt_subject_id' => [
                'required',
                'integer',
                Rule::exists('debt_subjects', 'id')->where(fn ($query) => $query->where('account_id', $accountId)),
            ],
            'transaction_date' => 'required|date',
            'type' => 'required|in:borrow,pay_principal,pay_interest',
            'entry_type' => 'nullable|in:workshop_deposit,workshop_goods_return,deposit_opening,deposit_paid,deposit_refund,goods_received',
            'amount' => 'required|numeric|gt:0',
            'note' => 'nullable|string',
            'skip_finance_transaction' => 'nullable|boolean',
            'fin_account_id' => [
                $skipFinanceTransaction ? 'nullable' : 'required',
                'integer',
                Rule::exists('fin_accounts', 'id')->where(fn ($query) => $query->where('account_id', $accountId)),
            ],
        ]);

        if ($entryType && $request->type !== $entryConfig['type']) {
            return response()->json(['status' => 'error', 'message' => 'Loại giao dịch không hợp lệ.'], 422);
        }

        if (!$entryType && $skipFinanceTransaction && $request->type !== 'borrow') {
            return response()->json([
                'status' => 'error',
                'message' => 'Chỉ có thể bỏ qua dòng tiền với giao dịch nợ tiền hàng.',
            ], 422);
        }

        try {
            DB::beginTransaction();

            $data = [
                ...$request->only(['debt_subject_id', 'transaction_date', 'type', 'amount', 'note']),
                'entry_type' => $entryType,
                'fin_account_id' => $skipFinanceTransaction ? null : $request->fin_account_id,
                'account_id' => $accountId,
            ];

            $oldFundAccountId = null;
            $oldSubjectId = null;
            $debtTransaction = null;
            $finTransaction = null;

            if ($request->id) {
                $debtTransaction = DebtTransaction::query()
                    ->where('account_id', $accountId)
                    ->findOrFail($request->id);
                $oldFundAccountId = $debtTransaction->fin_account_id;
                $oldSubjectId = $debtTransaction->debt_subject_id;

                if ($debtTransaction->fin_transaction_id) {
                    $finTransaction = FinTransaction::query()
                        ->where('account_id', $accountId)
                        ->find($debtTransaction->fin_transaction_id);

                    if ($finTransaction) {
                        $oldFundAccountId = $finTransaction->fin_account_id;
                    }
                }
            }

            if ($skipFinanceTransaction) {
                if ($finTransaction) {
                    $finTransaction->delete();
                }

                $data['fin_transaction_id'] = null;
            } else {
                $typeStr = $request->type === 'borrow' ? 'income' : 'expense';
                $catName = 'Giao dịch Nợ';
                $catColor = '#607d8b';
                if ($request->type === 'pay_interest') {
                    $catName = 'Trả Lãi Nợ';
                    $catColor = '#ff9800';
                }
                if ($request->type === 'borrow') {
                    $catName = 'Vay Nợ';
                    $catColor = '#ff5722';
                }
                if (in_array($entryType, ['workshop_deposit', 'deposit_paid'], true)) {
                    $catName = 'Cọc cho xưởng';
                    $catColor = '#0d9488';
                } elseif ($entryType === 'deposit_refund') {
                    $catName = 'Xưởng hoàn cọc';
                    $catColor = '#0d9488';
                }

                $category = FinCategory::firstOrCreate(
                    ['account_id' => $accountId, 'name' => $catName, 'type' => $typeStr],
                    [
                        'color' => $catColor,
                        'sort_order' => FinCategory::nextSortOrder($accountId),
                    ]
                );

                $subject = DebtSubject::query()
                    ->where('account_id', $accountId)
                    ->findOrFail($request->debt_subject_id);

                $actionLabel = 'Giao dịch nợ';
                if ($request->type === 'borrow') {
                    $actionLabel = 'Vay thêm';
                }
                if ($request->type === 'pay_principal') {
                    $actionLabel = 'Trả nợ gốc';
                }
                if ($request->type === 'pay_interest') {
                    $actionLabel = 'Trả lãi nợ';
                }
                if (in_array($entryType, ['workshop_deposit', 'deposit_paid'], true)) {
                    $actionLabel = 'Cọc cho xưởng';
                } elseif ($entryType === 'deposit_refund') {
                    $actionLabel = 'Xưởng hoàn cọc';
                }

                $description = "{$actionLabel}: {$subject->name}" . ($request->note ? " ({$request->note})" : '') . ' [Sổ nợ]';
                $finTransactionData = [
                    'account_id' => $accountId,
                    'fin_account_id' => $request->fin_account_id,
                    'fin_category_id' => $category->id,
                    'transaction_date' => $request->transaction_date,
                    'type' => $typeStr,
                    'amount' => $request->amount,
                    'description' => $description,
                    'notes' => $request->note,
                    'balance_after' => 0,
                ];

                if ($finTransaction) {
                    $finTransaction->update($finTransactionData);
                } else {
                    $finTransaction = FinTransaction::create($finTransactionData);
                }

                $data['fin_transaction_id'] = $finTransaction->id;
            }

            if ($debtTransaction) {
                $debtTransaction->update($data);
            } else {
                $debtTransaction = DebtTransaction::create($data);
            }

            foreach (array_unique([$debtTransaction->debt_subject_id, $oldSubjectId]) as $subjectId) {
                if ($subjectId && !$this->hasValidWorkshopBalance($accountId, (int) $subjectId)) {
                    DB::rollBack();

                    return response()->json(['status' => 'error', 'message' => 'Giá trị hàng xưởng trả vượt số tiền cọc còn lại.'], 422);
                }
            }

            foreach (array_unique([$skipFinanceTransaction ? null : $request->fin_account_id, $oldFundAccountId]) as $fundAccountId) {
                if ($fundAccountId) {
                    app(FundController::class)->recomputeAccountBalance((int) $fundAccountId, $accountId);
                }
            }

            DB::commit();

            return response()->json(['status' => 'success', 'data' => $debtTransaction]);
        } catch (\Exception $exception) {
            DB::rollBack();

            return response()->json(['status' => 'error', 'message' => $exception->getMessage()], 500);
        }
    }

    public function deleteTransaction(Request $request, int $id)
    {
        $accountId = $this->accountId($request);
        $transaction = DebtTransaction::query()
            ->where('account_id', $accountId)
            ->findOrFail($id);

        if (in_array($transaction->entry_type, self::WORKSHOP_DEPOSITS, true)
            && !$this->hasValidWorkshopBalance($accountId, (int) $transaction->debt_subject_id, $transaction->id)) {
            return response()->json(['status' => 'error', 'message' => 'Không thể xóa cọc khi xưởng đã trả hàng từ khoản này.'], 422);
        }

        if ($transaction->fin_transaction_id) {
            $finTransaction = FinTransaction::query()
                ->where('account_id', $accountId)
                ->find($transaction->fin_transaction_id);

            if ($finTransaction) {
                $fundAccountId = $finTransaction->fin_account_id;
                $finTransaction->delete();
                app(FundController::class)->recomputeAccountBalance((int) $fundAccountId, $accountId);
            }
        }

        $transaction->delete();

        return response()->json(['status' => 'success']);
    }

    private function isWorkshopTransaction(?string $entryType): bool
    {
        return in_array($entryType, self::WORKSHOP_DEPOSITS, true)
            || in_array($entryType, self::WORKSHOP_RETURNS, true);
    }

    private function hasValidWorkshopBalance(int $accountId, int $subjectId, ?int $exceptId = null): bool
    {
        $transactions = DebtTransaction::query()
            ->where('account_id', $accountId)
            ->where('debt_subject_id', $subjectId)
            ->whereIn('entry_type', [...self::WORKSHOP_DEPOSITS, ...self::WORKSHOP_RETURNS])
            ->when($exceptId, fn ($query) => $query->where('id', '!=', $exceptId))
            ->orderBy('transaction_date')
            ->orderBy('id')
            ->get(['entry_type', 'amount']);

        $balance = 0;
        foreach ($transactions as $transaction) {
            $balance += in_array($transaction->entry_type, self::WORKSHOP_DEPOSITS, true)
                ? (float) $transaction->amount
                : -(float) $transaction->amount;
            if ($balance < -0.005) {
                return false;
            }
        }

        return true;
    }

    private function accountId(Request $request): int
    {
        $scope = app(AccountDataScopeService::class);
        $accountId = $scope->resolveScopedAccountId(
            $scope->rawActiveAccountId($request),
            AccountDataScopeService::SCOPE_ACTIVE
        );

        if (!$accountId) {
            $accountId = $scope->accountIdForCurrentRequest(AccountDataScopeService::SCOPE_ACTIVE);
        }

        if (!$accountId) {
            abort(422, 'Can chon cua hang truoc khi thao tac so no.');
        }

        return (int) $accountId;
    }
}
