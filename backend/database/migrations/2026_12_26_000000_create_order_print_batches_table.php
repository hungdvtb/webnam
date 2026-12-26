<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('order_print_batches', function (Blueprint $table) {
            $table->id();
            $table->foreignId('account_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->string('template', 20);
            $table->unsignedInteger('order_count');
            $table->json('order_summary');
            $table->longText('print_data');
            $table->timestamp('printed_at');
            $table->index(['account_id', 'printed_at'], 'order_print_batches_account_printed_index');
            $table->index('printed_at', 'order_print_batches_printed_index');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('order_print_batches');
    }
};
