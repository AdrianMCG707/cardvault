import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { CardsService } from '../cards/cards.service';

const BATCH_SIZE = 20;
const MAX_BATCHES_PER_RUN = 30;
const DELAY_BETWEEN_CALLS_MS = 7000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface SnapshotRunResult {
  heldVariants: number;
  alreadyDone: number;
  apiCalls: number;
  written: number;
  noPrice: number;
  notReturned: number;
  failedBatches: number;
  skippedByCap: number;
}

@Injectable()
export class SnapshotsService {
  private readonly logger = new Logger(SnapshotsService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cards: CardsService,
  ) {}

  @Cron('0 10 * * *', { name: 'nightly-price-snapshot', timeZone: 'UTC' })
  async handleNightlyCron(): Promise<void> {
    try {
      await this.runSnapshot();
    } catch (err) {
      this.logger.error(`Nightly snapshot failed: ${String(err)}`);
    }
  }

  async runSnapshot(): Promise<SnapshotRunResult> {
    if (this.running) {
      throw new Error('A snapshot run is already in progress');
    }
    this.running = true;
    try {
      return await this.doRun();
    } finally {
      this.running = false;
    }
  }

  private async doRun(): Promise<SnapshotRunResult> {
    const now = new Date();
    const snapshotDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    const held = await this.prisma.holding.findMany({
      distinct: ['variantId'],
      select: { variantId: true, cardId: true },
    });
    const cardByVariant = new Map(
      held.map((h) => [h.variantId, h.cardId] as const),
    );
    const heldIds = [...cardByVariant.keys()];

    const existing = await this.prisma.priceSnapshot.findMany({
      where: { snapshotDate, variantId: { in: heldIds } },
      select: { variantId: true },
    });
    const done = new Set(existing.map((s) => s.variantId));
    const todo = heldIds.filter((id) => !done.has(id));

    const batches: string[][] = [];
    for (let i = 0; i < todo.length; i += BATCH_SIZE) {
      batches.push(todo.slice(i, i + BATCH_SIZE));
    }
    const selected = batches.slice(0, MAX_BATCHES_PER_RUN);

    const result: SnapshotRunResult = {
      heldVariants: heldIds.length,
      alreadyDone: done.size,
      apiCalls: 0,
      written: 0,
      noPrice: 0,
      notReturned: 0,
      failedBatches: 0,
      skippedByCap: todo.length - selected.flat().length,
    };

    for (const [index, batch] of selected.entries()) {
      if (index > 0) {
        await sleep(DELAY_BETWEEN_CALLS_MS);
      }
      result.apiCalls++;
      try {
        const prices = await this.cards.getPricesForVariants(batch);
        result.notReturned += batch.length - prices.length;
        result.noPrice += prices.filter((p) => p.price === null).length;

        const rows = prices.flatMap((p) => {
          const cardId = cardByVariant.get(p.variantId);
          if (p.price === null || !cardId) {
            return [];
          }
          return [
            {
              cardId,
              variantId: p.variantId,
              price: p.price,
              source: 'justtcg',
              snapshotDate,
              sourceUpdatedAt:
                p.lastUpdated === null ? null : new Date(p.lastUpdated * 1000),
            },
          ];
        });

        const created = await this.prisma.priceSnapshot.createMany({
          data: rows,
          skipDuplicates: true,
        });
        result.written += created.count;
      } catch (err) {
        result.failedBatches++;
        this.logger.error(`Batch ${index + 1} failed: ${String(err)}`);
      }
    }

    this.logger.log(`Snapshot run finished: ${JSON.stringify(result)}`);
    return result;
  }
}
