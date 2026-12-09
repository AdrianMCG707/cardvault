import { Module } from '@nestjs/common';
import { CardsModule } from '../cards/cards.module';
import { SnapshotsService } from './snapshots.service';

@Module({
  imports: [CardsModule],
  providers: [SnapshotsService],
})
export class SnapshotsModule {}
