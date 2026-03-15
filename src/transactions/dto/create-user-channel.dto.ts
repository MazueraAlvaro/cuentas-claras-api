import { IsEnum, IsString } from 'class-validator';
import { TxChannel } from 'src/events/tx-parsed.event';

export class CreateUserChannelDTO {
  @IsEnum(TxChannel)
  channel: TxChannel;

  @IsString()
  chatId: string;
}
