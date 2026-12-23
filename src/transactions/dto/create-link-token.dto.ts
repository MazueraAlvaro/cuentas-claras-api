import { IsEnum, IsIn } from 'class-validator';
import { TxChannel } from 'src/events/tx-parsed.event';

export class CreateLinkTokenDTO {
  // Only Telegram can redeem a code so far.
  @IsEnum(TxChannel)
  @IsIn([TxChannel.TELEGRAM])
  channel: TxChannel;
}
