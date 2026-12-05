import { readFile } from 'node:fs/promises';
import { db } from './db.js';

const files = [
  '001_init.sql', '002_store_settings.sql', '003_quick_orders_integrations.sql',
  '004_loyalty.sql', '005_loyalty_redemptions.sql', '006_operations_ui.sql',
  '007_process_camera_mapping.sql', '008_technician_assignments.sql',
  '009_order_share_links.sql', '010_order_soft_delete.sql', '011_shop_devices.sql',
  '012_step_recordings.sql', '013_camera_device_binding.sql', '014_order_process_snapshot.sql',
  '015_store_operations.sql', '016_camera_control.sql', '017_camera_plans.sql', '018_camera_paths.sql', '019_ready_message.sql', '020_short_order_links.sql', '021_order_photos.sql', '022_store_panel_fields.sql', '023_support_and_process_archive.sql', '024_store_media.sql', '025_cash_sales.sql', '026_cash_expenses.sql', '027_customer_soft_delete.sql', '028_sale_quick_items.sql', '029_store_qr_contact.sql', '030_products_barcode.sql', '031_products_cost_stock.sql', '032_sale_seller.sql', '033_sale_item_prices.sql', '034_user_access_level.sql', '035_variants_stock_ledger.sql', '036_email_reports.sql', '037_service_sales_parts.sql', '038_store_backups.sql', '039_cashback.sql', '040_link_analytics.sql', '041_stock_log_label_queue.sql', '042_variant_total_prices_gifts.sql', '043_order_photo_kind.sql', '044_store_useful_links.sql', '045_demo_mode.sql', '046_waiting_camera.sql', '047_store_address.sql', '048_customer_pets.sql', '048_split_payments.sql', '049_auto_close_and_pet_records.sql', '050_pet_pricing_commission_goals.sql', '051_pending_sales.sql', '052_loyalty_filters.sql', '053_order_video_off.sql', '054_link_staff_visits.sql', '055_partners.sql', '056_link_share_skip.sql', '057_order_link_due.sql', '058_agent_remote_update.sql', '059_product_cashback_restock.sql', '060_review_link_clicks.sql', '061_platform_monitoring.sql', '062_neon_usage_samples.sql', '063_render_free_usage.sql', '064_usage_metering.sql', '065_service_orders.sql', '066_service_order_costs_warranty_links.sql', '067_part_location_counted.sql', '068_sale_item_restock_part.sql', '069_admin_password_free.sql', '070_infinitepay_pix.sql', '071_part_quotes.sql', '072_report_watch_phones.sql', '073_store_networks.sql', '074_network_access_password_reset.sql', '075_kiosk_pin.sql', '076_asaas_billing.sql', '077_remote_files_management_plan.sql', '078_product_fiscal_import.sql', '079_network_customers.sql', '080_kiosk_offline_payment.sql', '081_network_commission_tiers.sql', '082_jewelry_warranty.sql', '083_network_stock.sql', '084_network_reports.sql', '085_billing_per_unit.sql', '086_nfce_base.sql', '087_fiscal_credits.sql', '088_kiosk_messages.sql', '089_cash_review.sql', '090_network_extras.sql', '091_network_goals.sql', '092_acbr_nfce.sql', '093_autotef.sql', '094_service_ride_cost.sql', '095_unit_onboarding.sql', '096_training_videos.sql', '097_manual_reads.sql', '098_stock_count_drafts.sql', '099_nfce_cancel.sql', '100_sale_installments.sql', '101_backdated_sales.sql', '102_exchange_credit_returns.sql', '103_tef_reversal_receipt.sql', '104_device_lock.sql', '105_device_lock_per_unit.sql', '106_support_devices.sql', '107_nfce_sale_issue.sql', '108_sale_extras.sql', '109_change_to_cashback.sql', '110_wholesale_discount.sql', '111_cash_movement_receipt.sql', '112_jewelry_services.sql', '113_service_purchase_date.sql', '114_user_display_name.sql', '115_service_purchase_details.sql', '116_cash_corrections.sql', '117_cash_auto_close.sql', '118_store_goal_kinds.sql', '119_legacy_exchanges.sql', '120_discount_policy.sql', '121_discount_requests.sql', '122_bath_messages.sql', '123_appointments.sql', '124_agenda_phase2.sql', '125_transport_fees.sql', '126_link_offers.sql', '127_tef_pinpad_status.sql', '128_service_free_billing.sql', '129_service_outcome_messages.sql'
];
let client;
let currentMigration='connection';
try {
  client = await db.connect();
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtext(current_database() || ':' || current_schema() || ':nextvision-migrate'))");
  await client.query('CREATE TABLE IF NOT EXISTS nextvision_schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  for (const file of files) {
    if ((await client.query('SELECT 1 FROM nextvision_schema_migrations WHERE name=$1', [file])).rowCount) continue;
    currentMigration=file;
    await client.query(await readFile(new URL('../sql/' + file, import.meta.url), 'utf8'));
    await client.query('INSERT INTO nextvision_schema_migrations(name) VALUES($1)', [file]);
  }
  await client.query('COMMIT');
  console.log('Migração concluída');
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(()=>{});
  // PostgreSQL detail/row data and connection strings must not enter startup logs.
  console.error('Migration failed', { migration: currentMigration, code: error.code || error.name });
  process.exitCode=1;
} finally {
  client?.release();
  await db.end();
}
