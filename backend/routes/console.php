<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('meta-catalog:sync-products --delete-stale --scheduled')
    ->hourly()
    ->withoutOverlapping(55);

Schedule::command('google-merchant:sync-products --scheduled')
    ->hourly()
    ->withoutOverlapping(55);

Schedule::call(function () {
    DB::table('order_print_batches')
        ->where('printed_at', '<', now()->subDays(3))
        ->delete();
})->dailyAt('03:10')->name('purge-order-print-history')->withoutOverlapping();
