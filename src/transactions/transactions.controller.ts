import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TransactionService } from './transactions.service';
import { TransactionDTO } from './dto/transaction.dto';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { TX_PARSED_EVENT, TxParsedEvent } from 'src/events/tx-parsed.event';
import { CreateTransactionDTO } from './dto/create-transaction.dto';
import { CurrentUser } from 'src/auth/current-user.decorator';
import { User } from 'src/database/entities/user.entity';
import { CreateCreditCardDTO } from './dto/create-credit-card.dto';
import { UpdateCreditCardDTO } from './dto/update-credit-card.dto';
import { RedeemLinkTokenDTO } from './dto/redeem-link-token.dto';
import { Public } from 'src/auth/public.decorator';
import { ServiceAuthGuard } from 'src/auth/service-auth.guard';
import { CreateLinkTokenDTO } from './dto/create-link-token.dto';

@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionService) {}

  @Post('/register')
  registerTransaction(@Body() body: TransactionDTO, @CurrentUser() user: User) {
    return this.transactionsService.registerTransaction(body, user.id);
  }

  @EventPattern(TX_PARSED_EVENT)
  handleTransactionParsed(
    @Payload() data: TxParsedEvent,
    @Ctx() context: RmqContext,
  ) {
    try {
      this.transactionsService.registerTransactionFromQueue(data, context);
    } catch (error) {
      console.error('Error processing transaction parsed event:', error);
      return;
    }
    const channel = context.getChannelRef();
    const originalMsg = context.getMessage();
    return channel.ack(originalMsg);
  }

  @Get('/credit-cards')
  getCreditCards(
    @CurrentUser() user: User,
    @Query('includeArchived') includeArchived?: string,
  ) {
    // No transform in the ValidationPipe: the value is text, so compare text.
    return this.transactionsService.getCreditCards(
      user.id,
      includeArchived === 'true',
    );
  }

  @Post('/credit-cards')
  createCreditCard(
    @Body() body: CreateCreditCardDTO,
    @CurrentUser() user: User,
  ) {
    return this.transactionsService.createCreditCard(body, user.id);
  }

  @Patch('/credit-cards/:id')
  updateCreditCard(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateCreditCardDTO,
    @CurrentUser() user: User,
  ) {
    return this.transactionsService.updateCreditCard(id, body, user.id);
  }

  @Get('/by-cards')
  getTransactionsByCards(
    @Query('from') fromDate: string,
    @Query('to') toDate: string,
    @CurrentUser() user: User,
  ) {
    return this.transactionsService.getTransactionsByCard(
      fromDate,
      toDate,
      user.id,
    );
  }

  @Get('/transaction-categories')
  getCategoryList() {
    return this.transactionsService.getCategoryList();
  }

  @Put(':transactionId')
  updateTransaction(
    @Body() body: TransactionDTO,
    @Param('transactionId') transactionId: string,
  ) {
    return this.transactionsService.updateTransaction(+transactionId, body);
  }

  @Get('/category-summary')
  getCategorySummary(
    @Query('from') fromDate: string,
    @Query('to') toDate: string,
    @CurrentUser() user: User,
  ) {
    return this.transactionsService.getCategorySummary(
      fromDate,
      toDate,
      user.id,
    );
  }

  @Post('/create')
  createTransaction(
    @Body() body: CreateTransactionDTO,
    @CurrentUser() user: User,
  ) {
    return this.transactionsService.createTransaction(body, user.id);
  }

  @Get('/channels')
  getUserChannels(@CurrentUser() user: User) {
    return this.transactionsService.getUserChannels(user.id);
  }

  // The bot calls this before it knows its user id, so the global guard cannot
  // apply: @Public() skips it and ServiceAuthGuard takes its place.
  @Public()
  @UseGuards(ServiceAuthGuard)
  @Get('/channels/resolve')
  resolveUserByChannel(
    @Query('channel') channel: string,
    @Query('chatId') chatId: string,
  ) {
    return this.transactionsService.resolveUserByChannel(channel, chatId);
  }

  @Post('/channels/link-tokens')
  createLinkToken(@Body() body: CreateLinkTokenDTO, @CurrentUser() user: User) {
    return this.transactionsService.createLinkToken(user.id, body.channel);
  }

  // Redemption happens before any link exists, so there is no x-user-id the
  // bot could send: @Public() skips the global guard and ServiceAuthGuard
  // takes its place. The account comes from the code.
  @Public()
  @UseGuards(ServiceAuthGuard)
  @Post('/channels/link-tokens/redeem')
  redeemLinkToken(@Body() body: RedeemLinkTokenDTO) {
    return this.transactionsService.redeemLinkToken(body);
  }

  @Delete('/channels/:id')
  deleteUserChannel(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: User,
  ) {
    return this.transactionsService.deleteUserChannel(id, user.id);
  }
}
