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
    public function getSubjects(Request $request)
    {
        $accountId = $this->accountId($request);
        $subjects = DebtSubject::with([
            'transactions' => fn ($query) => $query->where('account_id', $accountId),
        ])
            ->where('account_id', $accountId)
            ->get();

        $data = $subjects->map(function ($subject) {
            $borrowSum = $subject->transactions->where('type', 'borrow')->sum('amount');
            $payPrincipalSum = $subject->transactions->where('type', 'pay_principal')->sum('amount');
            $balance = (float) $subject->initial_debt + $borrowSum - $payPrincipalSum;
            $remainingDebt = max(0, $balance);
            $depositBalance = max(0, -$balance);
            $monthlyInterest = $remainingDebt * ($subject->interest_rate_percent / 100);
            $totalInterestPaid = $subject->transactions->where('type', 'pay_interest')->sum('amount');

            return [
                'id' => $subject->id,
                'name' => $subject->name,
                'interest_rate_percent' => (float) $subject->interest_rate_percent,
                'initial_debt' => (float) $subject->initial_debt,
                'remaining_debt' => $remainingDebt,
                'deposit_balance' => $depositBalance,
                'monthly_interest' => $monthlyInterest,
                'total_interest_paid' => $totalInterestPaid,
            ];
        });

        return response()->json([
            'status' => 'success',
            'data' => $data,
            'summary' => [
                'total_debt' => $data->sum('remaining_debt'),
                'total_deposit' => $data->sum('deposit_balance'),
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
        $data = $transactions->map(function ($transaction) use (&$runningBalance) {
            $previousDeposit = max(0, -$runningBalance);
            if ($transaction->type === 'borrow') {
                $runningBalance += $transaction->amount;
            } elseif ($transaction->type === 'pay_principal') {
                $runningBalance -= $transaction->amount;
            }

            $isGoodsReceived = $transaction->entry_type === 'goods_received'
                || ($transaction->entry_type === null && $transaction->type === 'borrow' && !$transaction->fin_transaction_id);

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
                'is_goods_debt' => $isGoodsReceived,
                'running_balance' => $runningBalance,
                'remaining_debt' => max(0, $runningBalance),
                'deposit_balance' => max(0, -$runningBalance),
                'deposit_applied' => $isGoodsReceived ? min($previousDeposit, (float) $transaction->amount) : 0,
            ];
        });

        return response()->json(['status' => 'success', 'data' => $data->reverse()->values()]);
    }

    public function saveTransaction(Request $request)
    {
        $accountId = $this->accountId($request);
        $entryType = $request->input('entry_type');
        $entryTypes = [
            'goods_received' => ['type' => 'borrow', 'skip_finance' => true],
            'deposit_opening' => ['type' => 'pay_principal', 'skip_finance' => true],
            'deposit_paid' => ['type' => 'pay_principal', 'skip_finance' => false],
            'deposit_refund' => ['type' => 'borrow', 'skip_finance' => false],
        ];
        $entryConfig = is_string($entryType) ? ($entryTypes[$entryType] ?? null) : null;
        $skipFinanceTransaction = $entryConfig
            ? $entryConfig['skip_finance']
            : $request->boolean('skip_finance_transaction');

        $request->validate([
            'id' => 'nullable|integer',
            'debt_subject_id' => [
                'required',
                'integer',
                Rule::exists('debt_subjects', 'id')->where(fn ($query) => $query->where('account_id', $accountId)),
            ],
            'transaction_date' => 'required|date',
            'type' => 'required|in:borrow,pay_principal,pay_interest',
            'entry_type' => 'nullable|in:goods_received,deposit_opening,deposit_paid,deposit_refund',
            'amount' => 'required|numeric|gt:0',
            'note' => 'nullable|string',
            'skip_finance_transaction' => 'nullable|boolean',
            'fin_account_id' => [
                $skipFinanceTransaction ? 'nullable' : 'required',
                'integer',
                Rule::exists('fin_accounts', 'id')->where(fn ($query) => $query->where('account_id', $accountId)),
            ],
        ]);

        if ($entryType && $request->type !== $entryTypes[$entryType]['type']) {
            return response()->json(['status' => 'error', 'message' => 'Loại giao dịch không khớp với nghiệp vụ cọc/xưởng.'], 422);
        }

        if (!$entryType && $skipFinanceTransaction && $request->type !== 'borrow') {
            return response()->json([
                'status' => 'error',
                'message' => 'Chỉ có thể bỏ qua dòng tiền với giao dịch nợ tiền hàng.',
            ], 422);
        }

        if ($entryType === 'deposit_refund') {
            $subject = DebtSubject::query()->where('account_id', $accountId)->findOrFail($request->debt_subject_id);
            $priorTransactions = DebtTransaction::query()
                ->where('account_id', $accountId)
                ->where('debt_subject_id', $subject->id)
                ->where('transaction_date', '<=', $request->transaction_date)
                ->when($request->id, fn ($query) => $query->where('id', '!=', $request->id))
                ->get();
            $balance = (float) $subject->initial_debt
                + (float) $priorTransactions->where('type', 'borrow')->sum('amount')
                - (float) $priorTransactions->where('type', 'pay_principal')->sum('amount');
            if ((float) $request->amount > max(0, -$balance)) {
                return response()->json(['status' => 'error', 'message' => 'Số tiền hoàn vượt quá tiền cọc còn lại tại ngày giao dịch.'], 422);
            }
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
            $debtTransaction = null;
            $finTransaction = null;

            if ($request->id) {
                $debtTransaction = DebtTransaction::query()
                    ->where('account_id', $accountId)
                    ->findOrFail($request->id);
                $oldFundAccountId = $debtTransaction->fin_account_id;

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
                if ($entryType === 'deposit_paid') {
                    $catName = 'Cọc tiền cho xưởng';
                    $catColor = '#0d9488';
                } elseif ($entryType === 'deposit_refund') {
                    $catName = 'Xưởng hoàn tiền cọc';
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
                if ($entryType === 'deposit_paid') {
                    $actionLabel = 'Cọc tiền cho xưởng';
                } elseif ($entryType === 'deposit_refund') {
                    $actionLabel = 'Xưởng hoàn tiền cọc';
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
