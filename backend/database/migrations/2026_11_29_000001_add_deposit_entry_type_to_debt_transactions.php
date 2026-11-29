<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('debt_transactions', function (Blueprint $table) {
            $table->string('entry_type', 32)->nullable()->after('type');
        });

        // This single historical Vũ Hòa row was entered as goods debt although it
        // represents money already held by the workshop. No cash entry is created.
        $matches = DB::table('debt_transactions as t')
            ->join('debt_subjects as s', 's.id', '=', 't.debt_subject_id')
            ->where('s.name', 'Xưởng Vũ Hòa')
            ->where('s.initial_debt', 0)
            ->where('t.type', 'borrow')
            ->where('t.amount', 75649000)
            ->where('t.note', 'đang dương')
            ->whereNull('t.fin_transaction_id')
            ->whereNull('t.fin_account_id')
            ->pluck('t.id');

        if ($matches->count() === 1) {
            DB::table('debt_transactions')->where('id', $matches[0])->update([
                'type' => 'pay_principal',
                'entry_type' => 'deposit_opening',
            ]);
        }
    }

    public function down(): void
    {
        Schema::table('debt_transactions', function (Blueprint $table) {
            $table->dropColumn('entry_type');
        });
    }
};
