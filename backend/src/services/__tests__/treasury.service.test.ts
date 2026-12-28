import { randomUUID } from 'crypto';

// ---------------------------------------------------------------------------
// TreasuryService unit tests
//
// Covers fee accrual (flat 1% settlement fee), withdrawals, insufficient
// balance rejection, concurrent withdrawal serialization, balance reporting,
// audit entries and reconciliation consistency.
//
// All expected money values are derived from the shared computation libs
// (feeComputation.ts / money.ts) rather than re-implementing formulas here.
// ---------------------------------------------------------------------------

jest.mock('../../lib/prisma', () => {
  const actual = jest.requireActual('../../lib/prisma');
  return actual;
});

import { prisma } from '../../lib/prisma';
import { computeSettlementFee } from '../../lib/feeComputation';
import { roundMoney, toMinorUnits, fromMinorUnits } from '../../lib/money';
import { TreasuryService } from '../treasury.service';
import { TreasuryReconciliationService } from '../treasuryReconciliation.service';
import { StellarService } from '../stellar.service';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TREASURY_ACCOUNT_ID = 'treasury-test-account';

function uniqueId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

async function resetTreasuryState(): Promise<void> {
  await prisma.treasuryAuditEntry.deleteMany({});
  await prisma.treasuryWithdrawal.deleteMany({});
  await prisma.treasuryLedgerEntry.deleteMany({});
  await prisma.treasuryAccount.deleteMany({});
}

async function seedTreasuryAccount(initialBalance = '0'): Promise<string> {
  const account = await prisma.treasuryAccount.create({
    data: {
      id: TREASURY_ACCOUNT_ID,
      currency: 'USD',
      balance: initialBalance,
    },
  });
  return account.id;
}

async function getTreasuryBalance(): Promise<string> {
  const account = await prisma.treasuryAccount.findUniqueOrThrow({
    where: { id: TREASURY_ACCOUNT_ID },
  });
  return account.balance;
}

async function getAuditEntries(): Promise<Array<{ action: string; amount: string }>> {
  const entries = await prisma.treasuryAuditEntry.findMany({
    where: { treasuryAccountId: TREASURY_ACCOUNT_ID },
    orderBy: { createdAt: 'asc' },
  });
  return entries.map((e) => ({ action: e.action, amount: e.amount }));
}

async function getWithdrawalRows(): Promise<Array<{ id: string; amount: string; status: string }>> {
  const rows = await prisma.treasuryWithdrawal.findMany({
    where: { treasuryAccountId: TREASURY_ACCOUNT_ID },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((r) => ({ id: r.id, amount: r.amount, status: r.status }));
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('TreasuryService', () => {
  let treasuryService: TreasuryService;
  let reconciliationService: TreasuryReconciliationService;
  let stellarService: StellarService;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetTreasuryState();
    await seedTreasuryAccount('0');

    stellarService = {
      submitPayment: jest.fn().mockResolvedValue({ hash: uniqueId('tx') }),
    } as unknown as StellarService;

    treasuryService = new TreasuryService(prisma, stellarService);
    reconciliationService = new TreasuryReconciliationService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // 1. Fee accrual across multiple settlements
  // -------------------------------------------------------------------------

  describe('fee accrual', () => {
    it('accrues fees across multiple settlements and balance equals sum of computed fees with zero rounding residue', async () => {
      const settlementAmounts = ['100.00', '250.50', '999.99', '0.01', '1234.56'];

      const expectedFees = settlementAmounts.map((amount) =>
        computeSettlementFee(amount),
      );

      for (let i = 0; i < settlementAmounts.length; i++) {
        await treasuryService.accrueSettlementFee({
          settlementId: uniqueId('settlement'),
          settlementAmount: settlementAmounts[i],
        });
      }

      // Sum expected fees in minor units to guarantee zero rounding residue.
      const expectedTotalMinor = expectedFees.reduce(
        (sum, fee) => sum + toMinorUnits(fee),
        0,
      );
      const expectedTotal = fromMinorUnits(expectedTotalMinor);

      const balance = await getTreasuryBalance();
      expect(toMinorUnits(balance)).toBe(expectedTotalMinor);
      expect(balance).toBe(expectedTotal);

      // Rounding invariant: balance must equal the rounded sum of fees.
      expect(balance).toBe(roundMoney(expectedTotal));
    });

    it('writes an audit entry for each fee accrual', async () => {
      const settlementId = uniqueId('settlement');
      const amount = '500.00';
      const expectedFee = computeSettlementFee(amount);

      await treasuryService.accrueSettlementFee({
        settlementId,
        settlementAmount: amount,
      });

      const auditEntries = await getAuditEntries();
      expect(auditEntries).toHaveLength(1);
      expect(auditEntries[0].action).toBe('FEE_ACCRUAL');
      expect(toMinorUnits(auditEntries[0].amount)).toBe(toMinorUnits(expectedFee));
    });

    it('reports balance consistently after each accrual', async () => {
      const amounts = ['10.00', '20.00', '30.00'];
      let runningMinor = 0;

      for (const amount of amounts) {
        const fee = computeSettlementFee(amount);
        runningMinor += toMinorUnits(fee);

        await treasuryService.accrueSettlementFee({
          settlementId: uniqueId('settlement'),
          settlementAmount: amount,
        });

        const reported = await treasuryService.getBalance();
        expect(toMinorUnits(reported)).toBe(runningMinor);
        expect(toMinorUnits(await getTreasuryBalance())).toBe(runningMinor);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 2. Successful withdrawal
  // -------------------------------------------------------------------------

  describe('withdrawals', () => {
    it('processes a successful withdrawal and updates balance and audit log', async () => {
      const initial = '1000.00';
      await prisma.treasuryAccount.update({
        where: { id: TREASURY_ACCOUNT_ID },
        data: { balance: initial },
      });

      const withdrawalAmount = '250.00';
      const result = await treasuryService.withdraw({
        amount: withdrawalAmount,
        destination: 'G-DESTINATION-ADDRESS',
        idempotencyKey: uniqueId('withdraw'),
      });

      expect(result.status).toBe('COMPLETED');

      const expectedBalance = fromMinorUnits(
        toMinorUnits(initial) - toMinorUnits(withdrawalAmount),
      );
      expect(await getTreasuryBalance()).toBe(expectedBalance);
      expect(await treasuryService.getBalance()).toBe(expectedBalance);

      const rows = await getWithdrawalRows();
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('COMPLETED');
      expect(toMinorUnits(rows[0].amount)).toBe(toMinorUnits(withdrawalAmount));

      const auditEntries = await getAuditEntries();
      const withdrawalAudit = auditEntries.find((e) => e.action === 'WITHDRAWAL');
      expect(withdrawalAudit).toBeDefined();
      expect(toMinorUnits(withdrawalAudit!.amount)).toBe(toMinorUnits(withdrawalAmount));

      expect(stellarService.submitPayment).toHaveBeenCalledTimes(1);
    });

    // -----------------------------------------------------------------------
    // 3. Insufficient balance rejection
    // -----------------------------------------------------------------------

    it('rejects a withdrawal larger than available balance without mutating rows', async () => {
      const initial = '100.00';
      await prisma.treasuryAccount.update({
        where: { id: TREASURY_ACCOUNT_ID },
        data: { balance: initial },
      });

      const balanceBefore = await getTreasuryBalance();
      const withdrawalsBefore = await getWithdrawalRows();
      const auditBefore = await getAuditEntries();

      await expect(
        treasuryService.withdraw({
          amount: '150.00',
          destination: 'G-DESTINATION-ADDRESS',
          idempotencyKey: uniqueId('withdraw'),
        }),
      ).rejects.toMatchObject({
        code: 'INSUFFICIENT_TREASURY_BALANCE',
      });

      // No row mutations.
      expect(await getTreasuryBalance()).toBe(balanceBefore);
      expect(await getWithdrawalRows()).toEqual(withdrawalsBefore);
      expect(await getAuditEntries()).toEqual(auditBefore);
      expect(stellarService.submitPayment).not.toHaveBeenCalled();
    });

    // -----------------------------------------------------------------------
    // 4. Concurrent withdrawal serialization
    // -----------------------------------------------------------------------

    it('serializes concurrent withdrawals so exactly one succeeds when balance satisfies only one', async () => {
      const initial = '100.00';
      await prisma.treasuryAccount.update({
        where: { id: TREASURY_ACCOUNT_ID },
        data: { balance: initial },
      });

      const amount = '100.00';

      const results = await Promise.allSettled([
        treasuryService.withdraw({
          amount,
          destination: 'G-DESTINATION-ADDRESS-1',
          idempotencyKey: uniqueId('withdraw'),
        }),
        treasuryService.withdraw({
          amount,
          destination: 'G-DESTINATION-ADDRESS-2',
          idempotencyKey: uniqueId('withdraw'),
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const rejection = rejected[0] as PromiseRejectedResult;
      expect(rejection.reason).toMatchObject({
        code: 'INSUFFICIENT_TREASURY_BALANCE',
      });

      // Balance must be exactly zero after the single successful withdrawal.
      expect(toMinorUnits(await getTreasuryBalance())).toBe(0);

      const rows = await getWithdrawalRows();
      const completed = rows.filter((r) => r.status === 'COMPLETED');
      expect(completed).toHaveLength(1);
    });

    // -----------------------------------------------------------------------
    // 5. Balance reporting consistency
    // -----------------------------------------------------------------------

    it('reports balance consistently after accrual and withdrawal sequences', async () => {
      const settlementAmount = '400.00';
      const fee = computeSettlementFee(settlementAmount);

      await treasuryService.accrueSettlementFee({
        settlementId: uniqueId('settlement'),
        settlementAmount,
      });

      expect(toMinorUnits(await treasuryService.getBalance())).toBe(toMinorUnits(fee));

      const withdrawalAmount = fromMinorUnits(Math.floor(toMinorUnits(fee) / 2));
      await treasuryService.withdraw({
        amount: withdrawalAmount,
        destination: 'G-DESTINATION-ADDRESS',
        idempotencyKey: uniqueId('withdraw'),
      });

      const expectedRemaining = fromMinorUnits(
        toMinorUnits(fee) - toMinorUnits(withdrawalAmount),
      );
      expect(await treasuryService.getBalance()).toBe(expectedRemaining);
      expect(await getTreasuryBalance()).toBe(expectedRemaining);
    });

    // -----------------------------------------------------------------------
    // 6. Audit entries for treasury mutations
    // -----------------------------------------------------------------------

    it('writes audit entries for both accrual and withdrawal mutations', async () => {
      await treasuryService.accrueSettlementFee({
        settlementId: uniqueId('settlement'),
        settlementAmount: '200.00',
      });

      const fee = computeSettlementFee('200.00');
      await treasuryService.withdraw({
        amount: fee,
        destination: 'G-DESTINATION-ADDRESS',
        idempotencyKey: uniqueId('withdraw'),
      });

      const auditEntries = await getAuditEntries();
      const actions = auditEntries.map((e) => e.action);
      expect(actions).toContain('FEE_ACCRUAL');
      expect(actions).toContain('WITHDRAWAL');
    });

    // -----------------------------------------------------------------------
    // 7. Reconciliation consistency
    // -----------------------------------------------------------------------

    it('reconciliation observes a consistent ledger after accrual and withdrawal sequences', async () => {
      const windowStart = new Date(Date.now() - 60_000);
      const windowEnd = new Date(Date.now() + 60_000);

      const settlementAmounts = ['300.00', '150.25'];
      let expectedMinor = 0;

      for (const amount of settlementAmounts) {
        const fee = computeSettlementFee(amount);
        expectedMinor += toMinorUnits(fee);
        await treasuryService.accrueSettlementFee({
          settlementId: uniqueId('settlement'),
          settlementAmount: amount,
        });
      }

      const withdrawalAmount = fromMinorUnits(Math.floor(expectedMinor / 3));
      await treasuryService.withdraw({
        amount: withdrawalAmount,
        destination: 'G-DESTINATION-ADDRESS',
        idempotencyKey: uniqueId('withdraw'),
      });

      expectedMinor -= toMinorUnits(withdrawalAmount);

      const reconciliation = await reconciliationService.reconcile({
        treasuryAccountId: TREASURY_ACCOUNT_ID,
        windowStart,
        windowEnd,
      });

      expect(reconciliation.consistent).toBe(true);
      expect(toMinorUnits(reconciliation.ledgerBalance)).toBe(expectedMinor);
      expect(toMinorUnits(reconciliation.reportedBalance)).toBe(expectedMinor);
      expect(toMinorUnits(await getTreasuryBalance())).toBe(expectedMinor);
    });
  });
});