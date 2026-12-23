import { IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { TxChannel } from 'src/events/tx-parsed.event';

export class RedeemLinkTokenDTO {
  @IsEnum(TxChannel)
  channel: TxChannel;

  // The chat the bot observed in the real conversation. It never decides which
  // account the link goes to: the code does.
  @IsString()
  @IsNotEmpty()
  chatId: string;

  @IsString()
  @IsNotEmpty()
  code: string;
}
