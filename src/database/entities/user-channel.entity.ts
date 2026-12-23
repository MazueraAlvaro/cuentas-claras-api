import { TxChannel } from 'src/events/tx-parsed.event';
import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { User } from './user.entity';

@Entity()
@Unique(['channel', 'chatId'])
@Unique(['userId', 'channel'])
export class UserChannel {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'enum', enum: TxChannel })
  channel: TxChannel;

  @Column()
  chatId: string;

  @Column()
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;
}
