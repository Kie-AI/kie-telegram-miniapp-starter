export type PaymentRail = 'telegram_stars_xtr' | 'rub_sbp_gateway' | 'crypto_usdt_manual';
export type ReservationState = 'reserved' | 'captured' | 'refunded';

export interface CreditReservation {
  reservationId: string;
  userId: number;
  presetId: string;
  kieModel: string;
  credits: number;
  state: ReservationState;
  kieTaskId?: string;
  chatAnswer?: string;
  resultUrls?: string[];
  failReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentReceipt {
  chargeId: string;
  userId: number;
  rail: PaymentRail;
  grossAmount: number;
  currency: 'XTR' | 'RUB' | 'USDT';
  creditsGranted: number;
  createdAt: string;
}

export interface ApplyPaymentInput {
  chargeId: string;
  userId: number;
  rail: PaymentRail;
  grossAmount: number;
  currency: 'XTR' | 'RUB' | 'USDT';
  creditsGranted: number;
}

export interface ReserveCreditsInput {
  reservationId: string;
  userId: number;
  presetId: string;
  kieModel: string;
  credits: number;
}

export interface SettleTaskInput {
  reservationId: string;
  kieTaskId?: string;
  chatAnswer?: string;
  outcome: 'success' | 'fail';
  resultUrls?: string[];
  failReason?: string;
}

/**
 * Atomic in-memory reference credit ledger (drop-in interface for Postgres / SQLite / Redis).
 *
 * Mirrors Kie.ai's production billing semantics for Telegram Mini Apps:
 *   1. Idempotent payment crediting keyed on Telegram `telegram_payment_charge_id` (or SBP/USDT tx hash).
 *   2. Pre-flight credit reservation before calling `POST /api/v1/jobs/createTask`.
 *   3. Automatic 100% credit refund when an async task settles as `fail` (matching Kie.ai's $0.00 failed-task billing).
 */
export class StarsCreditLedger {
  private readonly balances = new Map<number, number>();
  private readonly welcomeGranted = new Set<number>();
  private readonly payments = new Map<string, PaymentReceipt>();
  private readonly reservations = new Map<string, CreditReservation>();

  getBalance(userId: number): number {
    return this.balances.get(userId) ?? 0;
  }

  grantWelcomeCredits(userId: number, welcomeCredits = 10): { granted: boolean; balance: number } {
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('INVALID_USER_ID');
    if (!Number.isSafeInteger(welcomeCredits) || welcomeCredits < 0) throw new Error('INVALID_WELCOME_CREDITS');
    if (this.welcomeGranted.has(userId)) {
      return { granted: false, balance: this.getBalance(userId) };
    }
    this.welcomeGranted.add(userId);
    const next = this.getBalance(userId) + welcomeCredits;
    this.balances.set(userId, next);
    return { granted: true, balance: next };
  }

  applySuccessfulPayment(input: ApplyPaymentInput): { duplicate: boolean; balance: number; receipt: PaymentReceipt } {
    const chargeKey = String(input.chargeId || '').trim();
    if (!chargeKey) throw new Error('MISSING_CHARGE_ID');
    if (!Number.isSafeInteger(input.userId) || input.userId <= 0) throw new Error('INVALID_USER_ID');
    if (!Number.isSafeInteger(input.creditsGranted) || input.creditsGranted <= 0) {
      throw new Error('INVALID_CREDITS_GRANTED');
    }
    if (typeof input.grossAmount !== 'number' || !Number.isFinite(input.grossAmount) || input.grossAmount <= 0) {
      throw new Error('INVALID_GROSS_AMOUNT');
    }

    const existing = this.payments.get(chargeKey);
    if (existing) {
      if (existing.userId !== input.userId || existing.creditsGranted !== input.creditsGranted) {
        throw new Error('CHARGE_ID_CONFLICT');
      }
      return { duplicate: true, balance: this.getBalance(input.userId), receipt: existing };
    }

    const receipt: PaymentReceipt = {
      chargeId: chargeKey,
      userId: input.userId,
      rail: input.rail,
      grossAmount: input.grossAmount,
      currency: input.currency,
      creditsGranted: input.creditsGranted,
      createdAt: new Date().toISOString(),
    };
    this.payments.set(chargeKey, receipt);
    const next = this.getBalance(input.userId) + input.creditsGranted;
    this.balances.set(input.userId, next);
    return { duplicate: false, balance: next, receipt };
  }

  reserveCredits(input: ReserveCreditsInput): { duplicate: boolean; balance: number; reservation: CreditReservation } {
    const resKey = String(input.reservationId || '').trim();
    if (!resKey) throw new Error('MISSING_RESERVATION_ID');
    if (!Number.isSafeInteger(input.userId) || input.userId <= 0) throw new Error('INVALID_USER_ID');
    if (!Number.isSafeInteger(input.credits) || input.credits <= 0) throw new Error('INVALID_RESERVATION_CREDITS');

    const existing = this.reservations.get(resKey);
    if (existing) {
      if (
        existing.userId !== input.userId ||
        existing.presetId !== input.presetId ||
        existing.credits !== input.credits
      ) {
        throw new Error('RESERVATION_ID_CONFLICT');
      }
      return { duplicate: true, balance: this.getBalance(input.userId), reservation: existing };
    }

    const current = this.getBalance(input.userId);
    if (current < input.credits) {
      throw new Error(`INSUFFICIENT_CREDITS:have=${current},need=${input.credits}`);
    }

    const now = new Date().toISOString();
    const reservation: CreditReservation = {
      reservationId: resKey,
      userId: input.userId,
      presetId: input.presetId,
      kieModel: input.kieModel,
      credits: input.credits,
      state: 'reserved',
      createdAt: now,
      updatedAt: now,
    };
    this.balances.set(input.userId, current - input.credits);
    this.reservations.set(resKey, reservation);
    return { duplicate: false, balance: this.getBalance(input.userId), reservation };
  }

  attachKieTaskId(reservationId: string, kieTaskId: string): CreditReservation {
    const existing = this.reservations.get(reservationId);
    if (!existing) throw new Error('UNKNOWN_RESERVATION_ID');
    existing.kieTaskId = kieTaskId;
    existing.updatedAt = new Date().toISOString();
    return existing;
  }

  getReservation(reservationId: string): CreditReservation | undefined {
    return this.reservations.get(reservationId);
  }

  settleTask(input: SettleTaskInput): { alreadySettled: boolean; balance: number; reservation: CreditReservation } {
    const existing = this.reservations.get(input.reservationId);
    if (!existing) throw new Error('UNKNOWN_RESERVATION_ID');

    const targetState: ReservationState = input.outcome === 'success' ? 'captured' : 'refunded';
    if (existing.state !== 'reserved') {
      if (existing.state === targetState) {
        return { alreadySettled: true, balance: this.getBalance(existing.userId), reservation: existing };
      }
      throw new Error(`INVALID_SETTLEMENT_TRANSITION:${existing.state}->${targetState}`);
    }

    existing.state = targetState;
    if (input.kieTaskId) existing.kieTaskId = input.kieTaskId;
    if (input.chatAnswer !== undefined) existing.chatAnswer = input.chatAnswer;
    if (input.resultUrls) existing.resultUrls = input.resultUrls;
    if (input.failReason) existing.failReason = input.failReason;
    existing.updatedAt = new Date().toISOString();

    if (targetState === 'refunded') {
      const refundedBalance = this.getBalance(existing.userId) + existing.credits;
      this.balances.set(existing.userId, refundedBalance);
    }

    return { alreadySettled: false, balance: this.getBalance(existing.userId), reservation: existing };
  }
}

export interface StarsPackage {
  packId: string;
  titleEn: string;
  titleRu: string;
  starsAmount: number;
  approxRub: number;
  botCredits: number;
}

export const DEFAULT_STARS_PACKAGES: readonly StarsPackage[] = [
  {
    packId: 'starter_50_xtr',
    titleEn: 'Starter Pack — 50 Bot Credits',
    titleRu: 'Стартовый пакет — 50 кредитов',
    starsAmount: 50,
    approxRub: 99,
    botCredits: 50,
  },
  {
    packId: 'creator_250_xtr',
    titleEn: 'Creator Pack — 275 Bot Credits (+10%)',
    titleRu: 'Пакет Creator — 275 кредитов (+10%)',
    starsAmount: 250,
    approxRub: 479,
    botCredits: 275,
  },
  {
    packId: 'studio_1000_xtr',
    titleEn: 'Studio Pack — 1,200 Bot Credits (+20%)',
    titleRu: 'Пакет Studio — 1 200 кредитов (+20%)',
    starsAmount: 1000,
    approxRub: 1890,
    botCredits: 1200,
  },
];
