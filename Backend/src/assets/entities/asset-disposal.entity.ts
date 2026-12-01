import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type {
  DisposalDecisionDto,
  DisposalRecommendationDto,
} from '../dto/disposal.dto';

type Recorded<T> = T & { recordedById: string; recordedAt: string };

@Entity('asset_disposal_cases')
@Index('uq_asset_disposal_open', ['assetId'], {
  unique: true,
  where: 'closed_at IS NULL',
})
export class AssetDisposalEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  assetId!: string;

  @Column({ type: 'varchar', length: 24 })
  status!:
    | 'pending_approval'
    | 'not_recommended'
    | 'approved'
    | 'rejected'
    | 'completed'
    | 'withdrawn';

  @Column({ type: 'jsonb' })
  recommendation!: Recorded<DisposalRecommendationDto>;

  @Column({ type: 'jsonb', nullable: true })
  decision!: Recorded<Omit<DisposalDecisionDto, 'caseId'>> | null;

  @Column({ type: 'jsonb', nullable: true })
  completion!: Recorded<{
    date: string;
    method: string;
    reference: string;
  }> | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt!: Date | null;
}
