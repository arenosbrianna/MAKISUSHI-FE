-- Consolidated current Makisushi ETL + warehouse schema (landing, stg, dw, mart).
-- Generated from maintained project SQL on 2026-12-09.
-- Creates 11 raw landing tables, 11 typed staging tables, ETL batch/quarantine control,
-- the warehouse tables and helper views, and the 24 reporting marts.
-- Excludes retired raw-exclusion and service-level test tables.
-- Does not create an empty service-level placeholder view.
-- DDL only: no CSV data is loaded. Apply the RLS/API policy script separately if needed.
-- 04b_dashboard_category.sql is excluded because it targets retired dim_menu_category/category_id.
-- =====================================================================
-- Source: 00_landing_and_staging.sql
-- =====================================================================
-- =====================================================================
-- Makisushi DSS - landing + staging layers (Supabase / PostgreSQL 15+)
-- ---------------------------------------------------------------------
-- GENERATED from UPDATED FILES/supabase_final/02_load_staging.psql and UPDATED FILES/datasets/*.csv (header check passed).
-- Canonical landing -> staging flow. Invalid type-conversion rows are copied to stg.quarantine.
--
--   landing.*  the raw drop-off. Every CSV column is text, so an upload (dashboard import or \copy) never fails on a type.
--              _loaded_at / _source_file record when and from which upload a row arrived.
--   stg.*      the same tables, typed exactly as 02_load_staging.psql types them (03_transform.sql reads these).
--   stg.promote_from_landing()  casts landing -> stg row by row (empty string -> NULL), quarantines bad casts,
--              records each load in stg.etl_batch, then fills derived inventory / waste columns.
--
-- Order:  00_landing_and_staging.sql  ->  01_schema.sql  ->  model_outputs/010_ingredient_forecast.sql
--         -> upload CSVs into landing.* -> select stg.promote_from_landing() -> 03_transform.sql -> 04_marts.sql
-- 02_load_staging.psql uploads CSVs into landing and calls stg.promote_from_landing(); it does not bypass quarantine.
-- landing, stg and mart are not exposed through the Supabase API; keep them out of Settings > API > Exposed schemas.
-- =====================================================================
create schema if not exists landing;
create schema if not exists stg;
create schema if not exists mart;

-- ETL control and row-level reject log. Quarantine history is kept across loads.
create table if not exists stg.etl_batch (
    load_id               uuid primary key default gen_random_uuid(),
    started_at            timestamptz not null default now(),
    finished_at           timestamptz,
    status                text not null check (status in ('running', 'staged_clean', 'staged_with_rejects')),
    rows_staged           bigint not null default 0,
    rows_quarantined      bigint not null default 0,
    per_table_counts      jsonb not null default '{}'::jsonb
);

create table if not exists stg.quarantine (
    quarantine_id         bigint generated always as identity primary key,
    load_id               uuid not null references stg.etl_batch(load_id),
    source_table          text not null,
    source_file           text,
    source_loaded_at      timestamptz,
    raw_record            jsonb not null,
    error_sqlstate        text not null,
    error_message         text not null,
    quarantined_at        timestamptz not null default now()
);
create index if not exists ix_stg_quarantine_load_table
    on stg.quarantine (load_id, source_table);

create table if not exists landing.calendar_ext (
    date text,
    day_of_week text,
    dow text,
    iso_week text,
    iso_year text,
    week_start_date text,
    month text,
    quarter text,
    year text,
    is_weekend text,
    is_holiday text,
    is_payday text,
    is_ber_month text,
    is_open text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.menu_items (
    item_id text,
    item_name text,
    category text,
    list_price text,
    pos_sku text,
    is_complimentary text,
    is_active text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.ingredients (
    ingredient_id text,
    ingredient_code text,
    ingredient_name text,
    category text,
    storage_type text,
    base_uom text,
    shelf_life_days text,
    is_perishable text,
    standard_unit_cost text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.suppliers (
    supplier_id text,
    supplier_name text,
    lead_time_days text,
    lead_time_sd_days text,
    delivery_interval_days text,
    contact_info text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.supplier_item_terms (
    supplier_id text,
    ingredient_id text,
    order_unit text,
    pack_size text,
    pack_unit text,
    pack_size_base text,
    min_order_packs text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.recipes (
    item_id text,
    ingredient_id text,
    qty_base text,
    uom text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.sales (
    sale_id text,
    sale_date text,
    item_id text,
    channel text,
    quantity_sold text,
    unit_price text,
    gross_sales text,
    discount text,
    net_sales text,
    is_revenue text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.inventory (
    snapshot_date text,
    ingredient_id text,
    opening_qty text,
    qty_received text,
    qty_emergency text,
    qty_consumed text,
    qty_off_pos_use text,
    closing_qty text,
    reorder_point text,
    order_qty text,
    on_order_qty text,
    stockout_flag text,
    emergency_cost_php text,
    qty_unmet text,
    shortage_cost_php text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.inventory_batches (
    snapshot_date text,
    batch_id text,
    ingredient_id text,
    supplier_id text,
    received_date text,
    expiry_date text,
    qty_on_hand text,
    unit_cost text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.waste (
    waste_id text,
    waste_date text,
    ingredient_id text,
    batch_id text,
    waste_qty text,
    waste_reason text,
    waste_value_php text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

create table if not exists landing.stockout_events (
    event_date text,
    ingredient_id text,
    need_qty text,
    available_qty text,
    shortfall_qty text,
    outcome text,
    emergency_qty text,
    emergency_cost_php text,
    unmet_qty text,
    shortage_cost_php text,
    _loaded_at timestamptz not null default now(),
    _source_file text
);

-- ---------------------------------------------------------------- typed staging
create table if not exists stg.calendar_ext (
    date date,
    day_of_week text,
    dow smallint,
    iso_week smallint,
    iso_year smallint,
    week_start_date date,
    month smallint,
    quarter smallint,
    year smallint,
    is_weekend boolean,
    is_holiday boolean,
    is_payday boolean,
    is_ber_month boolean,
    is_open boolean
);

create table if not exists stg.menu_items (
    item_id int,
    item_name text,
    category text,
    list_price numeric(10,2),
    pos_sku bigint,
    is_complimentary boolean,
    is_active boolean
);

create table if not exists stg.ingredients (
    ingredient_id int,
    ingredient_code text,
    ingredient_name text,
    category text,
    storage_type text,
    base_uom text,
    shelf_life_days int,
    is_perishable boolean,
    standard_unit_cost numeric(12,4)
);

create table if not exists stg.suppliers (
    supplier_id int,
    supplier_name text,
    lead_time_days numeric,
    lead_time_sd_days numeric,
    delivery_interval_days int,
    contact_info text
);

create table if not exists stg.supplier_item_terms (
    supplier_id int,
    ingredient_id int,
    order_unit text,
    pack_size numeric,
    pack_unit text,
    pack_size_base numeric,
    min_order_packs int
);

create table if not exists stg.recipes (
    item_id int,
    ingredient_id int,
    qty_base numeric,
    uom text
);

create table if not exists stg.sales (
    sale_id bigint,
    sale_date date,
    item_id int,
    channel text,
    quantity_sold int,
    unit_price numeric(10,2),
    gross_sales numeric(12,2),
    discount numeric(12,2),
    net_sales numeric(12,2),
    is_revenue boolean
);

create table if not exists stg.inventory (
    snapshot_date date,
    ingredient_id int,
    opening_qty numeric,
    qty_received numeric,
    qty_emergency numeric,
    qty_consumed numeric,
    qty_off_pos_use numeric,
    closing_qty numeric,
    reorder_point numeric,
    order_qty numeric,
    on_order_qty numeric,
    stockout_flag boolean,
    emergency_cost_php numeric(14,2),
    qty_unmet numeric,
    shortage_cost_php numeric(14,2),
    supplier_id int
);

create table if not exists stg.inventory_batches (
    snapshot_date date,
    batch_id bigint,
    ingredient_id int,
    supplier_id int,
    received_date date,
    expiry_date date,
    qty_on_hand numeric,
    unit_cost numeric(12,4)
);

create table if not exists stg.waste (
    waste_id bigint,
    waste_date date,
    ingredient_id int,
    batch_id bigint,
    waste_qty numeric,
    waste_reason text,
    waste_value_php numeric(14,2),
    supplier_id int,
    unit_cost numeric(12,4),
    received_date date,
    expiry_date date,
    expired_on_date date
);

create table if not exists stg.stockout_events (
    event_date date,
    ingredient_id int,
    need_qty numeric,
    available_qty numeric,
    shortfall_qty numeric,
    outcome text,
    emergency_qty numeric,
    emergency_cost_php numeric(14,2),
    unmet_qty numeric,
    shortage_cost_php numeric(14,2)
);

-- ---------------------------------------------------------------- landing -> staging with row-level quarantine
create or replace function stg.promote_from_landing() returns text
language plpgsql as $fn$
declare
    v_load_id uuid;
    m record;
    r record;
    v_typed jsonb;
    v_sqlstate text;
    v_error text;
    v_rows_staged bigint := 0;
    v_rows_quarantined bigint := 0;
    v_table_staged bigint;
    v_table_quarantined bigint;
    v_counts jsonb := '{}'::jsonb;
begin
    insert into stg.etl_batch (status)
    values ('running')
    returning load_id into v_load_id;

    -- Empty typed staging for a full refresh. Keep quarantine and batch history.
    for m in
        select * from (values
            ('calendar_ext', 'calendar_ext'),
            ('menu_items', 'menu_items'),
            ('ingredients', 'ingredients'),
            ('suppliers', 'suppliers'),
            ('supplier_item_terms', 'supplier_item_terms'),
            ('recipes', 'recipes'),
            ('sales', 'sales'),
            ('inventory', 'inventory'),
            ('inventory_batches', 'inventory_batches'),
            ('waste', 'waste'),
            ('stockout_events', 'stockout_events')
        ) as x(source_table, stage_table)
    loop
        if to_regclass(format('stg.%I', m.stage_table)) is not null then
            execute format('truncate table stg.%I', m.stage_table);
        end if;
    end loop;

    for m in
        select * from (values
            ('calendar_ext', 'calendar_ext'),
            ('menu_items', 'menu_items'),
            ('ingredients', 'ingredients'),
            ('suppliers', 'suppliers'),
            ('supplier_item_terms', 'supplier_item_terms'),
            ('recipes', 'recipes'),
            ('sales', 'sales'),
            ('inventory', 'inventory'),
            ('inventory_batches', 'inventory_batches'),
            ('waste', 'waste'),
            ('stockout_events', 'stockout_events')
        ) as x(source_table, stage_table)
    loop
        if to_regclass(format('landing.%I', m.source_table)) is null then
            continue;
        end if;
        if to_regclass(format('stg.%I', m.stage_table)) is null then
            raise exception 'Landing source landing.% exists but typed target stg.% is missing',
                m.source_table, m.stage_table;
        end if;

        v_table_staged := 0;
        v_table_quarantined := 0;

        for r in execute format(
            'select to_jsonb(src) as raw_record from landing.%I as src',
            m.source_table
        )
        loop
            begin
                -- Match the earlier NULLIF(BTRIM(value), '') cast behavior.
                select coalesce(
                    jsonb_object_agg(
                        kv.key,
                        case
                            when nullif(btrim(kv.value), '') is null then 'null'::jsonb
                            else to_jsonb(kv.value)
                        end
                    ),
                    '{}'::jsonb
                )
                into v_typed
                from jsonb_each_text(r.raw_record) as kv(key, value);

                execute format(
                    'insert into stg.%I select (jsonb_populate_record(null::stg.%I, $1)).*',
                    m.stage_table, m.stage_table
                ) using v_typed;

                v_table_staged := v_table_staged + 1;
                v_rows_staged := v_rows_staged + 1;
            exception when others then
                get stacked diagnostics
                    v_sqlstate = returned_sqlstate,
                    v_error = message_text;

                insert into stg.quarantine (
                    load_id, source_table, source_file, source_loaded_at,
                    raw_record, error_sqlstate, error_message
                )
                values (
                    v_load_id,
                    m.source_table,
                    nullif(r.raw_record ->> '_source_file', ''),
                    nullif(r.raw_record ->> '_loaded_at', '')::timestamptz,
                    r.raw_record,
                    v_sqlstate,
                    v_error
                );

                v_table_quarantined := v_table_quarantined + 1;
                v_rows_quarantined := v_rows_quarantined + 1;
            end;
        end loop;

        v_counts := v_counts || jsonb_build_object(
            m.source_table,
            jsonb_build_object(
                'staged', v_table_staged,
                'quarantined', v_table_quarantined
            )
        );
    end loop;

    -- Derived staging attributes used by 03_transform.sql.
    update stg.inventory i
       set supplier_id = t.supplier_id
      from stg.supplier_item_terms t
     where t.ingredient_id = i.ingredient_id;

    update stg.waste w
       set supplier_id = b.supplier_id,
           unit_cost = b.unit_cost,
           received_date = b.received_date,
           expiry_date = b.expiry_date
      from (
          select distinct batch_id, supplier_id, unit_cost, received_date, expiry_date
          from stg.inventory_batches
      ) b
     where b.batch_id = w.batch_id;

    update stg.waste
       set expired_on_date = case
           when waste_reason in ('spoilage', 'shrinkage') then waste_date
           else expiry_date + 1
       end;

    update stg.etl_batch
       set finished_at = now(),
           status = case when v_rows_quarantined = 0
                         then 'staged_clean' else 'staged_with_rejects' end,
           rows_staged = v_rows_staged,
           rows_quarantined = v_rows_quarantined,
           per_table_counts = v_counts
     where load_id = v_load_id;

    return format(
        'load_id=%s staged=%s quarantined=%s status=%s counts=%s',
        v_load_id,
        v_rows_staged,
        v_rows_quarantined,
        case when v_rows_quarantined = 0
             then 'staged_clean' else 'staged_with_rejects' end,
        v_counts::text
    );
end
$fn$;


-- =====================================================================
-- Source: 01_schema.sql
-- =====================================================================
-- =====================================================================
-- Makisushi DSS - Fact Constellation Schema (Supabase / PostgreSQL 15+)
-- ---------------------------------------------------------------------
-- The dw tables below are exactly the project ERD, erd/makisushi_erd.png
-- (drawn by erd/build_erd.py): same tables, same columns, same order, same keys.
-- The staging tables (stg.*) are created by 00_landing_and_staging.sql; 03_transform.sql loads stg -> dw.
-- Changes from supabase_v3 (team decisions 2026-10-08): dim_supplier.service_area and
-- dim_date.is_open and dim_supplier.fill_rate removed; fact_sales.pos_category_raw replaced by category_group and fact_sales.is_complimentary by is_revenue; waste_reason 'EXPIRED_DURING_CLOSURE' renamed 'Expired during closure'.
--
-- v12 (2026-10-12): ETL-only fact_recommendation_outcome removed (constant, always NULL, or an exact copy of a value held elsewhere); see v12/COLUMN_AUDIT.md. The DSS checklist's separate user-entered outcomes are restored by migrations/20261203_restore_recommendation_outcome.sql.
--
-- v12 step 4: dim_date.forecast_split removed; observed days are date <= the last fact_inventory_snapshot date, the train/test cut-off is ingredient_forecast_run.train_end_date.
--
-- v12 step 8: waste_reason is back (fact_waste), values 'overstock' / 'expiry' only (rule in the column comment). v13: 'overstock' renamed 'over_ordering' (same rule, manuscript wording).
-- v15 (2026-11-06): 'over_ordering' removed; those rows (expiry-day removals) are 'expiry'. Reasons: expiry, spoilage, shrinkage.
--
-- v12 step 5: dim_supplier.lead_time_sd_days, supplier_item_terms.order_unit / pack_size / pack_unit and fact_stockout_event.emergency_qty removed.
--
-- v5 (2026-10-10): ERD, this schema, 02_load_staging.psql and 03_transform.sql were brought in line (dish dimension, open-day calendar,
-- stockout events, kitchen variance; dim_dish and the lost-sales / off-POS facts were dropped and dw.v_dish replaces the dish table).
-- Run order: 00_landing_and_staging.sql, 01_schema.sql, model_outputs/010_ingredient_forecast.sql,
-- upload and promote source data, 03_transform.sql, 04_marts.sql, then post_load_validation.sql.
-- The ERD (erd/makisushi_erd.png) and this file describe the same tables and columns (checked by v5/erd_vs_schema.py).
-- Expiry convention: the receipt date is usable day 1; expiry_date is the last
-- usable day = received_date + shelf_life_days - 1; nothing is used after it.
-- =====================================================================

create schema if not exists dw;

-- =====================================================================
-- CONFORMED DIMENSIONS
-- =====================================================================

create table if not exists dw.dim_date (
    date            date primary key,
    day_of_week     text not null,
    dow             smallint not null check (dow between 0 and 6),   -- 0 = Monday
    iso_week        smallint not null check (iso_week between 1 and 53),
    iso_year        smallint not null,             -- the year iso_week belongs to
    week_start_date date not null,                 -- Monday; LP planning bucket
    month           smallint not null check (month between 1 and 12),
    quarter         smallint not null check (quarter between 1 and 4),
    year            smallint not null,
    is_weekend      boolean not null,
    is_holiday      boolean not null,
    is_payday       boolean not null,
    is_ber_month    boolean not null,
    is_open         boolean not null,      -- false = closure (public holiday with no sale line); planned, not observed, after the last data day (2026-09-08; the calendar runs to the 2027-09-30 forecast horizon)
    check (week_start_date = date - dow),
    check (is_weekend = (dow >= 5))
);

create table if not exists dw.dim_menu_item (
    item_id               int primary key,
    item_name             text not null,           -- the menu name. Not unique: a dish sold as several listings (channel, staff, price) shares it; dw.v_dish groups by it
    category_name         text not null,
    category_group        text not null check (category_group in ('FOOD', 'DRINK', 'ADD_ON', 'DELIVERY', 'COMP')),
    list_price            numeric(10,2) not null check (list_price >= 0),
    pos_sku               bigint,                  -- NOT unique in source
    is_complimentary      boolean not null,
    is_active             boolean not null          -- True for every item in the source
);

create table if not exists dw.dim_ingredient (
    ingredient_id       int primary key,
    ingredient_code     text not null unique,
    ingredient_name     text not null,
    category            text not null,
    storage_type        text not null check (storage_type in ('ambient', 'chilled', 'frozen')),   -- temperature class
    base_uom            text not null check (base_uom in ('g', 'ml', 'pc', 'serving')),
    shelf_life_days     int not null check (shelf_life_days > 0),   -- usable days, receipt day = day 1
    is_perishable       boolean not null,   -- v14 (scope narrowed 2026-10-19 to 20 ingredients): TRUE = perishable raw material, in the inventory-management scope (stock, purchasing, expiry, stockouts, optimiser); FALSE = shelf-stable, kept for recipe costing only
    standard_unit_cost  numeric(12,4) not null check (standard_unit_cost >= 0),
    -- fresh short-life stock (5 days or less) is always perishable; scope 2026-10-19: 20 perishable raw materials (raw / frozen proteins and seafood, tofu, tamago and the fresh items that spoil within days),
    -- classification by physical form, storage and quality risk, see v14/ingredient_scope_register.csv. The old rule (7 days or less, or any dairy) is gone: bell pepper and cheese are no longer inventory-managed.
    check (is_perishable or shelf_life_days > 5)
);

-- supplies and on what terms (lead time, interval) is a modelling assumption. Only suppliers that sell an
-- ingredient in the master are loaded (7 of the sheet's 9).
create table if not exists dw.dim_supplier (
    supplier_id            int primary key,
    supplier_name          text not null unique,
    lead_time_days         numeric not null check (lead_time_days >= 1),   -- order -> receipt, calendar days (B5)
    delivery_interval_days int not null check (delivery_interval_days > 0),
    contact_info           text            -- supplier mobile number (owner, 2026-10-29); shown on the purchasing list (manuscript 3.3.2, 3.4.5)
);
alter table dw.dim_supplier add column if not exists contact_info text;   -- upgrade path for a database created before 2026-10-29

-- =====================================================================
-- BRIDGES
-- =====================================================================

create table if not exists dw.bridge_recipe_bom (
    item_id          int  not null references dw.dim_menu_item,
    ingredient_id    int  not null references dw.dim_ingredient,
    qty_base         numeric not null check (qty_base > 0),     -- usable base units per serving (client MENU2 grams)
    primary key (item_id, ingredient_id)
);

create table if not exists dw.supplier_item_terms (
    supplier_id     int not null references dw.dim_supplier,
    ingredient_id   int not null references dw.dim_ingredient,
    pack_size_base  numeric not null check (pack_size_base > 0),   -- usable base units per pack (client pack, yield loss already inside)
    min_order_packs int not null check (min_order_packs >= 1),
    primary key (supplier_id, ingredient_id)
);
create unique index if not exists ux_one_supplier_per_ingredient
    on dw.supplier_item_terms (ingredient_id);

-- =====================================================================
-- FACTS
-- =====================================================================

-- Sales: transactional. Grain = one POS sale line (sale_id), every validated line: paying sales and
-- staff / complimentary lines (is_revenue = false). Its natural key sale date x item x POS SKU x category
-- group x channel is unique once double-logged copies are excluded; channel describes the line, it does not
-- identify it.
create table if not exists dw.fact_sales (
    sale_id           bigint primary key,
    sale_date         date not null references dw.dim_date,
    item_id           int not null references dw.dim_menu_item,
    channel           text not null check (channel in ('Dine-In', 'GrabFood')),
    quantity_sold     int not null check (quantity_sold > 0),
    unit_price        numeric(10,2) not null check (unit_price >= 0),
    gross_sales       numeric(12,2) not null check (gross_sales >= 0),
    discount          numeric(12,2) not null check (discount >= 0),
    net_sales         numeric(12,2) not null check (net_sales >= 0),
    is_revenue        boolean not null,      -- false = staff meal / complimentary line: consumes stock, earns nothing
    check (abs(net_sales - (gross_sales - discount)) <= 0.02),
    check (discount <= gross_sales)
);
create index if not exists ix_fact_sales_date_item on dw.fact_sales (sale_date, item_id);
create index if not exists ix_fact_sales_item_date on dw.fact_sales (item_id, sale_date);

-- Inventory PERIODIC SNAPSHOT, ingredient level. Grain = ingredient x day (end of day).
-- Flow identity: opening + received + emergency - consumed - wasted = closing.  qty_consumed already INCLUDES qty_off_pos_use and the
-- kitchen variance (prep waste / yield / portioning), which is not stored: it is qty_consumed - qty_off_pos_use - recipe use (dw.v_consumption_variance).
create table if not exists dw.fact_inventory_snapshot (
    snapshot_date        date not null references dw.dim_date,
    ingredient_id        int  not null references dw.dim_ingredient,
    supplier_id          int  not null references dw.dim_supplier,
    opening_qty          numeric not null check (opening_qty >= 0),
    qty_received         numeric not null check (qty_received >= 0),
    qty_emergency        numeric not null check (qty_emergency >= 0),
    qty_consumed         numeric not null check (qty_consumed >= 0),
    qty_off_pos_use      numeric not null check (qty_off_pos_use >= 0),       -- staff meals, bulk prep (inside qty_consumed)
    qty_wasted           numeric not null check (qty_wasted >= 0),            -- expired batches binned this day
    closing_qty          numeric not null check (closing_qty >= 0),
    order_qty            numeric not null check (order_qty >= 0),
    on_order_qty         numeric not null check (on_order_qty >= 0),
    reorder_point        numeric not null check (reorder_point >= 0),
    primary key (snapshot_date, ingredient_id),
    check (abs(opening_qty + qty_received + qty_emergency - qty_consumed - qty_wasted - closing_qty) <= 0.01)
);

-- Inventory PERIODIC SNAPSHOT, batch level. Grain = batch x day (end of day, qty > 0).
create table if not exists dw.fact_inventory_batch_snapshot (
    snapshot_date    date   not null references dw.dim_date,
    batch_id         bigint not null,
    ingredient_id    int    not null references dw.dim_ingredient,
    supplier_id      int    not null references dw.dim_supplier,
    received_date    date   not null,
    expiry_date      date   not null,              -- last usable day
    qty_on_hand      numeric not null check (qty_on_hand > 0),
    unit_cost        numeric(12,4) not null,
    primary key (snapshot_date, batch_id),
    check (expiry_date >= received_date),
    check (snapshot_date between received_date and expiry_date)
);
create index if not exists ix_batch_snap_ing on dw.fact_inventory_batch_snapshot (ingredient_id, snapshot_date);

-- Inventory TRANSACTIONS. Grain = one movement type of one ingredient on one day.
create table if not exists dw.fact_inventory_transaction (
    txn_id           bigint generated always as identity primary key,
    txn_date         date not null references dw.dim_date,
    ingredient_id    int not null references dw.dim_ingredient,
    supplier_id      int references dw.dim_supplier,
    txn_type         text not null check (txn_type in
                        ('PURCHASE_ORDER', 'RECEIPT', 'EMERGENCY_PURCHASE', 'CONSUMPTION')),
    quantity         numeric not null check (quantity > 0),
    unit_cost        numeric(12,4) not null,
    unique (txn_date, ingredient_id, txn_type)
);
-- 2026-10-29: stock_effect and extended_cost were generated columns (derivable from txn_type, quantity, unit_cost) and were removed; this makes an older database match.
alter table dw.fact_inventory_transaction drop column if exists stock_effect, drop column if exists extended_cost;
create index if not exists ix_inv_txn_ing_date on dw.fact_inventory_transaction (ingredient_id, txn_date);

-- Waste: transactional, batch grain (one expired batch, binned whole).
create table if not exists dw.fact_waste (
    waste_id         bigint primary key,
    waste_date       date not null references dw.dim_date,
    ingredient_id    int not null references dw.dim_ingredient,
    supplier_id      int not null references dw.dim_supplier,
    batch_id         bigint not null,              -- no longer unique (2026-10-22): a batch can lose part of its stock inside the shelf life ('spoilage', 'shrinkage') and the rest at expiry
    waste_qty        numeric not null check (waste_qty > 0),
    waste_reason     text not null check (waste_reason in ('expiry', 'spoilage', 'shrinkage')),
    unit_cost        numeric(12,4) not null,
    waste_value_php  numeric(14,2) not null,
    received_date    date not null,
    expiry_date      date not null,                -- last usable day (shelf life; closures do not extend it)
    check (expiry_date >= received_date),
    check (case when waste_reason in ('spoilage', 'shrinkage') then waste_date between received_date and expiry_date   -- a loss inside the shelf life
               else waste_date > expiry_date end),                                                                   -- an expired batch leaves stock the day after expiry_date; disposal may be later when it expired during a closure
    check (abs(waste_value_php - round(waste_qty * unit_cost, 2)) <= 0.01)
);
create index if not exists ix_fact_waste_batch on dw.fact_waste (batch_id);
create index if not exists ix_fact_waste_ing_date on dw.fact_waste (ingredient_id, waste_date);
create index if not exists ix_fact_waste_date on dw.fact_waste (waste_date);

-- Stockouts made explicit (v5). One row per ingredient-day on which usable stock was short.
--   EMERGENCY_PURCHASE: the gap was bought the same day (emergency_cost_php includes the premium).
--   LOST_SALES: the gap could not be bought; the dishes that need it were not served and are absent from fact_sales.
-- Real-POS days are always EMERGENCY_PURCHASE (their sales are client data). shortage_cost_php = lost contribution margin + premium.
create table if not exists dw.fact_stockout_event (
    event_date         date not null references dw.dim_date,
    ingredient_id      int  not null references dw.dim_ingredient,
    need_qty           numeric not null,
    available_qty      numeric not null,
    outcome            text not null check (outcome in ('EMERGENCY_PURCHASE', 'LOST_SALES')),
    emergency_cost_php numeric(14,2) not null,
    unmet_qty          numeric not null,
    shortage_cost_php  numeric(14,2) not null,
    primary key (event_date, ingredient_id)
);

-- =====================================================================
-- VIEWS
-- =====================================================================

-- fact_sales -> bridge -> ingredient: theoretical usage from recorded sales, for the ingredients in the inventory scope only (dim_ingredient.is_perishable).
-- Full recipe costing for all ingredients is dw.v_menu_item_standard_cost, which does not filter.
create or replace view dw.v_theoretical_consumption as
select s.sale_date, b.ingredient_id,
       sum(s.quantity_sold * b.qty_base) as theoretical_qty
from dw.fact_sales s
join dw.bridge_recipe_bom b on b.item_id = s.item_id
join dw.dim_ingredient i on i.ingredient_id = b.ingredient_id and i.is_perishable
group by s.sale_date, b.ingredient_id;

-- Actual (inventory CONSUMPTION) vs theoretical usage from recorded sales.
-- The variance is dropped POS lines, off-POS use and kitchen variance; 03_transform.sql
-- bounds the implied kitchen variance (variance - dropped lines - off-POS use) per ingredient.
create or replace view dw.v_consumption_variance as
select coalesce(t.sale_date, c.txn_date)                          as usage_date,
       coalesce(t.ingredient_id, c.ingredient_id)                 as ingredient_id,
       coalesce(t.theoretical_qty, 0)                             as theoretical_qty,
       coalesce(c.quantity, 0)                                    as actual_qty,
       coalesce(c.quantity, 0) - coalesce(t.theoretical_qty, 0)   as variance_qty
from dw.v_theoretical_consumption t
full join (select txn_date, ingredient_id, quantity
           from dw.fact_inventory_transaction where txn_type = 'CONSUMPTION') c
       on c.txn_date = t.sale_date and c.ingredient_id = t.ingredient_id;

-- Full recipe cost: EVERY recipe ingredient, perishable or not (v14: the inventory scope does not change recipe costing).
create or replace view dw.v_menu_item_standard_cost as
select b.item_id,
       sum(b.qty_base * i.standard_unit_cost) as standard_cost_php,
       count(*) as ingredient_lines
from dw.bridge_recipe_bom b
join dw.dim_ingredient i using (ingredient_id)
group by b.item_id;

create or replace view dw.v_inventory_ledger_check as
select s.snapshot_date, s.ingredient_id, s.opening_qty,
       coalesce(t.received, 0)  as received,  coalesce(t.emergency, 0) as emergency,
       coalesce(t.consumed, 0)  as consumed,  coalesce(w.wasted, 0)    as wasted,
       s.closing_qty,
       s.opening_qty + coalesce(t.received, 0) + coalesce(t.emergency, 0)
         - coalesce(t.consumed, 0) - coalesce(w.wasted, 0) - s.closing_qty as imbalance
from dw.fact_inventory_snapshot s
left join (select txn_date, ingredient_id,
                  sum(quantity) filter (where txn_type = 'RECEIPT')            as received,
                  sum(quantity) filter (where txn_type = 'EMERGENCY_PURCHASE') as emergency,
                  sum(quantity) filter (where txn_type = 'CONSUMPTION')        as consumed
           from dw.fact_inventory_transaction group by 1, 2) t
       on t.txn_date = s.snapshot_date and t.ingredient_id = s.ingredient_id
left join (select case when waste_reason in ('spoilage', 'shrinkage') then waste_date else expiry_date + 1 end as expired_on_date,   -- expired stock leaves the day after the last usable day; a loss inside the shelf life leaves on its own day
                  ingredient_id, sum(waste_qty) as wasted
           from dw.fact_waste group by 1, 2) w
       on w.expired_on_date = s.snapshot_date and w.ingredient_id = s.ingredient_id;

-- Waste split by context: expiry while the restaurant was closed (unavoidable by
-- operations) vs waste during normal operations.
create or replace view dw.v_waste_by_context as
select case when waste_reason in ('spoilage', 'shrinkage') then 'lost inside the shelf life'
            when waste_date > expiry_date + 1 then 'expired during closure'   -- binned after the day following expiry_date = the restaurant was shut
            else 'operational' end              as waste_context,
       date_trunc('month', case when waste_reason in ('spoilage', 'shrinkage') then waste_date else expiry_date + 1 end)::date as month,
       ingredient_id,
       count(*)                                  as events,
       sum(waste_qty)                            as waste_qty,
       sum(waste_value_php)                      as waste_value_php
from dw.fact_waste
group by 1, 2, 3;

create or replace view dw.v_batch_snapshot_check as
select s.snapshot_date, s.ingredient_id, s.closing_qty,
       coalesce(b.batch_qty, 0) as batch_qty,
       s.closing_qty - coalesce(b.batch_qty, 0) as difference
from dw.fact_inventory_snapshot s
left join (select snapshot_date, ingredient_id, sum(qty_on_hand) as batch_qty
           from dw.fact_inventory_batch_snapshot group by 1, 2) b
       using (snapshot_date, ingredient_id);

-- B4: a batch on hand at the end of its last usable day must be binned whole
-- the next morning (nothing is consumed after expiry_date).
create or replace view dw.v_expired_batch_use_check as
select s.batch_id, s.ingredient_id, s.expiry_date, s.qty_on_hand as qty_on_last_usable_day,
       w.waste_qty,
       s.qty_on_hand - coalesce(w.waste_qty, 0) as used_after_expiry
from dw.fact_inventory_batch_snapshot s
left join dw.fact_waste w on w.batch_id = s.batch_id and w.waste_reason = 'expiry'      -- the expiry-day waste row; earlier partial losses are already out of qty_on_hand
where s.snapshot_date = s.expiry_date
  and s.snapshot_date < (select max(snapshot_date) from dw.fact_inventory_batch_snapshot);

create or replace view dw.v_near_expiry_promotion as
with latest as (select max(snapshot_date) as d from dw.fact_inventory_batch_snapshot)
select b.snapshot_date, (b.expiry_date - b.snapshot_date) as days_to_expiry, i.ingredient_code, i.ingredient_name,
       b.batch_id, b.qty_on_hand, i.base_uom,
       round(b.qty_on_hand * b.unit_cost, 2) as value_at_risk_php,   -- repeats per dish: do not sum
       m.item_id, m.item_name, bom.qty_base as qty_per_dish,
       floor(b.qty_on_hand / bom.qty_base) as dishes_to_clear_batch
from dw.fact_inventory_batch_snapshot b
join latest l on b.snapshot_date = l.d
join dw.dim_ingredient i using (ingredient_id)
join dw.bridge_recipe_bom bom on bom.ingredient_id = b.ingredient_id
join dw.dim_menu_item m on m.item_id = bom.item_id and m.is_active and not m.is_complimentary
where b.expiry_date - b.snapshot_date <= 2;

-- Expected shortage cost for the optimiser, PHP per unmet BASE UNIT (v8; source rows are never edited). The optimiser's shortage variable is a
-- projected shortfall in base units; part of every shortfall is cured by a same-day purchase, so
--     cost = (1 - rho_supplier) x lam_ingredient + rho_supplier x pi_ingredient
--   lam = lost contribution per base unit = sum over dishes (max(0, mean net price - recipe cost) x units sold) / sum (recipe base units x units sold)
--         (PHP per serving / base units per serving; a serving lacking any recipe ingredient cannot be sold; negative margins floored at 0)
--   rho = share of the supplier's shortage events that were cured by a same-day purchase;  pi = emergency premium paid per unit (measured, 0 if none)
--   v15 (option A, 2026-10-19): a supplier with fewer than 5 stockout events (or none) uses the all-supplier rho instead of its own, so one event cannot set a penalty to 0 (MY OWN had a single, cured, event)
-- An ingredient in no sold recipe takes the pooled median of lam / unit cost x its unit cost. Replaces the V6/V7 rule, which used the lost-sales
-- cost of the old ordering policy as if every shortfall were lost.
create or replace view dw.v_ingredient_shortage_penalty as
with price as (
    select item_id, sum(net_sales) / sum(quantity_sold) as price, sum(quantity_sold) as units
    from dw.fact_sales where is_revenue and quantity_sold > 0 group by item_id
), recipe as (
    select b.item_id, b.ingredient_id, b.qty_base as qty,
           sum(b.qty_base * i.standard_unit_cost) over (partition by b.item_id) as recipe_cost
    from dw.bridge_recipe_bom b join dw.dim_ingredient i using (ingredient_id)
), lam as (
    select r.ingredient_id, sum(greatest(p.price - r.recipe_cost, 0) * p.units) / nullif(sum(r.qty * p.units), 0) as lam
    from recipe r join price p using (item_id) group by r.ingredient_id
), rho_supplier as (
    select t.supplier_id, count(*) as n_events, avg((e.outcome = 'EMERGENCY_PURCHASE')::int) as rho
    from dw.fact_stockout_event e join dw.supplier_item_terms t on t.ingredient_id = e.ingredient_id group by t.supplier_id
), rho_pool as (
    select avg((outcome = 'EMERGENCY_PURCHASE')::int) as rho from dw.fact_stockout_event
), rho as (                                   -- v15 (team decision 2026-10-19, option A): a supplier with fewer than 5 recorded stockout events (or none) takes the all-supplier same-day-fix rate
    select s.supplier_id, case when r.n_events >= 5 then r.rho else p.rho end as rho
    from dw.dim_supplier s left join rho_supplier r on r.supplier_id = s.supplier_id cross join rho_pool p
), prem as (
    select e.ingredient_id, (sum(e.emergency_cost_php) - sum(s.qty_emergency * i.standard_unit_cost)) / nullif(sum(s.qty_emergency), 0) as pi   -- emergency quantity = the snapshot's qty_emergency that day
    from dw.fact_stockout_event e join dw.dim_ingredient i using (ingredient_id)
    join dw.fact_inventory_snapshot s on s.snapshot_date = e.event_date and s.ingredient_id = e.ingredient_id
    where e.outcome = 'EMERGENCY_PURCHASE' group by e.ingredient_id
), m as (
    select i.ingredient_id, i.ingredient_code, i.standard_unit_cost, l.lam, greatest(coalesce(p.pi, 0), 0) as pi, r.rho as rho
    from dw.dim_ingredient i left join lam l using (ingredient_id) left join prem p using (ingredient_id)   -- v14: lam uses the full recipe cost; rows only for the inventory scope
    left join dw.supplier_item_terms t on t.ingredient_id = i.ingredient_id left join rho r on r.supplier_id = t.supplier_id
    where i.is_perishable
), pool as (
    select percentile_cont(0.5) within group (order by lam / standard_unit_cost) as multiple from m where lam is not null
)
select m.ingredient_id, m.ingredient_code,
       (1 - m.rho) * coalesce(m.lam, pool.multiple * m.standard_unit_cost) + m.rho * m.pi as penalty_php_per_base_unit
from m cross join pool;

-- Optimiser input: one row per ingredient x planning week. forecast_requirement is forecast x BOM only (paying dishes); ground beef and tuna are mostly
-- used outside the BOM, so total_requirement adds the trailing-28-day off-POS baseline per week. 2026-10-22 (user): it also adds the trailing-28-day
-- recipe use of the staff / management / complimentary sale lines (is_revenue = false), which the paying-dish forecast does not contain (3.2 % of tracked demand,
-- up to 10 % for chicken thigh); staff_weekly_baseline is the last column so that an existing view can still be replaced.
-- What stockouts cost per month (emergency premium + lost contribution margin).


create or replace view dw.v_shortage_cost_month as
select date_trunc('month', event_date)::date as month, count(*) as events,
       count(*) filter (where outcome = 'LOST_SALES') as lost_sales_count,
       sum(emergency_cost_php) as emergency_cost_php, sum(shortage_cost_php) as shortage_cost_php
from dw.fact_stockout_event group by 1;

-- Dish-level forecasting input: paying units per dish and day. Build the item-free grid from dim_date.is_open: a closed day or a
-- documented missing day is not zero demand.
-- Dish = the sellable product. A dish sold as several listings (GrabFood, staff, a second price) shares one menu name, so
-- dw.v_dish groups dim_menu_item by item_name. Forecast at this grain.
create or replace view dw.v_dish as
select m.item_name as dish_name, count(*) as n_items, min(m.item_id) as representative_item_id
from dw.dim_menu_item m
group by m.item_name;

create or replace view dw.v_dish_daily_sales as
select s.sale_date, m.item_name as dish_name, sum(s.quantity_sold) as units, sum(s.net_sales) as net_sales
from dw.fact_sales s join dw.dim_menu_item m using (item_id)
where s.is_revenue group by 1, 2;

create or replace view dw.v_dish_weekly_sales as
select d.week_start_date as week_start, v.dish_name, sum(v.units) as units, sum(v.net_sales) as net_sales,
       count(distinct v.sale_date) as selling_days
from dw.v_dish_daily_sales v join dw.dim_date d on d.date = v.sale_date
group by 1, 2;

-- ===== GRAIN AND TYPE COMMENTS (technical adviser, 2026-10-29) =====
-- Fact constellation: several fact tables share the same CONFORMED dimensions (dim_date, dim_ingredient, dim_supplier, dim_menu_item).
comment on table dw.fact_sales is 'TRANSACTION fact. Grain: one POS sale line. Conformed dimensions: dim_date, dim_menu_item (reaches ingredients through bridge_recipe_bom).';
comment on table dw.fact_inventory_snapshot is 'PERIODIC SNAPSHOT fact (state at the end of each day). Grain: one perishable ingredient x one day. Conformed dimensions: dim_date, dim_ingredient, dim_supplier.';
comment on table dw.fact_inventory_batch_snapshot is 'PERIODIC SNAPSHOT fact. Grain: one stock batch x one day (with expiry date). Conformed dimensions: dim_date, dim_ingredient, dim_supplier.';
comment on table dw.fact_inventory_transaction is 'TRANSACTION fact (movements, not balances). Grain: one ingredient x one day x one movement type (PURCHASE_ORDER, RECEIPT, EMERGENCY_PURCHASE, CONSUMPTION). Conformed dimensions: dim_date, dim_ingredient, dim_supplier.';
comment on table dw.fact_waste is 'TRANSACTION fact. Grain: one wasted batch. Conformed dimensions: dim_date, dim_ingredient, dim_supplier.';
comment on table dw.fact_stockout_event is 'EVENT fact. Grain: one ingredient x one day on which stock was short. Conformed dimensions: dim_date, dim_ingredient.';
comment on table dw.bridge_recipe_bom is 'BOM / recipe bridge. Grain: one menu item x one ingredient (usable quantity per portion). Connects the sales fact (through dim_menu_item) to the inventory facts (through dim_ingredient).';
comment on table dw.supplier_item_terms is 'Bridge. Grain: one ingredient x its supplier (pack size, minimum order). Feeds the purchasing optimiser.';
comment on table dw.dim_date is 'CONFORMED dimension shared by every fact table. One row per calendar day; key = date.';
comment on table dw.dim_ingredient is 'CONFORMED dimension shared by every inventory fact, the BOM bridge and the prescriptive tables. One row per ingredient; key = ingredient_id. standard_unit_cost is PHP per usable unit.';
comment on table dw.dim_supplier is 'CONFORMED dimension shared by the inventory facts, supplier_item_terms and the purchasing plan. One row per supplier; key = supplier_id.';
comment on table dw.dim_menu_item is 'CONFORMED dimension for sales and the BOM bridge. One row per menu item; key = item_id.';

-- =====================================================================
-- Source: model_outputs/010_ingredient_forecast.sql
-- =====================================================================
-- Makisushi DSS: ingredient-level forecasting and optimization results.
-- Creates the active ingredient-level run and result tables and the optimizer input view.
-- Menu-level forecast fallback objects have been retired.
-- Idempotent: safe to run again.

create table if not exists dw.ingredient_forecast_run (
    run_id             bigint generated always as identity primary key,
    created_at         timestamptz not null default now(),
    run_type           text not null check (run_type in ('backtest', 'plan')),
    train_end_date     date not null references dw.dim_date (date),     -- last day of data used (as-of date)
    holdout_start      date,
    holdout_end        date,
    horizon_days       int  not null check (horizon_days > 0),
    weekly_wmape_peso  numeric,     -- headline accuracy of the selected models (backtest)
    bias_peso          numeric,     -- + over-forecast, - under-forecast
    code_version       text,        -- git commit / file hash of the pipeline
    is_selected        boolean not null default false,   -- the plan run the LP input view reads
    notes              text
);
create unique index if not exists ux_ingredient_forecast_run_selected
    on dw.ingredient_forecast_run (is_selected) where is_selected;

create table if not exists dw.ingredient_forecast_profile (
    run_id         bigint not null references dw.ingredient_forecast_run (run_id) on delete cascade,
    ingredient_id  int    not null references dw.dim_ingredient (ingredient_id),
    target         text   not null check (target in ('bom_demand', 'consumption')),
    demand_class   text   check (demand_class in ('smooth', 'erratic', 'intermittent', 'lumpy')),
    adi            numeric,
    cv2            numeric,
    off_pos_share  numeric,
    yield_pct      numeric,          -- recipe demand / recorded consumption, training window only
    primary key (run_id, ingredient_id)
);

create table if not exists dw.fact_ingredient_forecast_accuracy (
    run_id         bigint not null references dw.ingredient_forecast_run (run_id) on delete cascade,
    ingredient_id  int    not null references dw.dim_ingredient (ingredient_id),
    model_name     text   not null,  -- SES | SARIMA | HW | ML | SBA | SNAIVE | BOM+BASE
    weekly_wmape   numeric,
    daily_wmape    numeric,
    mase           numeric,
    rmse           numeric,
    bias           numeric,
    passes_mase    boolean,
    is_selected    boolean not null default false,
    primary key (run_id, ingredient_id, model_name)
);

create table if not exists dw.fact_ingredient_forecast (
    run_id         bigint not null references dw.ingredient_forecast_run (run_id) on delete cascade,
    ingredient_id  int    not null references dw.dim_ingredient (ingredient_id),
    model_name     text   not null,
    target_date    date   not null references dw.dim_date (date),
    forecast_qty   numeric not null check (forecast_qty >= 0),   -- base units, customer demand (or consumption)
    lower80        numeric, upper80 numeric,
    lower95        numeric, upper95 numeric,
    purchase_qty   numeric not null check (purchase_qty >= 0),   -- forecast / yield: what has to be bought
    is_selected    boolean not null default false,
    primary key (run_id, ingredient_id, model_name, target_date)
);
create index if not exists ix_fact_ingredient_forecast_sel on dw.fact_ingredient_forecast (run_id, is_selected);

create table if not exists dw.ingredient_optimization_run (
    opt_run_id         bigint generated always as identity primary key,
    forecast_run_id    bigint not null references dw.ingredient_forecast_run (run_id) on delete cascade,
    created_at         timestamptz not null default now(),
    plan_start         date not null,
    horizon_weeks      int  not null check (horizon_weeks > 0),
    scenario           text not null check (scenario in ('min_spoilage', 'balanced', 'max_availability')),
    budget_php         numeric,          -- PHP cap for the period named in the policy text (weekly for v3, monthly for v4_recommended); null = no budget
    solve_method       text not null check (solve_method in ('LP', 'LP_ROUNDED', 'MILP')),
    solver_status      text,
    objective_php      numeric,
    purchase_php       numeric,
    over_budget        boolean,
    code_version       text
);

create table if not exists dw.fact_ingredient_replenishment_plan (
    opt_run_id      bigint not null references dw.ingredient_optimization_run (opt_run_id) on delete cascade,
    ingredient_id   int    not null references dw.dim_ingredient (ingredient_id),
    week_no         int    not null,
    supplier_id     int    references dw.dim_supplier (supplier_id),
    demand_qty      numeric,
    packs           numeric,
    order_qty       numeric check (order_qty >= 0),
    order_cost_php  numeric,
    end_stock_qty   numeric,
    shortage_qty    numeric,
    waste_qty       numeric,
    safety_deficit  numeric,
    primary key (opt_run_id, ingredient_id, week_no)
);

-- User-entered checklist outcomes for a stored plan. The generated recommendations
-- remain in fact_ingredient_replenishment_plan; this table records follow-through.
create table if not exists dw.fact_recommendation_outcome (
    opt_run_id             bigint not null references dw.ingredient_optimization_run (opt_run_id) on delete cascade,
    ingredient_id          int    not null references dw.dim_ingredient (ingredient_id),
    week_start             date   not null,
    implemented            boolean not null,
    actual_order_qty       numeric check (actual_order_qty is null or actual_order_qty >= 0),
    actual_waste_qty       numeric check (actual_waste_qty is null or actual_waste_qty >= 0),
    actual_stockout_days   smallint check (actual_stockout_days is null or actual_stockout_days between 0 and 7),
    recorded_at            timestamptz not null default now(),
    primary key (opt_run_id, ingredient_id, week_start)
);
create index if not exists ix_fact_recommendation_outcome_week
    on dw.fact_recommendation_outcome (week_start desc, ingredient_id);

-- LP input view: the current storage-free columns of 01_schema.sql (storage capacity is out of scope and was removed) + requirement_source at the end.
-- 2026-10-29: the three storage columns and the dim_storage join were removed so that this script applies on the storage-free schema.
create or replace view dw.v_lp_ingredient_week_input as
with ing_champion as (
    select r.run_id
    from dw.ingredient_forecast_run r
    where r.run_type = 'plan'
      and case
            when coalesce(current_setting('makisushi.ingredient_forecast_run_id', true), '') <> ''
              then r.run_id = current_setting('makisushi.ingredient_forecast_run_id', true)::bigint
            else r.is_selected
          end
    order by r.created_at desc
    limit 1
), req as (
    select i0.ingredient_id,
           wk.week_start,
           coalesce(r.forecast_requirement, 0::numeric) as forecast_requirement,
           wk.forecast_days,
           'ingredient'::text as requirement_source
    from (
        select date_trunc('week', f.target_date)::date as week_start,
               count(distinct f.target_date) as forecast_days
        from dw.fact_ingredient_forecast f
        join ing_champion c on c.run_id = f.run_id
        where f.is_selected
        group by 1
    ) wk
    cross join dw.dim_ingredient i0
    left join (
        select f.ingredient_id,
               date_trunc('week', f.target_date)::date as week_start,
               sum(f.purchase_qty) as forecast_requirement
        from dw.fact_ingredient_forecast f
        join ing_champion c on c.run_id = f.run_id
        where f.is_selected
        group by 1, 2
    ) r on r.ingredient_id = i0.ingredient_id and r.week_start = wk.week_start
    where i0.is_perishable
), latest as (
    select distinct on (ingredient_id) ingredient_id, closing_qty, on_order_qty
    from dw.fact_inventory_snapshot
    order by ingredient_id, snapshot_date desc
), off as (
    select ingredient_id, sum(qty_off_pos_use) / 28.0 * 7 as off_pos_weekly_baseline
    from dw.fact_inventory_snapshot
    where snapshot_date > (select max(snapshot_date) from dw.fact_inventory_snapshot) - 28
    group by ingredient_id
), staff as (
    select b.ingredient_id,
           sum(s.quantity_sold::numeric * b.qty_base) / 28.0 * 7 as staff_weekly_baseline
    from dw.fact_sales s
    join dw.bridge_recipe_bom b on b.item_id = s.item_id
    where not s.is_revenue
      and s.sale_date > (select max(snapshot_date) from dw.fact_inventory_snapshot) - 28
    group by b.ingredient_id
)
select q.ingredient_id,
       i.ingredient_code,
       q.week_start,
       q.forecast_requirement,
       l.closing_qty as on_hand_qty,
       l.on_order_qty,
       i.standard_unit_cost as unit_cost,
       sit.pack_size_base,
       sit.min_order_packs,
       sit.min_order_packs::numeric * sit.pack_size_base as moq_base,
       sup.lead_time_days,
       sup.delivery_interval_days,
       i.shelf_life_days,
       i.is_perishable,
       i.storage_type,
       sit.supplier_id,
       coalesce(o.off_pos_weekly_baseline, 0::numeric) as off_pos_weekly_baseline,
       q.forecast_requirement as total_requirement,
       pen.penalty_php_per_base_unit as shortage_penalty_php_per_unit,
       coalesce(sf.staff_weekly_baseline, 0::numeric) as staff_weekly_baseline,
       q.requirement_source
from req q
join dw.dim_ingredient i using (ingredient_id)
left join latest l using (ingredient_id)
left join off o using (ingredient_id)
left join staff sf on sf.ingredient_id = q.ingredient_id
left join dw.supplier_item_terms sit on sit.ingredient_id = q.ingredient_id
left join dw.dim_supplier sup on sup.supplier_id = sit.supplier_id
left join dw.v_ingredient_shortage_penalty pen on pen.ingredient_id = q.ingredient_id;

comment on view dw.v_lp_ingredient_week_input is
  'LP input per perishable ingredient and week, based on the selected ingredient-level plan forecast.';\n

-- =====================================================================
-- Source: model_outputs/011_policy6_columns.sql
-- =====================================================================
-- Makisushi DSS: columns needed to store the frozen model's Policy 6 plan (2026-10-24).
-- Nullable columns on the Option C tables only (sql/010); no existing data changes. Idempotent.
-- Applied by 05_write_db.py inside its transaction (a dry run rolls it back together with the data).

alter table dw.ingredient_optimization_run
    add column if not exists policy text;                    -- e.g. 'Policy 6 (frozen model)'

alter table dw.fact_ingredient_replenishment_plan
    add column if not exists ordering_rule text,             -- 'weekly MILP + daily top-up' | 'order-up-to' | 'daily market buy'
    add column if not exists service_level numeric;          -- per-item service level (Policy 6), null for daily market buy

-- =====================================================================
-- Source: model_outputs/012_model_version.sql
-- =====================================================================
-- Makisushi DSS: tag every ingredient-level forecast run with the model version that produced it (2026-10-24).
-- 'v1_2yr' = fixed Holt-Winters on the 730 days before each origin; 'v2_5yr' = all history from 2021-09-01 (expanding).
-- Nullable, idempotent; applied by 05_write_db.py inside its transaction (a dry run rolls it back).
alter table dw.ingredient_forecast_run
    add column if not exists model_version text;

-- =====================================================================
-- Source: migrations/20261203_remove_service_level_test_table.sql
-- =====================================================================
-- The empty service-level test placeholder was retired. Evaluation results
-- must be persisted before a result mart is defined.
drop view if exists dw.v_service_level_test restrict;

-- =====================================================================
-- Source: 04_marts.sql
-- =====================================================================
-- Core monthly perishable waste and stockout mart. Additional dashboard marts
-- are defined in model_outputs/05_model_marts.sql, 06_reporting_marts.sql and
-- 07_defense_marts.sql.
create schema if not exists mart;

drop view if exists mart.shortage_waste_summary restrict;
create view mart.shortage_waste_summary with (security_invoker = true) as
with w as (
    select date_trunc('month', waste_date)::date as month, ingredient_id,
           count(*) as waste_events,
           count(*) filter (where waste_reason = 'expiry') as expiry_events,
           count(*) filter (where waste_reason = 'spoilage') as spoilage_events,
           count(*) filter (where waste_reason not in ('expiry', 'spoilage')) as other_waste_events,
           sum(waste_qty) as waste_qty,
           sum(waste_value_php) as waste_value_php,
           sum(waste_value_php) filter (where waste_reason = 'expiry') as expiry_value_php,
           sum(waste_value_php) filter (where waste_reason = 'spoilage') as spoilage_value_php
    from dw.fact_waste group by 1, 2
), s as (
    select date_trunc('month', event_date)::date as month, ingredient_id,
           count(*) as stockout_event_days,
           count(*) filter (where outcome = 'EMERGENCY_PURCHASE') as emergency_purchase_days,
           count(*) filter (where outcome = 'LOST_SALES') as lost_sales_days,
           sum(unmet_qty) as unmet_qty,
           sum(emergency_cost_php) as emergency_cost_php,
           sum(shortage_cost_php) as shortage_cost_php
    from dw.fact_stockout_event group by 1, 2
)
select coalesce(w.month, s.month) as month,
       coalesce(w.ingredient_id, s.ingredient_id) as ingredient_id,
       i.ingredient_code, i.ingredient_name, i.category, i.base_uom,
       coalesce(w.waste_events, 0) as waste_events,
       coalesce(w.expiry_events, 0) as expiry_events,
       coalesce(w.spoilage_events, 0) as spoilage_events,
       coalesce(w.other_waste_events, 0) as other_waste_events,
       coalesce(w.waste_qty, 0) as waste_qty,
       coalesce(w.waste_value_php, 0) as waste_value_php,
       coalesce(w.expiry_value_php, 0) as expiry_value_php,
       coalesce(w.spoilage_value_php, 0) as spoilage_value_php,
       coalesce(s.stockout_event_days, 0) as stockout_event_days,
       coalesce(s.emergency_purchase_days, 0) as emergency_purchase_days,
       coalesce(s.lost_sales_days, 0) as lost_sales_days,
       coalesce(s.unmet_qty, 0) as unmet_qty,
       coalesce(s.emergency_cost_php, 0) as emergency_cost_php,
       coalesce(s.shortage_cost_php, 0) as shortage_cost_php
from w full join s on s.month = w.month and s.ingredient_id = w.ingredient_id
join dw.dim_ingredient i on i.ingredient_id = coalesce(w.ingredient_id, s.ingredient_id)
where i.is_perishable;

comment on view mart.shortage_waste_summary is
  'Monthly perishable mart. Grain: month x ingredient. Waste and stockout facts are aggregated separately; waste_events counts records, while stockout_event_days counts ingredient-days, not shortage episodes.';

-- Source: model_outputs/05_model_marts.sql
-- =====================================================================
-- =====================================================================
-- Makisushi DSS: dashboard views over the INGREDIENT-LEVEL model results (2026-10-29)
-- Run after 04_marts.sql and model_outputs/010, 011, 012. Read-only views; no table or column is changed. Idempotent (create or replace).
-- Why: the pipeline forecasts and plans per ingredient (dw.ingredient_forecast_run, dw.fact_ingredient_forecast, dw.ingredient_optimization_run,
-- dw.fact_ingredient_replenishment_plan), while mart.forecast_* in 04_marts.sql read the menu-item tables the pipeline does not fill.
--   mart.ingredient_forecast_daily          the selected plan run: forecast with 80% / 95% intervals and the quantity to buy, per ingredient and day
--   mart.ingredient_forecast_vs_actual      the latest backtest run against what the kitchen needed (BOM demand or recorded consumption, as the profile says)
--   mart.ingredient_forecast_scorecard      accuracy per ingredient and model (weekly WMAPE, MASE, bias) of the latest backtest run
--   mart.ingredient_replenishment_plan      the explicit owner-priority Balanced plan; What-if runs are separate
-- All views are security_invoker, like the others in this schema. Keep schema mart out of Settings > API > Exposed schemas unless row level security is on.
-- =====================================================================
create schema if not exists mart;

create or replace view mart.ingredient_forecast_daily with (security_invoker = true) as
select r.run_id, r.model_version, r.train_end_date,
       f.target_date, d.day_of_week, d.week_start_date, d.is_weekend, d.is_holiday, d.is_payday, d.is_open,
       f.ingredient_id, i.ingredient_code, i.ingredient_name, i.category, i.storage_type, i.base_uom,
       f.model_name, f.forecast_qty, f.lower80, f.upper80, f.lower95, f.upper95, f.purchase_qty,
       i.is_perishable
from dw.fact_ingredient_forecast f
join dw.ingredient_forecast_run r on r.run_id = f.run_id and r.run_type = 'plan' and r.is_selected
join dw.dim_ingredient i          on i.ingredient_id = f.ingredient_id
join dw.dim_date d                on d.date = f.target_date
where f.is_selected;

create or replace view mart.ingredient_forecast_vs_actual with (security_invoker = true) as
with bt as (
    select run_id, model_version from dw.ingredient_forecast_run
    where run_type = 'backtest' order by created_at desc limit 1
),
prof as (                                    -- how the target of each ingredient is defined (recorded consumption when most of its use is off the POS)
    select p.ingredient_id, p.target
    from dw.ingredient_forecast_profile p
    join (select run_id from dw.ingredient_forecast_run where run_type = 'plan' and is_selected) s on s.run_id = p.run_id
),
bom_use as (
    select s.sale_date, b.ingredient_id, sum(s.quantity_sold * b.qty_base) as qty
    from dw.fact_sales s join dw.bridge_recipe_bom b on b.item_id = s.item_id
    where s.is_revenue group by 1, 2
),
cons as (
    select snapshot_date as sale_date, ingredient_id, qty_consumed as qty from dw.fact_inventory_snapshot
)
select f.run_id, bt.model_version, f.target_date, d.week_start_date, f.ingredient_id, i.ingredient_code, i.ingredient_name, i.category,
       pr.target as actual_basis,
       f.forecast_qty,
       coalesce(case when pr.target = 'consumption' then c.qty else u.qty end, 0)                         as actual_qty,
       f.forecast_qty - coalesce(case when pr.target = 'consumption' then c.qty else u.qty end, 0)        as error_qty,
       abs(f.forecast_qty - coalesce(case when pr.target = 'consumption' then c.qty else u.qty end, 0))   as abs_error_qty,
       i.is_perishable
from dw.fact_ingredient_forecast f
join bt                       on bt.run_id = f.run_id
join dw.dim_ingredient i      on i.ingredient_id = f.ingredient_id
join dw.dim_date d            on d.date = f.target_date
left join prof pr             on pr.ingredient_id = f.ingredient_id
left join bom_use u           on u.ingredient_id = f.ingredient_id and u.sale_date = f.target_date
left join cons c              on c.ingredient_id = f.ingredient_id and c.sale_date = f.target_date;

create or replace view mart.ingredient_forecast_scorecard with (security_invoker = true) as
with bt as (
    select run_id, model_version, holdout_start, holdout_end from dw.ingredient_forecast_run
    where run_type = 'backtest' order by created_at desc limit 1
)
select bt.run_id, bt.model_version, bt.holdout_start, bt.holdout_end,
       a.ingredient_id, i.ingredient_code, i.ingredient_name, i.category,
       a.model_name, a.weekly_wmape, a.daily_wmape, a.mase, a.rmse, a.bias, a.passes_mase, a.is_selected,
       i.is_perishable
from dw.fact_ingredient_forecast_accuracy a
join bt on bt.run_id = a.run_id
join dw.dim_ingredient i on i.ingredient_id = a.ingredient_id;

-- Supplier Purchasing List (manuscript 3.4.5): where to buy, how much, when it arrives. The supplier's contact number is dw.dim_supplier.contact_info.
create or replace view mart.ingredient_replenishment_plan with (security_invoker = true) as
with selected_forecast as (
    select run_id from dw.ingredient_forecast_run
    where run_type = 'plan' and is_selected
    order by created_at desc, run_id desc limit 1
), latest as (
    select o.opt_run_id from dw.ingredient_optimization_run o
    join selected_forecast f on f.run_id = o.forecast_run_id
    where o.policy ilike '%owner priority ''Balanced''%'
    order by o.created_at desc, o.opt_run_id desc limit 1
)
select p.opt_run_id, o.created_at as run_created_at, o.forecast_run_id, o.policy, o.scenario, o.solve_method, o.solver_status,
       o.budget_php, o.over_budget, o.plan_start,
       o.plan_start + 7 * (p.week_no - 1)                                         as week_start,
       p.week_no, p.ingredient_id, i.ingredient_code, i.ingredient_name, i.category, i.storage_type, i.base_uom,
       p.supplier_id, s.supplier_name, s.contact_info, s.lead_time_days, s.delivery_interval_days,
       case when p.ordering_rule = 'daily market buy'
            then 'market top-up only when stock is short'
            else p.ordering_rule end as ordering_rule,
       p.service_level,
       p.demand_qty, p.packs, p.order_qty, p.order_cost_php,
       p.end_stock_qty, p.shortage_qty, p.waste_qty, p.safety_deficit,
       case when p.end_stock_qty is not null and p.demand_qty > 0 then p.end_stock_qty / (p.demand_qty / 7.0) end as end_stock_days_of_use,
       i.is_perishable
from dw.fact_ingredient_replenishment_plan p
join latest l                 on l.opt_run_id = p.opt_run_id
join dw.ingredient_optimization_run o on o.opt_run_id = p.opt_run_id
join dw.dim_ingredient i      on i.ingredient_id = p.ingredient_id
left join dw.dim_supplier s   on s.supplier_id = p.supplier_id;

comment on view mart.ingredient_replenishment_plan is
  'Default Supplier Purchasing Plan from the explicit owner-priority Balanced run for the latest selected forecast. What-if runs are reported separately; plan waste and shortage fields are estimates.';
-- Source: model_outputs/06_reporting_marts.sql
-- =====================================================================
-- Reporting marts for Power BI / analytics consumers.
-- Regular views: each exposes a stable reporting grain over dw.* without
-- copying source data. Use materialized views only if query performance later
-- requires scheduled refreshes.

create schema if not exists mart;

-- Grain: sale date x menu item x channel x revenue flag.
create or replace view mart.sales_daily with (security_invoker = true) as
select f.sale_date,
       d.week_start_date,
       d.iso_year,
       d.iso_week,
       f.item_id,
       m.item_name,
       m.category_name,
       m.category_group,
       f.channel,
       f.is_revenue,
       count(*) as sale_lines,
       sum(f.quantity_sold) as units_sold,
       sum(f.gross_sales) as gross_sales_php,
       sum(f.discount) as discount_php,
       sum(f.net_sales) as net_sales_php
from dw.fact_sales f
join dw.dim_date d on d.date = f.sale_date
join dw.dim_menu_item m on m.item_id = f.item_id
group by f.sale_date, d.week_start_date, d.iso_year, d.iso_week,
         f.item_id, m.item_name, m.category_name, m.category_group,
         f.channel, f.is_revenue;

-- Grain: ISO week x menu item x channel x revenue flag.
create or replace view mart.sales_weekly with (security_invoker = true) as
select d.week_start_date,
       d.iso_year,
       d.iso_week,
       f.item_id,
       m.item_name,
       m.category_name,
       m.category_group,
       f.channel,
       f.is_revenue,
       count(*) as sale_lines,
       sum(f.quantity_sold) as units_sold,
       sum(f.gross_sales) as gross_sales_php,
       sum(f.discount) as discount_php,
       sum(f.net_sales) as net_sales_php,
       count(distinct f.sale_date) as selling_days
from dw.fact_sales f
join dw.dim_date d on d.date = f.sale_date
join dw.dim_menu_item m on m.item_id = f.item_id
group by d.week_start_date, d.iso_year, d.iso_week,
         f.item_id, m.item_name, m.category_name, m.category_group,
         f.channel, f.is_revenue;

-- Grain: snapshot date x ingredient. Includes ledger and batch reconciliation measures.
create or replace view mart.inventory_daily with (security_invoker = true) as
select s.snapshot_date,
       d.week_start_date,
       d.iso_year,
       d.iso_week,
       s.ingredient_id,
       i.ingredient_code,
       i.ingredient_name,
       i.category as ingredient_category,
       i.storage_type,
       i.base_uom,
       s.supplier_id,
       sup.supplier_name,
       s.opening_qty,
       s.qty_received,
       s.qty_emergency,
       s.qty_consumed,
       s.qty_off_pos_use,
       s.qty_wasted,
       s.closing_qty,
       s.order_qty,
       s.on_order_qty,
       s.reorder_point,
       l.imbalance as ledger_imbalance_qty,
       b.difference as batch_balance_difference_qty
from dw.fact_inventory_snapshot s
join dw.dim_date d on d.date = s.snapshot_date
join dw.dim_ingredient i on i.ingredient_id = s.ingredient_id
left join dw.dim_supplier sup on sup.supplier_id = s.supplier_id
left join dw.v_inventory_ledger_check l on l.snapshot_date = s.snapshot_date and l.ingredient_id = s.ingredient_id
left join dw.v_batch_snapshot_check b on b.snapshot_date = s.snapshot_date and b.ingredient_id = s.ingredient_id;

-- Grain: batch x snapshot date. Keeps one row per batch snapshot (no menu/BOM join multiplication).
create or replace view mart.inventory_batch_daily with (security_invoker = true) as
select b.snapshot_date,
       d.week_start_date,
       b.batch_id,
       b.ingredient_id,
       i.ingredient_code,
       i.ingredient_name,
       i.category as ingredient_category,
       i.storage_type,
       i.base_uom,
       b.supplier_id,
       sup.supplier_name,
       b.received_date,
       b.expiry_date,
       b.expiry_date - b.snapshot_date as days_to_expiry,
       b.qty_on_hand,
       b.unit_cost,
       round(b.qty_on_hand * b.unit_cost, 2) as inventory_value_php,
       (b.expiry_date - b.snapshot_date <= 2) as is_near_expiry
from dw.fact_inventory_batch_snapshot b
join dw.dim_date d on d.date = b.snapshot_date
join dw.dim_ingredient i on i.ingredient_id = b.ingredient_id
left join dw.dim_supplier sup on sup.supplier_id = b.supplier_id;

comment on view mart.sales_daily is 'Sales mart, grain: sale date x menu item x channel x revenue flag.';
comment on view mart.sales_weekly is 'Sales mart, grain: ISO week x menu item x channel x revenue flag.';
comment on view mart.inventory_daily is 'Inventory mart, grain: snapshot date x ingredient, including ledger and batch balance checks.';
comment on view mart.inventory_batch_daily is 'Batch inventory mart, grain: batch x snapshot date, with remaining shelf life and inventory value.';

-- Source: migrations/20261209_defense_marts.sql
-- =====================================================================
-- Makisushi DSS: defense-ready subject marts (2026-12-09).
-- Run after model_outputs/05_model_marts.sql and 06_reporting_marts.sql.
-- Reporting views over dw.* plus sourced held-out replay results; operational source facts are not changed.

create schema if not exists mart;

-- Retire the empty placeholder; evaluation results must be stored before a
-- service-level evaluation mart is created.
drop view if exists dw.v_service_level_test restrict;

-- Correct the old event label and keep waste and shortage facts aggregated
-- separately before joining at month x ingredient grain.
drop view if exists mart.shortage_waste_summary restrict;
create view mart.shortage_waste_summary with (security_invoker = true) as
with w as (
    select date_trunc('month', waste_date)::date as month, ingredient_id,
           count(*) as waste_events,
           count(*) filter (where waste_reason = 'expiry') as expiry_events,
           count(*) filter (where waste_reason = 'spoilage') as spoilage_events,
           count(*) filter (where waste_reason not in ('expiry', 'spoilage')) as other_waste_events,
           sum(waste_qty) as waste_qty,
           sum(waste_value_php) as waste_value_php,
           sum(waste_value_php) filter (where waste_reason = 'expiry') as expiry_value_php,
           sum(waste_value_php) filter (where waste_reason = 'spoilage') as spoilage_value_php
    from dw.fact_waste group by 1, 2
), s as (
    select date_trunc('month', event_date)::date as month, ingredient_id,
           count(*) as stockout_event_days,
           count(*) filter (where outcome = 'EMERGENCY_PURCHASE') as emergency_purchase_days,
           count(*) filter (where outcome = 'LOST_SALES') as lost_sales_days,
           sum(unmet_qty) as unmet_qty,
           sum(emergency_cost_php) as emergency_cost_php,
           sum(shortage_cost_php) as shortage_cost_php
    from dw.fact_stockout_event group by 1, 2
)
select coalesce(w.month, s.month) as month,
       coalesce(w.ingredient_id, s.ingredient_id) as ingredient_id,
       i.ingredient_code, i.ingredient_name, i.category, i.base_uom, i.is_perishable,
       coalesce(w.waste_events, 0) as waste_events,
       coalesce(w.expiry_events, 0) as expiry_events,
       coalesce(w.spoilage_events, 0) as spoilage_events,
       coalesce(w.other_waste_events, 0) as other_waste_events,
       coalesce(w.waste_qty, 0) as waste_qty,
       coalesce(w.waste_value_php, 0) as waste_value_php,
       coalesce(w.expiry_value_php, 0) as expiry_value_php,
       coalesce(w.spoilage_value_php, 0) as spoilage_value_php,
       coalesce(s.stockout_event_days, 0) as stockout_event_days,
       coalesce(s.emergency_purchase_days, 0) as emergency_purchase_days,
       coalesce(s.lost_sales_days, 0) as lost_sales_days,
       coalesce(s.unmet_qty, 0) as unmet_qty,
       coalesce(s.emergency_cost_php, 0) as emergency_cost_php,
       coalesce(s.shortage_cost_php, 0) as shortage_cost_php
from w full join s on s.month = w.month and s.ingredient_id = w.ingredient_id
join dw.dim_ingredient i on i.ingredient_id = coalesce(w.ingredient_id, s.ingredient_id)
where i.is_perishable;
comment on view mart.shortage_waste_summary is
  'Monthly perishable mart. Grain: month x ingredient. Waste and stockout facts are aggregated separately; waste_events counts records, while stockout_event_days counts ingredient-days, not shortage episodes.';

-- Explicit perishable-only marts for manuscript reporting; broader existing
-- ingredient marts remain available to the DSS.
create or replace view mart.perishable_forecast_daily with (security_invoker = true) as
select f.*, true as is_perishable
from mart.ingredient_forecast_daily f
join dw.dim_ingredient i using (ingredient_id)
where i.is_perishable;

create or replace view mart.perishable_forecast_scorecard with (security_invoker = true) as
select f.*, true as is_perishable
from mart.ingredient_forecast_scorecard f
join dw.dim_ingredient i using (ingredient_id)
where i.is_perishable;

create or replace view mart.perishable_forecast_vs_actual with (security_invoker = true) as
select f.*, true as is_perishable
from mart.ingredient_forecast_vs_actual f
join dw.dim_ingredient i using (ingredient_id)
where i.is_perishable;

comment on view mart.perishable_forecast_daily is 'Selected forecasts for the 20 perishable ingredients. Grain: run x date x ingredient.';
comment on view mart.perishable_forecast_scorecard is 'Latest saved backtest for the 20 perishables. Grain: backtest run x ingredient x model.';
comment on view mart.perishable_forecast_vs_actual is 'Backtest forecasts aligned with actuals for the 20 perishables. Grain: date x ingredient; actual_basis states the comparison basis.';

-- Waste by reason without mixing unlike facts. Grain: month x ingredient x reason.
create or replace view mart.ingredient_waste_monthly with (security_invoker = true) as
select date_trunc('month', w.waste_date)::date as month,
       w.ingredient_id, i.ingredient_code, i.ingredient_name, i.category,
       i.base_uom, w.waste_reason,
       count(*) as waste_events,
       count(distinct w.batch_id) as affected_batches,
       sum(w.waste_qty) as waste_qty,
       sum(w.waste_value_php) as waste_value_php
from dw.fact_waste w
join dw.dim_ingredient i using (ingredient_id)
where i.is_perishable
group by 1, 2, 3, 4, 5, 6, 7;
comment on view mart.ingredient_waste_monthly is 'Perishable waste mart. Grain: month x ingredient x recorded reason; event count is distinct from affected batch count.';

-- Derive episode duration from consecutive recorded dates for the same ingredient.
create or replace view mart.ingredient_stockout_episodes with (security_invoker = true) as
with daily as (
    select event_date, ingredient_id,
           count(*) as event_rows,
           count(*) filter (where outcome = 'EMERGENCY_PURCHASE') as emergency_rows,
           count(*) filter (where outcome = 'LOST_SALES') as lost_sales_rows,
           sum(unmet_qty) as unmet_qty,
           sum(emergency_cost_php) as emergency_cost_php,
           sum(shortage_cost_php) as shortage_cost_php
    from dw.fact_stockout_event group by event_date, ingredient_id
), islands as (
    select *, event_date - row_number() over (partition by ingredient_id order by event_date)::integer as episode_key
    from daily
)
select i.ingredient_id, i.ingredient_code, i.ingredient_name, i.base_uom,
       min(x.event_date) as episode_start, max(x.event_date) as episode_end,
       count(*) as consecutive_shortage_days,
       sum(x.event_rows) as recorded_event_rows,
       sum(x.emergency_rows) as emergency_purchase_days,
       sum(x.lost_sales_rows) as lost_sales_days,
       sum(x.unmet_qty) as unmet_qty,
       sum(x.emergency_cost_php) as emergency_cost_php,
       sum(x.shortage_cost_php) as shortage_cost_php
from islands x join dw.dim_ingredient i using (ingredient_id)
where i.is_perishable
group by i.ingredient_id, i.ingredient_code, i.ingredient_name, i.base_uom, x.episode_key;
comment on view mart.ingredient_stockout_episodes is 'Recorded shortage mart. Grain: one consecutive-calendar-day episode per ingredient. This is not a modeled replay.';

-- One latest batch row per perishable batch. Dish suggestions are separate
-- because a batch may match multiple dishes and its value would then repeat.
create or replace view mart.expiry_risk_latest with (security_invoker = true) as
with latest as (select max(snapshot_date) as snapshot_date from dw.fact_inventory_batch_snapshot)
select b.snapshot_date, b.batch_id, b.ingredient_id, i.ingredient_code,
       i.ingredient_name, i.category, i.base_uom, b.supplier_id, s.supplier_name,
       b.received_date, b.expiry_date, b.expiry_date - b.snapshot_date as days_to_expiry,
       (b.expiry_date < b.snapshot_date) as past_expiry_date,
       (b.expiry_date between b.snapshot_date and b.snapshot_date + 2) as due_within_2_days,
       b.qty_on_hand, b.unit_cost, round(b.qty_on_hand * b.unit_cost, 2) as batch_value_php
from dw.fact_inventory_batch_snapshot b
join latest l on l.snapshot_date = b.snapshot_date
join dw.dim_ingredient i using (ingredient_id)
left join dw.dim_supplier s using (supplier_id)
where i.is_perishable and b.qty_on_hand > 0;
comment on view mart.expiry_risk_latest is 'Latest batch snapshot, one row per batch. Batch value is not repeated across menu dishes.';

create or replace view mart.near_expiry_dish_candidates with (security_invoker = true) as
select p.snapshot_date, p.days_to_expiry, p.ingredient_code, p.ingredient_name,
       p.batch_id, p.qty_on_hand, p.base_uom,
       p.value_at_risk_php as batch_value_php_repeated_per_candidate,
       p.item_id, p.item_name, p.qty_per_dish, p.dishes_to_clear_batch
from dw.v_near_expiry_promotion p;
comment on view mart.near_expiry_dish_candidates is 'Grain: batch x dish candidate. Batch value repeats per candidate; do not sum this value across dishes.';

-- Select the explicitly named Balanced owner-priority plan for the latest
-- selected forecast. Equal timestamps among What-if runs cannot replace it.
create or replace view mart.ingredient_replenishment_plan with (security_invoker = true) as
with selected_forecast as (
    select run_id from dw.ingredient_forecast_run
    where run_type = 'plan' and is_selected
    order by created_at desc, run_id desc limit 1
), selected_run as (
    select o.opt_run_id from dw.ingredient_optimization_run o
    join selected_forecast f on f.run_id = o.forecast_run_id
    where o.policy ilike '%owner priority ''Balanced''%'
    order by o.created_at desc, o.opt_run_id desc limit 1
)
select p.opt_run_id, o.created_at as run_created_at, o.forecast_run_id,
       o.policy, o.scenario, o.solve_method, o.solver_status, o.budget_php,
       o.over_budget, o.plan_start, o.plan_start + 7 * (p.week_no - 1) as week_start,
       p.week_no, p.ingredient_id, i.ingredient_code, i.ingredient_name,
       i.category, i.storage_type, i.base_uom,
       p.supplier_id, s.supplier_name, s.contact_info, s.lead_time_days,
       s.delivery_interval_days,
       case when p.ordering_rule = 'daily market buy'
            then 'market top-up only when stock is short'
            else p.ordering_rule end as ordering_rule,
       p.service_level,
       p.demand_qty, p.packs, p.order_qty, p.order_cost_php, p.end_stock_qty,
       p.shortage_qty, p.waste_qty, p.safety_deficit,
       case when p.end_stock_qty is not null and p.demand_qty > 0
            then p.end_stock_qty / (p.demand_qty / 7.0) end as end_stock_days_of_use,
       i.is_perishable
from dw.fact_ingredient_replenishment_plan p
join selected_run chosen using (opt_run_id)
join dw.ingredient_optimization_run o using (opt_run_id)
join dw.dim_ingredient i using (ingredient_id)
left join dw.dim_supplier s using (supplier_id);
comment on view mart.ingredient_replenishment_plan is 'Default purchasing mart. Grain: explicit Balanced run x ingredient x week. What-if runs are summarized separately.';

-- All saved optimizer alternatives; these are modelled plan outputs, not replay outcomes.
create or replace view mart.replenishment_option_summary with (security_invoker = true) as
with selected_forecast as (
    select run_id from dw.ingredient_forecast_run
    where run_type = 'plan' and is_selected
    order by created_at desc, run_id desc limit 1
)
select o.opt_run_id, o.forecast_run_id, o.created_at as run_created_at,
       o.plan_start, o.horizon_weeks, o.scenario, o.policy, o.solve_method,
       o.solver_status, o.budget_php, o.over_budget,
       max(p.service_level) filter (where p.ordering_rule <> 'daily market buy') as service_level,
       round(100 * max(p.service_level) filter (where p.ordering_rule <> 'daily market buy'), 1) as service_level_pct,
       count(distinct p.ingredient_id) as ingredient_count,
       count(distinct p.ingredient_id) filter (where p.ordering_rule <> 'daily market buy') as milp_ingredient_count,
       count(distinct p.ingredient_id) filter (where p.ordering_rule = 'daily market buy') as market_rule_ingredient_count,
       sum(p.order_cost_php) as estimated_order_cost_php,
       sum(p.shortage_qty) as planned_shortage_qty,
       sum(p.waste_qty) as planned_waste_qty
from dw.ingredient_optimization_run o
join selected_forecast f on f.run_id = o.forecast_run_id
join dw.fact_ingredient_replenishment_plan p using (opt_run_id)
group by o.opt_run_id, o.forecast_run_id, o.created_at, o.plan_start,
         o.horizon_weeks, o.scenario, o.policy, o.solve_method,
         o.solver_status, o.budget_php, o.over_budget;
comment on view mart.replenishment_option_summary is 'Grain: one row per saved optimizer run. Costs, shortage and waste are plan estimates, not evaluation-year outcomes.';

-- Join entered follow-up evidence to the exact recommendation line.
create or replace view mart.ingredient_recommendation_followup with (security_invoker = true) as
select o.opt_run_id, r.forecast_run_id, r.policy, r.scenario,
       o.ingredient_id, i.ingredient_code, i.ingredient_name, i.base_uom,
       o.week_start, o.implemented, p.order_qty as recommended_order_qty,
       o.actual_order_qty, p.order_cost_php as recommended_order_cost_php,
       o.actual_waste_qty, p.waste_qty as planned_waste_qty,
       o.actual_stockout_days, o.recorded_at
from dw.fact_recommendation_outcome o
join dw.dim_ingredient i using (ingredient_id)
join dw.ingredient_optimization_run r using (opt_run_id)
left join dw.fact_ingredient_replenishment_plan p
       on p.opt_run_id = o.opt_run_id and p.ingredient_id = o.ingredient_id
      and r.plan_start + 7 * (p.week_no - 1) = o.week_start;
comment on view mart.ingredient_recommendation_followup is 'Grain: run x ingredient x week. Null actual waste or stockout values mean follow-up evidence is not recorded.';

-- Monthly sales preserves channel and revenue flag for clean sales reporting.
create or replace view mart.sales_monthly with (security_invoker = true) as
select date_trunc('month', sale_date)::date as month,
       item_id, item_name, category_name, category_group, channel, is_revenue,
       sum(sale_lines) as sale_lines, sum(units_sold) as units_sold,
       sum(gross_sales_php) as gross_sales_php, sum(discount_php) as discount_php,
       sum(net_sales_php) as net_sales_php, count(distinct sale_date) as selling_days
from mart.sales_daily
group by 1, 2, 3, 4, 5, 6, 7;
comment on view mart.sales_monthly is 'Grain: month x menu item x channel x revenue flag. Filter is_revenue=true for sales KPIs.';


-- Persisted, sourced service-level replay results. These are modeled historical
-- comparisons, separate from live operational facts and optimizer plan estimates.
create table if not exists dw.fact_service_level_replay (
    evaluation_id text not null,
    model_version text not null,
    window_start date not null,
    window_end date not null,
    monthly_budget_php numeric(14,2) not null,
    source_artifact text not null,
    source_note text not null,
    target_level numeric(7,5) not null check (target_level > 0 and target_level <= 1),
    stockout_episodes integer not null,
    stockout_days integer not null,
    waste_php numeric(14,2) not null,
    purchases_php numeric(14,2) not null,
    net_cost_php numeric(14,2) not null,
    fill_rate numeric(9,6) not null,
    avg_inventory_php numeric(14,2) not null,
    turnover_per_month numeric(10,4) not null,
    lost_margin_php numeric(14,2) not null,
    emergency_cost_php numeric(14,2) not null,
    emergency_premium_php numeric(14,2) not null,
    holding_php numeric(14,2) not null,
    orders_cut integer not null,
    orders_dropped integer not null,
    waste_pct_purchases numeric(12,8) not null,
    display_pct integer not null,
    normal_z numeric(10,6) not null,
    primary key (evaluation_id, target_level),
    check (window_end >= window_start),
    check (fill_rate between 0 and 1)
);

insert into dw.fact_service_level_replay (
    evaluation_id, model_version, window_start, window_end, monthly_budget_php,
    source_artifact, source_note, target_level, stockout_episodes, stockout_days,
    waste_php, purchases_php, net_cost_php, fill_rate, avg_inventory_php,
    turnover_per_month, lost_margin_php, emergency_cost_php, emergency_premium_php,
    holding_php, orders_cut, orders_dropped, waste_pct_purchases, display_pct, normal_z
) values
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.75, 219, 321, 7854.850958972617, 858802.1029999999, 991203.2156231235, 0.9681491886410545, 19849.945067805478, 3.811138023521744, 107390.77086182716, 22163.532461438877, 1318.6883295720347, 3991.7423780189647, 0, 0, 0.009146287522508102, 75, 0.6744897501960817),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.76, 214, 316, 7815.78983667299, 859878.465, 988572.8080078688, 0.9694084615718496, 20025.17953222046, 3.7743216809007296, 104506.01922307178, 21344.208093962112, 1265.0252850644729, 4026.9813086711833, 0, 0, 0.009089412230684239, 76, 0.7063025628400874),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.77, 197, 292, 8152.640380375777, 861228.164, 985028.8169007513, 0.9717981100634374, 21773.546378168452, 3.3325734666529296, 99971.84387021972, 19885.980165530797, 1180.4891270130286, 4378.570696322095, 0, 0, 0.009466295601052565, 77, 0.7388468491852137),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.78, 195, 292, 8433.207630346653, 860370.2864999999, 984821.0641151126, 0.9719113603087013, 21803.933266702305, 3.3253825898119795, 99462.38170587174, 19807.051144314904, 1174.9514960360916, 4384.681374728628, 0, 0, 0.009801835050177147, 78, 0.7721932141886848),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.79, 188, 277, 8791.26366903156, 861754.7150000001, 983305.1502081965, 0.9728191964708538, 21876.55886710549, 3.31344436109628, 97464.04409062439, 19129.228862804448, 1123.484723067584, 4399.286084508337, 0, 0, 0.01020158464584851, 79, 0.8064212470182404),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.8, 180, 264, 9076.573269623008, 864011.56175, 978169.3551498689, 0.9750175617868275, 22104.125118158034, 3.2770743032080634, 91307.5905602737, 17922.039378786783, 1068.9386460571536, 4445.048722391233, 0, 0, 0.01050515255980949, 80, 0.8416212335729143),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.81, 175, 260, 9500.814268939113, 865821.033, 973722.6858769322, 0.976058262474183, 22150.795120465973, 3.2673497039195625, 86149.95236102422, 17289.174466940294, 1041.2185769424223, 4454.433868060829, 0, 0, 0.010973184880967327, 81, 0.8778962950512289),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.82, 176, 253, 9859.038578020187, 867079.34225, 971203.3124370853, 0.9772046049700973, 22125.912379121917, 3.2741148294922966, 82920.32393714829, 16628.26418498067, 1016.886867224609, 4449.430051034381, 0, 0, 0.011370399567399206, 82, 0.9153650878428138),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.83, 169, 240, 10066.773583288235, 869784.1235, 966925.6050030256, 0.9785416727293788, 22357.610669954323, 3.2408549527893813, 78080.54827585322, 15801.12616221592, 975.8561159108075, 4496.023625136021, 0, 0, 0.011573875989802699, 83, 0.9541652531461943),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.84, 163, 234, 10465.559842289134, 870672.0915, 963585.0157111086, 0.9794700264060736, 22480.10826239289, 3.223362628641816, 74064.0261672004, 15257.952907179662, 942.9143817217223, 4520.657387560653, 0, 0, 0.012020093378965431, 84, 0.994457883209753),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.85, 159, 226, 10766.45897422766, 870645.71775, 962792.4242447932, 0.9798417132468156, 22668.70491830827, 3.1967794263723364, 72934.27081189315, 14965.78456027594, 920.6048504891844, 4558.583400010485, 0, 0, 0.012366062055701945, 85, 1.0364333894937898),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.86, 153, 217, 11173.04795532151, 872109.19625, 956339.8432250925, 0.9812142923260334, 22766.688910168534, 3.184237361721752, 65700.0381072449, 14127.997203271038, 883.0033192361557, 4578.2875780996455, 0, 0, 0.01281152406529449, 86, 1.0803193408149558),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.87, 145, 204, 11519.08957112089, 874322.5839999999, 952122.4218641053, 0.9823773567237658, 22920.469457398845, 3.160720556108342, 60859.204563527135, 13377.650863445922, 831.8348371276343, 4609.21221417281, 0, 0, 0.013174873647231434, 87, 1.1263911290388007),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.88, 141, 194, 11812.190743925721, 874936.17025, 951193.6714467297, 0.9828723987531844, 23053.701220344854, 3.1408036604298273, 59551.91029154003, 13025.660274850447, 809.347279520085, 4636.004574173458, 0, 0, 0.013500631412404134, 88, 1.1749867920660904),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.89, 129, 170, 12456.196026561563, 877340.2285, 946101.2576255132, 0.9843979887298536, 23360.682732069225, 3.0962603050548383, 53367.5627666369, 12125.533837668292, 762.0237784439212, 4697.737294613374, 0, 0, 0.014197680240718113, 89, 1.2265281200366105),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.9, 125, 169, 13396.028442416176, 878014.95, 947180.2696670179, 0.984278996475383, 23543.74406021733, 3.070222619534367, 53559.35795834436, 12178.063224831847, 763.5190671141702, 4734.550175397129, 0, 0, 0.015257175794576364, 90, 1.2815515655446004),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.91, 126, 163, 14068.313056162962, 879916.137, 943939.6572853636, 0.9850950996117506, 23759.303801059763, 3.0447141115239287, 49421.50459022529, 11681.887566909887, 733.5553958748328, 4777.898353418594, 0, 0, 0.015988243043396945, 91, 1.3407550336902165),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.92, 121, 155, 15034.481791887763, 880728.8907499999, 943548.5468919502, 0.9858006982167407, 23957.961136688977, 3.016078744018713, 48037.06819321784, 11085.557762914728, 679.1917585549047, 4817.847527213619, 0, 0, 0.01707049916244361, 92, 1.4050715603096329),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.93, 112, 139, 15796.473488839409, 882379.0954999999, 941333.1787752097, 0.9869602847446296, 24260.778248450973, 2.977988525222277, 44820.15538858382, 10300.46699218547, 626.0724820209161, 4878.742803935073, 0, 0, 0.017902139306562266, 93, 1.475791028179171),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.94, 108, 132, 17024.846152967606, 884259.0187499999, 938797.1058242245, 0.9878137533717759, 24622.77926705909, 2.9316256848829365, 40838.19846135845, 9763.829059238884, 589.7891318232719, 4951.539721101746, 0, 0, 0.01925323439396089, 94, 1.5547735945968535),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.95, 94, 115, 18250.414285469313, 885970.3474999999, 937887.287519646, 0.9890570391593214, 24864.929592468434, 2.9058477743955797, 38350.181406374824, 9017.856860065704, 559.1702295354469, 5000.235156403242, 0, 0, 0.02059935113739155, 95, 1.6448536269514722),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.96, 78, 94, 19492.901129905855, 889961.934, 931940.1743121142, 0.9910830614295911, 25306.96013445864, 2.858757610172933, 30646.470546365425, 7741.71654815104, 492.3251305321139, 5089.125681833601, 0, 0, 0.021903072912673426, 96, 1.7506860712521692),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.97, 64, 78, 21370.3584613607, 894575.40925, 924156.5774260706, 0.9929587002053424, 25574.303650113405, 2.8258767739641333, 20467.83675410332, 6601.928152090718, 448.13353981767364, 5142.887364159792, 0, 23, 0.023888828421158283, 97, 1.8807936081512509),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.98, 51, 62, 24670.93497216666, 899662.733, 925211.2210005216, 0.9943473752383262, 25866.90257215199, 2.8054162524846302, 17902.32121970792, 5694.437844993418, 398.41154761645805, 5201.727804920429, 1, 19, 0.02742242627956743, 98, 2.0537489106318225),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.99, 33, 38, 30575.85571886911, 906646.2485, 927491.5387791368, 0.9953062934774871, 26986.74079768965, 2.6786761355482174, 14093.19254576859, 5031.636018076077, 352.6586874677122, 5426.922670001152, 2, 30, 0.03372412974680621, 99, 2.3263478740408408),
('v18.5_test_year_base_87000', 'v18.5', DATE '2025-09-07', DATE '2026-09-08', 87000.00, 'Chapter4_5_Output/tables/T_4_2_3_3_service_levels.csv', 'Compiled by service_level_metrics.py and fig_prescriptive.py from held-out v18.5 replay artifacts; the 80% Balanced row is cross-checked against summary_8000.json.', 0.9999, 19, 28, 85423.16671829885, 970815.1125, 978480.9955899062, 0.9964271616976932, 33499.783193332514, 2.153026359830905, 10184.328926335127, 4092.2142892353613, 253.46539102000446, 6736.668729837278, 12, 93, 0.08799117938978195, 100, 3.719016485455709)
on conflict (evaluation_id, target_level) do update set
    model_version = excluded.model_version,
    window_start = excluded.window_start,
    window_end = excluded.window_end,
    monthly_budget_php = excluded.monthly_budget_php,
    source_artifact = excluded.source_artifact,
    source_note = excluded.source_note,
    stockout_episodes = excluded.stockout_episodes,
    stockout_days = excluded.stockout_days,
    waste_php = excluded.waste_php,
    purchases_php = excluded.purchases_php,
    net_cost_php = excluded.net_cost_php,
    fill_rate = excluded.fill_rate,
    avg_inventory_php = excluded.avg_inventory_php,
    turnover_per_month = excluded.turnover_per_month,
    lost_margin_php = excluded.lost_margin_php,
    emergency_cost_php = excluded.emergency_cost_php,
    emergency_premium_php = excluded.emergency_premium_php,
    holding_php = excluded.holding_php,
    orders_cut = excluded.orders_cut,
    orders_dropped = excluded.orders_dropped,
    waste_pct_purchases = excluded.waste_pct_purchases,
    display_pct = excluded.display_pct,
    normal_z = excluded.normal_z;

create or replace view mart.service_level_replay with (security_invoker = true) as
select evaluation_id, model_version, window_start, window_end,
       (window_end - window_start + 1) as evaluation_days,
       monthly_budget_php, target_level,
       display_pct as target_service_level_pct,
       (target_level = 0.80) as is_balanced,
       (display_pct = 100 and target_level < 1) as is_rounded_100,
       stockout_episodes, stockout_days, fill_rate,
       waste_php, purchases_php, net_cost_php, lost_margin_php,
       emergency_cost_php, emergency_premium_php, holding_php,
       avg_inventory_php, turnover_per_month, orders_cut, orders_dropped,
       waste_pct_purchases, source_artifact, source_note
from dw.fact_service_level_replay;

comment on table dw.fact_service_level_replay is
  'Sourced historical service-level replay scenarios. Not actual post-adoption restaurant outcomes.';
comment on view mart.service_level_replay is
  'Evaluation-year modeled comparison by target stock-coverage level. Grain: evaluation build x target level. The 100% display row is the 99.99% target.';


-- Compare stored historical batch dates with the current shelf-life setting.
-- The v18.5 historical batch dates were intentionally retained when the shelf-life
-- settings were updated later; this view makes those differences explicit.
create or replace view mart.batch_shelf_life_audit with (security_invoker = true) as
with batches as (
    select batch_id, ingredient_id, supplier_id, received_date, expiry_date,
           min(snapshot_date) as first_snapshot_date, max(snapshot_date) as last_snapshot_date
    from dw.fact_inventory_batch_snapshot
    group by batch_id, ingredient_id, supplier_id, received_date, expiry_date
)
select b.batch_id, b.ingredient_id, i.ingredient_code, i.ingredient_name,
       i.base_uom, b.supplier_id, s.supplier_name, b.received_date, b.expiry_date,
       b.first_snapshot_date, b.last_snapshot_date, i.shelf_life_days as current_shelf_life_days,
       (b.expiry_date - b.received_date + 1) as stored_batch_life_days,
       (b.expiry_date - b.received_date + 1 - i.shelf_life_days) as days_difference_from_current_setting,
       case when abs(b.expiry_date - b.received_date + 1 - i.shelf_life_days) <= 1
            then 'Within one day of current setting'
            else 'Historical expiry differs from current setting' end as comparison_note
from batches b
join dw.dim_ingredient i using (ingredient_id)
left join dw.dim_supplier s using (supplier_id)
where i.is_perishable;
comment on view mart.batch_shelf_life_audit is
  'One row per perishable batch. Shows recorded expiry and compares it with the current shelf-life setting; historical recorded expiry dates are preserved.';


-- Monthly forecasting model comparisons for the 20 perishable ingredients.
-- The SES/SARIMA challenger fits are separate from the 14-day weekly models.

create schema if not exists mart;

create table if not exists dw.monthly_model_assessment_run (
    evaluation_id text primary key,
    run_date date not null,
    data_version text not null,
    data_start date not null,
    data_end date not null,
    tuning_origin date not null,
    tuning_end date not null,
    test_origin date not null,
    test_end date not null,
    horizon_months smallint not null check (horizon_months > 0),
    current_model text not null,
    selected_model text not null,
    selection_status text not null,
    selection_rule text not null,
    models_fitted text[] not null,
    model_specifications jsonb not null,
    expected_detail_rows integer not null,
    source_incumbent_artifact text not null,
    note text not null,
    created_at timestamptz not null default now(),
    check (data_end >= data_start),
    check (tuning_end >= tuning_origin),
    check (test_end >= test_origin)
);

create table if not exists dw.fact_monthly_model_backtest (
    evaluation_id text not null references dw.monthly_model_assessment_run(evaluation_id),
    evaluation_window text not null check (evaluation_window in ('tuning year', 'test year')),
    origin_date date not null,
    target_month date not null,
    months_ahead smallint not null check (months_ahead between 1 and 13),
    ingredient_id integer not null references dw.dim_ingredient(ingredient_id),
    model_name text not null check (model_name in ('HW_MONTHLY', 'SES_MONTHLY', 'SARIMA_MONTHLY')),
    forecast_qty numeric(16,4) not null check (forecast_qty >= 0),
    actual_qty numeric(16,4) not null check (actual_qty >= 0),
    standard_unit_cost numeric(14,6) not null check (standard_unit_cost >= 0),
    fit_source text not null,
    primary key (evaluation_id, evaluation_window, target_month, ingredient_id, model_name)
);

create or replace view mart.monthly_model_ingredient_scorecard with (security_invoker = true) as
with ingredient_totals as (
    select p.evaluation_id, p.evaluation_window, p.origin_date, p.ingredient_id,
           i.ingredient_code, i.ingredient_name, p.model_name,
           sum(p.actual_qty) as actual_qty_12m,
           sum(p.forecast_qty) as forecast_qty_12m,
           max(p.standard_unit_cost) as standard_unit_cost,
           count(*) as month_rows
    from dw.fact_monthly_model_backtest p
    join dw.dim_ingredient i using (ingredient_id)
    group by p.evaluation_id, p.evaluation_window, p.origin_date,
             p.ingredient_id, i.ingredient_code, i.ingredient_name, p.model_name
), scored as (
    select *,
           abs(forecast_qty_12m - actual_qty_12m) as absolute_error_qty,
           case when actual_qty_12m > 0
                then abs(forecast_qty_12m - actual_qty_12m) / actual_qty_12m end as ingredient_wmape,
           case when actual_qty_12m > 0
                then (forecast_qty_12m - actual_qty_12m) / actual_qty_12m end as ingredient_bias
    from ingredient_totals
)
select *,
       rank() over (partition by evaluation_id, evaluation_window, ingredient_id
                    order by ingredient_wmape nulls last) as model_rank_for_ingredient,
       (model_name = 'HW_MONTHLY') as is_current_incumbent
from scored;

create or replace view mart.monthly_model_scorecard with (security_invoker = true) as
with wins as (
    select evaluation_id, evaluation_window, model_name,
           count(*) filter (where model_rank_for_ingredient = 1) as ingredients_best,
           count(*) filter (where model_name <> 'HW_MONTHLY' and ingredient_wmape < incumbent_wmape) as ingredients_better_than_hw
    from (
        select s.evaluation_id, s.evaluation_window, s.model_name, s.ingredient_id,
               s.ingredient_wmape, h.ingredient_wmape as incumbent_wmape,
               rank() over (partition by s.evaluation_id, s.evaluation_window, s.ingredient_id
                            order by s.ingredient_wmape nulls last) as model_rank_for_ingredient
        from mart.monthly_model_ingredient_scorecard s
        left join mart.monthly_model_ingredient_scorecard h
          on h.evaluation_id=s.evaluation_id and h.evaluation_window=s.evaluation_window
         and h.ingredient_id=s.ingredient_id and h.model_name='HW_MONTHLY'
    ) q
    group by evaluation_id, evaluation_window, model_name
), totals as (
    select evaluation_id, evaluation_window, model_name,
           sum(abs(forecast_qty_12m - actual_qty_12m) * standard_unit_cost) as absolute_error_php,
           sum((forecast_qty_12m - actual_qty_12m) * standard_unit_cost) as signed_error_php,
           sum(actual_qty_12m * standard_unit_cost) as actual_value_php,
           count(distinct ingredient_id) as ingredients_scored
    from mart.monthly_model_ingredient_scorecard
    group by evaluation_id, evaluation_window, model_name
)
select t.evaluation_id, r.run_date, t.evaluation_window, r.horizon_months,
       t.model_name, t.ingredients_scored,
       t.absolute_error_php / nullif(t.actual_value_php, 0) as cost_weighted_total_wmape,
       t.signed_error_php / nullif(t.actual_value_php, 0) as cost_weighted_total_bias,
       w.ingredients_best, w.ingredients_better_than_hw,
       r.current_model, r.selected_model, r.selection_status
from totals t
join dw.monthly_model_assessment_run r using (evaluation_id)
left join wins w using (evaluation_id, evaluation_window, model_name);

create or replace view mart.monthly_model_selection_history with (security_invoker = true) as
select r.evaluation_id, r.run_date, r.data_version, r.data_start, r.data_end,
       r.tuning_origin, r.tuning_end, r.test_origin, r.test_end,
       r.horizon_months, r.current_model, r.selected_model, r.selection_status,
       r.selection_rule, r.models_fitted, r.model_specifications,
       tune_current.cost_weighted_total_wmape as tuning_current_wmape,
       tune_ses.cost_weighted_total_wmape as tuning_ses_wmape,
       tune_sarima.cost_weighted_total_wmape as tuning_sarima_wmape,
       tune_selected.cost_weighted_total_wmape as tuning_selected_wmape,
       tune_selected.ingredients_best as tuning_selected_ingredient_wins,
       test_current.cost_weighted_total_wmape as test_current_wmape,
       test_ses.cost_weighted_total_wmape as test_ses_wmape,
       test_sarima.cost_weighted_total_wmape as test_sarima_wmape,
       test_selected.cost_weighted_total_wmape as test_selected_wmape,
       r.source_incumbent_artifact, r.note
from dw.monthly_model_assessment_run r
left join mart.monthly_model_scorecard tune_current on tune_current.evaluation_id=r.evaluation_id and tune_current.evaluation_window='tuning year' and tune_current.model_name=r.current_model
left join mart.monthly_model_scorecard tune_ses on tune_ses.evaluation_id=r.evaluation_id and tune_ses.evaluation_window='tuning year' and tune_ses.model_name='SES_MONTHLY'
left join mart.monthly_model_scorecard tune_sarima on tune_sarima.evaluation_id=r.evaluation_id and tune_sarima.evaluation_window='tuning year' and tune_sarima.model_name='SARIMA_MONTHLY'
left join mart.monthly_model_scorecard tune_selected on tune_selected.evaluation_id=r.evaluation_id and tune_selected.evaluation_window='tuning year' and tune_selected.model_name=r.selected_model
left join mart.monthly_model_scorecard test_current on test_current.evaluation_id=r.evaluation_id and test_current.evaluation_window='test year' and test_current.model_name=r.current_model
left join mart.monthly_model_scorecard test_ses on test_ses.evaluation_id=r.evaluation_id and test_ses.evaluation_window='test year' and test_ses.model_name='SES_MONTHLY'
left join mart.monthly_model_scorecard test_sarima on test_sarima.evaluation_id=r.evaluation_id and test_sarima.evaluation_window='test year' and test_sarima.model_name='SARIMA_MONTHLY'
left join mart.monthly_model_scorecard test_selected on test_selected.evaluation_id=r.evaluation_id and test_selected.evaluation_window='test year' and test_selected.model_name=r.selected_model;

comment on table dw.monthly_model_assessment_run is
  'Historical monthly-frequency model comparison. The held-out test score is validation evidence and the recorded choice does not imply automatic production activation.';
comment on table dw.fact_monthly_model_backtest is
  'Monthly perishable-use forecasts and actuals for each model. Grain: assessment x window x target month x ingredient x model. HW_MONTHLY rows reuse an existing stored forecast; SES and SARIMA rows are newly fitted.';
comment on view mart.monthly_model_scorecard is
  '12-month cost-weighted error by monthly model and evaluation window. Ingredient wins are counted separately from portfolio error.';
comment on view mart.monthly_model_ingredient_scorecard is
  '12-month forecast error by ingredient and model; supports checking whether the portfolio choice works for most ingredients.';
comment on view mart.monthly_model_selection_history is
  'Monthly model selection evidence with tuning metrics and separate held-out test metrics; historical review only unless explicitly activated.';
