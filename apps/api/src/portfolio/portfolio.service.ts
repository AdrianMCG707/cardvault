import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';

// A price older than this is flagged stale (nightly snapshots are ~24h apart).
const STALE_AFTER_MS = 48 * 60 * 60 * 1000;
// A move versus the previous snapshot is flagged only if BOTH limits are exceeded.
const JUMP_MIN_RATIO = new Prisma.Decimal('0.5');
const JUMP_MIN_DOLLARS = new Prisma.Decimal('5');

type BinderWithHoldings = Prisma.BinderGetPayload<{
  include: { holdings: { include: { card: true } } };
}>;

interface SnapshotRow {
  variantId: string;
  price: Prisma.Decimal;
  capturedAt: Date;
  sourceUpdatedAt: Date | null;
}

interface Line {
  holdingId: string;
  cardName: string;
  setName: string;
  number: string | null;
  variantId: string;
  condition: string;
  printing: string;
  quantity: number;
  acquiredPrice: Prisma.Decimal;
  cost: Prisma.Decimal;
  currentPrice: Prisma.Decimal | null;
  value: Prisma.Decimal | null;
  status: 'priced' | 'pending';
  stale: boolean;
  suddenChange: boolean;
  priceAsOf: Date | null;
}

@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async getPortfolio(clerkId: string) {
    const user = await this.users.findOrCreateByClerkId(clerkId);
    const binders = await this.prisma.binder.findMany({
      where: { userId: user.id },
      include: {
        holdings: { include: { card: true }, orderBy: { addedAt: 'desc' } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const snapshots = await this.latestSnapshots(
      binders.flatMap((b) => b.holdings.map((h) => h.variantId)),
    );
    const now = new Date();
    const perBinder = binders.map((b) => ({
      binderId: b.id,
      name: b.name,
      lines: this.buildLines(b, snapshots, now),
    }));
    return {
      ...this.summarize(perBinder.flatMap((b) => b.lines)),
      binders: perBinder.map((b) => ({
        binderId: b.binderId,
        name: b.name,
        ...this.summarize(b.lines),
      })),
    };
  }

  async getBinderValuation(clerkId: string, binderId: string) {
    const user = await this.users.findOrCreateByClerkId(clerkId);
    const binder = await this.prisma.binder.findFirst({
      where: { id: binderId, userId: user.id },
      include: {
        holdings: { include: { card: true }, orderBy: { addedAt: 'desc' } },
      },
    });
    if (!binder) {
      throw new NotFoundException('Binder not found');
    }
    const snapshots = await this.latestSnapshots(
      binder.holdings.map((h) => h.variantId),
    );
    const lines = this.buildLines(binder, snapshots, new Date());
    return {
      binderId: binder.id,
      name: binder.name,
      ...this.summarize(lines),
      holdings: lines.map((l) => this.formatLine(l)),
    };
  }

  // Newest two snapshots per variant (latest first), read from our own table.
  private async latestSnapshots(variantIds: string[]) {
    const grouped = new Map<string, SnapshotRow[]>();
    const unique = [...new Set(variantIds)];
    if (unique.length === 0) {
      return grouped;
    }
    const rows = await this.prisma.priceSnapshot.findMany({
      where: { variantId: { in: unique } },
      select: {
        variantId: true,
        price: true,
        capturedAt: true,
        sourceUpdatedAt: true,
      },
      orderBy: [{ variantId: 'asc' }, { snapshotDate: 'desc' }],
    });
    for (const row of rows) {
      const list = grouped.get(row.variantId);
      if (!list) {
        grouped.set(row.variantId, [row]);
      } else if (list.length < 2) {
        list.push(row);
      }
    }
    return grouped;
  }

  private buildLines(
    binder: BinderWithHoldings,
    snapshots: Map<string, SnapshotRow[]>,
    now: Date,
  ): Line[] {
    return binder.holdings.map((h) => {
      const quantity = new Prisma.Decimal(h.quantity);
      const base = {
        holdingId: h.id,
        cardName: h.card.name,
        setName: h.card.setName,
        number: h.card.number,
        variantId: h.variantId,
        condition: h.condition,
        printing: h.printing,
        quantity: h.quantity,
        acquiredPrice: h.acquiredPrice,
        cost: h.acquiredPrice.mul(quantity),
      };
      const snaps = snapshots.get(h.variantId);
      const latest = snaps?.[0];
      if (!latest) {
        return {
          ...base,
          currentPrice: null,
          value: null,
          status: 'pending' as const,
          stale: false,
          suddenChange: false,
          priceAsOf: null,
        };
      }
      const priceAsOf = latest.sourceUpdatedAt ?? latest.capturedAt;
      const previous = snaps?.[1];
      let suddenChange = false;
      if (previous && previous.price.gt(0)) {
        const moved = latest.price.minus(previous.price).abs();
        suddenChange =
          moved.gt(JUMP_MIN_DOLLARS) &&
          moved.div(previous.price).gt(JUMP_MIN_RATIO);
      }
      return {
        ...base,
        currentPrice: latest.price,
        value: latest.price.mul(quantity),
        status: 'priced' as const,
        stale: now.getTime() - priceAsOf.getTime() > STALE_AFTER_MS,
        suddenChange,
        priceAsOf,
      };
    });
  }

  // Totals count priced lines only, so a card bought today (still pending)
  // never shows up as a loss.
  private summarize(lines: Line[]) {
    let value = new Prisma.Decimal(0);
    let pricedCost = new Prisma.Decimal(0);
    let pendingCount = 0;
    let staleCount = 0;
    let flaggedCount = 0;
    for (const l of lines) {
      if (l.value === null) {
        pendingCount++;
        continue;
      }
      value = value.plus(l.value);
      pricedCost = pricedCost.plus(l.cost);
      if (l.stale) staleCount++;
      if (l.suddenChange) flaggedCount++;
    }
    const change = value.minus(pricedCost);
    return {
      value: value.toFixed(2),
      cost: pricedCost.toFixed(2),
      change: change.toFixed(2),
      changePercent: pricedCost.gt(0)
        ? change.div(pricedCost).mul(100).toFixed(2)
        : null,
      holdingCount: lines.length,
      pendingCount,
      staleCount,
      flaggedCount,
    };
  }

  private formatLine(l: Line) {
    return {
      holdingId: l.holdingId,
      cardName: l.cardName,
      setName: l.setName,
      number: l.number,
      variantId: l.variantId,
      condition: l.condition,
      printing: l.printing,
      quantity: l.quantity,
      acquiredPrice: l.acquiredPrice.toFixed(2),
      cost: l.cost.toFixed(2),
      currentPrice: l.currentPrice ? l.currentPrice.toFixed(2) : null,
      value: l.value ? l.value.toFixed(2) : null,
      change: l.value ? l.value.minus(l.cost).toFixed(2) : null,
      status: l.status,
      stale: l.stale,
      suddenChange: l.suddenChange,
      priceAsOf: l.priceAsOf ? l.priceAsOf.toISOString() : null,
    };
  }
}
