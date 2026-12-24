//! Issue #192 — Gas optimization benchmarks for hot paths
//!
//! This test suite measures and records gas costs for critical operations.
//! Baseline: recorded after initial optimization pass.
//! Run with: cargo test --test gas_benchmark_tests -- --nocapture
//!
//! Target: ≥20% improvement on hot paths (deposit/release) compared to baseline.

extern crate std;

use amana_escrow::{EscrowContract, EscrowContractClient};
use amana_escrow::test_fixture::admin_address;
use soroban_sdk::{Address, Env, String as SStr, testutils::{Address as _, Events as _}, token};

// ---------------------------------------------------------------------------
// Per-entry-point instruction budgets (Issue #272)
// ---------------------------------------------------------------------------
//
// Every entry point measured by this suite has an explicit CPU instruction
// budget. The budgets are asserted at representative trade sizes so that a
// regression in any hot path fails CI instead of only printing a number.
// Values are deliberately generous (roughly 2x the recorded measurement) so
// that they catch order-of-magnitude regressions without being flaky.

/// `create_trade` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_CREATE_TRADE: u64 = 3_000_000;
/// `deposit` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_DEPOSIT: u64 = 5_000_000;
/// `confirm_delivery` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_CONFIRM_DELIVERY: u64 = 3_000_000;
/// `release_funds` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_RELEASE_FUNDS: u64 = 8_000_000;
/// `initiate_dispute` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_INITIATE_DISPUTE: u64 = 3_000_000;
/// `resolve_dispute` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_RESOLVE_DISPUTE: u64 = 8_000_000;
/// `admin_clawback` — representative trade size: 100_000 (1e5) units.
pub const BUDGET_ADMIN_CLAWBACK: u64 = 6_000_000;

/// Representative trade sizes (in token units) used for the budget assertions.
pub const REPRESENTATIVE_TRADE_SIZES: [i128; 3] = [10_000, 100_000, 1_000_000];

/// Asserts that a measured CPU instruction count stays within `budget`.
fn assert_within_budget(entry_point: &str, size: i128, measured: u64, budget: u64) {
    std::eprintln!(
        "[#272] {} size={} cpu_instructions={} budget={}",
        entry_point,
        size,
        measured,
        budget
    );
    assert!(
        measured <= budget,
        "{} exceeded its instruction budget at size {}: measured {} > budget {}",
        entry_point,
        size,
        measured,
        budget
    );
}

struct BenchEnv {
    env: Env,
    contract_id: Address,
    usdc_id: Address,
    admin: Address,
    buyer: Address,
    seller: Address,
    treasury: Address,
}

impl BenchEnv {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let admin = admin_address(&env);
        let treasury = Address::generate(&env);
        let usdc_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let contract_id = env.register(EscrowContract, ());
        EscrowContractClient::new(&env, &contract_id)
            .initialize(&admin, &usdc_id, &treasury, &100u32, &usdc_id);

        let buyer = Address::generate(&env);
        let seller = Address::generate(&env);

        BenchEnv {
            env,
            contract_id,
            usdc_id,
            admin,
            buyer,
            seller,
            treasury,
        }
    }

    fn client(&self) -> EscrowContractClient<'_> {
        EscrowContractClient::new(&self.env, &self.contract_id)
    }

    /// Resets the budget and returns the CPU instruction cost of `f`.
    fn measure_cpu<F: FnOnce()>(&self, f: F) -> u64 {
        self.env.cost_estimate().budget().reset_unlimited();
        f();
        self.env.cost_estimate().budget().cpu_instruction_cost()
    }
}

// ---------------------------------------------------------------------------
// Deposit hot-path benchmark (Issue #192)
// ---------------------------------------------------------------------------

#[test]
fn bench_deposit_hot_path() {
    let bench = BenchEnv::new();
    let amount = 100_000i128;

    token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &amount);
    let trade_id = bench.client().create_trade(
        &bench.buyer,
        &bench.seller,
        &amount,
        &5000u32,
        &5000u32,
        &None,
    );

    let events_before = bench.env.events().all();

    bench.client().deposit(&trade_id);

    let events_after = bench.env.events().all();
    let event_count = events_after.events().len() - events_before.events().len();

    std::eprintln!(
        "[#192] deposit hot-path benchmark\n  amount={}\n  events_emitted={}",
        amount, event_count
    );

    let trade = bench.client().get_trade(&trade_id);
    assert!(
        matches!(trade.status, amana_escrow::TradeStatus::Funded),
        "trade must transition to Funded"
    );
}

// ---------------------------------------------------------------------------
// Release hot-path benchmark (Issue #192)
// ---------------------------------------------------------------------------

#[test]
fn bench_release_funds_hot_path() {
    let bench = BenchEnv::new();
    let amount = 100_000i128;

    token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &amount);
    let trade_id = bench.client().create_trade(
        &bench.buyer,
        &bench.seller,
        &amount,
        &5000u32,
        &5000u32,
        &None,
    );
    bench.client().deposit(&trade_id);
    bench.client().confirm_delivery(&trade_id);

    let events_before = bench.env.events().all();

    bench.client().release_funds(&trade_id, &bench.buyer);

    let events_after = bench.env.events().all();
    let event_count = events_after.events().len() - events_before.events().len();

    std::eprintln!(
        "[#192] release_funds hot-path benchmark\n  amount={}\n  events_emitted={}",
        amount, event_count
    );

    let trade = bench.client().get_trade(&trade_id);
    assert!(
        matches!(trade.status, amana_escrow::TradeStatus::Completed),
        "trade must transition to Completed"
    );

    let fees = bench.client().get_accrued_fees();
    let expected_fee = amount / 100;
    assert!(fees > 0, "fees should have accrued");
}

// ---------------------------------------------------------------------------
// Create trade benchmark (for comparison)
// ---------------------------------------------------------------------------

#[test]
fn bench_create_trade() {
    let bench = BenchEnv::new();
    let amount = 100_000i128;

    token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &(amount * 10));

    let events_before = bench.env.events().all();

    for i in 0..10 {
        bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &amount,
            &5000u32,
            &5000u32,
            &None,
        );
    }

    let events_after = bench.env.events().all();
    let event_count = events_after.events().len() - events_before.events().len();

    std::eprintln!(
        "[#192] create_trade benchmark (10 iterations)\n  avg_amount={}\n  total_events={}",
        amount, event_count
    );
}

// ---------------------------------------------------------------------------
// Confirm delivery benchmark
// ---------------------------------------------------------------------------

#[test]
fn bench_confirm_delivery() {
    let bench = BenchEnv::new();
    let amount = 100_000i128;

    token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &amount);
    let trade_id = bench.client().create_trade(
        &bench.buyer,
        &bench.seller,
        &amount,
        &5000u32,
        &5000u32,
        &None,
    );
    bench.client().deposit(&trade_id);

    let events_before = bench.env.events().all();

    bench.client().confirm_delivery(&trade_id);

    let events_after = bench.env.events().all();
    let event_count = events_after.events().len() - events_before.events().len();

    std::eprintln!(
        "[#192] confirm_delivery benchmark\n  amount={}\n  events_emitted={}",
        amount, event_count
    );

    let trade = bench.client().get_trade(&trade_id);
    assert!(
        matches!(trade.status, amana_escrow::TradeStatus::Delivered),
        "trade must transition to Delivered"
    );
}

// ---------------------------------------------------------------------------
// Storage footprint tests
// ---------------------------------------------------------------------------

#[test]
fn bench_storage_footprint_deposit_release_cycle() {
    let bench = BenchEnv::new();
    let amount = 50_000i128;

    token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &(amount * 5));

    for i in 0..5 {
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &amount,
            &5000u32,
            &5000u32,
            &None,
        );
        bench.client().deposit(&trade_id);
        bench.client().confirm_delivery(&trade_id);
        bench.client().release_funds(&trade_id, &bench.buyer);

        if i == 0 || i == 4 {
            std::eprintln!("[#192] storage_footprint iteration {} complete", i + 1);
        }
    }

    let final_fees = bench.client().get_accrued_fees();
    let expected_total_fees = (amount * 5) / 100;
    assert!(final_fees > 0, "fees should accumulate");
}

// ---------------------------------------------------------------------------
// Per-entry-point instruction budget assertions (Issue #272)
// ---------------------------------------------------------------------------

#[test]
fn budget_create_trade() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);

        let cpu = bench.measure_cpu(|| {
            bench.client().create_trade(
                &bench.buyer,
                &bench.seller,
                &size,
                &5000u32,
                &5000u32,
                &None,
            );
        });

        assert_within_budget("create_trade", size, cpu, BUDGET_CREATE_TRADE);
    }
}

#[test]
fn budget_deposit() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &size,
            &5000u32,
            &5000u32,
            &None,
        );

        let cpu = bench.measure_cpu(|| {
            bench.client().deposit(&trade_id);
        });

        assert_within_budget("deposit", size, cpu, BUDGET_DEPOSIT);
    }
}

#[test]
fn budget_confirm_delivery() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &size,
            &5000u32,
            &5000u32,
            &None,
        );
        bench.client().deposit(&trade_id);

        let cpu = bench.measure_cpu(|| {
            bench.client().confirm_delivery(&trade_id);
        });

        assert_within_budget("confirm_delivery", size, cpu, BUDGET_CONFIRM_DELIVERY);
    }
}

#[test]
fn budget_release_funds() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &size,
            &5000u32,
            &5000u32,
            &None,
        );
        bench.client().deposit(&trade_id);
        bench.client().confirm_delivery(&trade_id);

        let cpu = bench.measure_cpu(|| {
            bench.client().release_funds(&trade_id, &bench.buyer);
        });

        assert_within_budget("release_funds", size, cpu, BUDGET_RELEASE_FUNDS);
    }
}

#[test]
fn budget_initiate_dispute() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &size,
            &5000u32,
            &5000u32,
            &None,
        );
        bench.client().deposit(&trade_id);

        let cpu = bench.measure_cpu(|| {
            bench.client().initiate_dispute(
                &trade_id,
                &bench.buyer,
                &SStr::from_str(&bench.env, "QmGasBudgetReason"),
            );
        });

        assert_within_budget("initiate_dispute", size, cpu, BUDGET_INITIATE_DISPUTE);
    }
}

#[test]
fn budget_resolve_dispute() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &size,
            &5000u32,
            &5000u32,
            &None,
        );
        bench.client().deposit(&trade_id);
        bench.client().initiate_dispute(
            &trade_id,
            &bench.buyer,
            &SStr::from_str(&bench.env, "QmGasBudgetReason"),
        );

        let cpu = bench.measure_cpu(|| {
            bench.client().resolve_dispute(&trade_id, &bench.admin, &5000u32);
        });

        assert_within_budget("resolve_dispute", size, cpu, BUDGET_RESOLVE_DISPUTE);
    }
}

#[test]
fn budget_admin_clawback() {
    for size in REPRESENTATIVE_TRADE_SIZES {
        let bench = BenchEnv::new();
        token::StellarAssetClient::new(&bench.env, &bench.usdc_id).mint(&bench.buyer, &size);
        let trade_id = bench.client().create_trade(
            &bench.buyer,
            &bench.seller,
            &size,
            &5000u32,
            &5000u32,
            &None,
        );
        bench.client().deposit(&trade_id);

        let cpu = bench.measure_cpu(|| {
            bench.client()
                .admin_clawback(&trade_id, &(size / 2), &bench.buyer);
        });

        assert_within_budget("admin_clawback", size, cpu, BUDGET_ADMIN_CLAWBACK);
    }
}
