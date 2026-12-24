import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Transaction } from 'src/database/entities/transaction.entity';
import { TransactionDTO } from './dto/transaction.dto';
import { DataSource, IsNull, MoreThan, Not, Repository } from 'typeorm';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { TxChannel, TxParsedEvent } from 'src/events/tx-parsed.event';
import { RmqContext } from '@nestjs/microservices';
import { TransactionCategory } from 'src/database/entities/transaction-category.entity';
import { CreateTransactionDTO } from './dto/create-transaction.dto';
import { CreateCreditCardDTO } from './dto/create-credit-card.dto';
import { UpdateCreditCardDTO } from './dto/update-credit-card.dto';
import { UserChannel } from 'src/database/entities/user-channel.entity';
import { RedeemLinkTokenDTO } from './dto/redeem-link-token.dto';
import { ConfigService } from '@nestjs/config';
import { ChannelLinkToken } from 'src/database/entities/channel-link-token.entity';
import {
  generateLinkCode,
  hashLinkCode,
  normalizeBotUsername,
  normalizeLinkCode,
} from './channel-link.util';

export const LINK_CODE_TTL_MS = 10 * 60 * 1000;

// Each failure carries a `reason` as well as a message: the bot lives in
// another repository, cannot import these constants, and both legitimate
// states answer 409, so neither the status nor the English sentence can tell
// it what to say. The three probe-resistant failures deliberately share one
// reason, so the answer stays indistinguishable.

// A code that does not exist, one that expired and one another chat already
// spent all get this same answer: whoever is probing must not learn which of
// the three it was.
export const INVALID_LINK_CODE_MESSAGE = 'Invalid or expired link code';

// These two are legitimate states the person can understand and resolve, so
// each says what it is.
export const CHAT_LINKED_ELSEWHERE_MESSAGE =
  'That chat is already linked to another account';
export const ACCOUNT_ALREADY_LINKED_MESSAGE =
  'That account already has another chat on this channel. Disconnect it first.';

/** The conditional UPDATE claimed no code, so there is nothing to link. */
class CodeNotClaimed extends Error {}

/**
 * The link could not be inserted because one of the unique indexes of
 * `user_channel` fired. Thrown so the transaction rolls back before the answer
 * is decided; it carries what the claimed code said, which the rollback undoes
 * in the table but not here.
 */
class ChannelCollision extends Error {
  constructor(
    readonly userId: number,
    readonly account: string,
  ) {
    super('user_channel unique index collision');
  }
}

// MySQL reports a unique-index collision as ER_DUP_ENTRY. TypeORM copies the
// driver's own properties onto QueryFailedError, so the code can show up in
// either place.
function isDuplicateEntryError(error: unknown): boolean {
  const failure = error as {
    code?: unknown;
    driverError?: { code?: unknown };
  };
  return (
    failure?.driverError?.code === 'ER_DUP_ENTRY' ||
    failure?.code === 'ER_DUP_ENTRY'
  );
}

// What a request body may write on a card. The list is explicit because the
// global ValidationPipe has no whitelist: the body can carry anything,
// including id or userId.
const EDITABLE_CARD_COLUMNS = [
  'lastDigits',
  'bank',
  'franchise',
  'limit',
  'closingDay',
  'name',
  'isAccount',
] as const;

// Only the keys the caller actually sent: an omitted field must not write
// undefined over a stored column.
function pickEditableColumns(
  dto: CreateCreditCardDTO | UpdateCreditCardDTO,
): Partial<CreditCard> {
  return Object.fromEntries(
    EDITABLE_CARD_COLUMNS.filter((key) => dto[key] !== undefined).map((key) => [
      key,
      dto[key],
    ]),
  );
}

@Injectable()
export class TransactionService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactionRepository: Repository<Transaction>,
    @InjectRepository(CreditCard)
    private readonly creditCardRepository: Repository<CreditCard>,
    @InjectRepository(TransactionCategory)
    private readonly transactionCategoryRepository: Repository<TransactionCategory>,
    @InjectRepository(UserChannel)
    private readonly userChannelRepository: Repository<UserChannel>,
    @InjectRepository(ChannelLinkToken)
    private readonly linkTokenRepository: Repository<ChannelLinkToken>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  async registerTransaction(transactionDTO: TransactionDTO, userId: number) {
    const transactionData = { ...transactionDTO } as Transaction;
    const cc = await this.creditCardRepository.findOneBy({
      lastDigits: transactionDTO.cardLastDigits,
      userId,
    });
    if (cc) {
      transactionData.creditCard = cc;
    }
    transactionData.userId = userId;
    const transaction = this.transactionRepository.create(transactionData);
    return this.transactionRepository.save(transaction);
  }

  async registerTransactionFromQueue(
    eventData: TxParsedEvent,
    context: RmqContext,
  ) {
    const transactionObject = this.buildTransactionFromEvent(eventData);

    const { userId } = await this.resolveUserByChannel(
      eventData.channel,
      eventData.chatId,
    );

    const cc = await this.creditCardRepository.findOneBy({
      lastDigits: eventData.transaction.accountLast4,
      ...(userId && { userId }),
    });

    const prevTransaction = await this.transactionRepository.findOne({
      where: {
        merchant: eventData.transaction.merchant,
        category: Not(IsNull()),
        ...(userId && { userId }),
      },
      relations: ['category'],
    });

    if (cc) {
      transactionObject.creditCard = cc;
    }
    if (userId) {
      transactionObject.userId = userId;
    }
    if (prevTransaction) {
      transactionObject.category = prevTransaction.category;
    }

    return this.transactionRepository
      .createQueryBuilder()
      .insert()
      .values(transactionObject)
      .orIgnore()
      .updateEntity(false)
      .execute();
  }

  buildTransactionFromEvent(eventData: TxParsedEvent): Transaction {
    const transaction = new Transaction();
    transaction.bank = eventData.transaction.bank;
    transaction.merchant = eventData.transaction.merchant;
    transaction.amount = eventData.transaction.amount;
    transaction.type = eventData.transaction.transactionType;
    transaction.datetime = new Date(eventData.transaction.datetime);
    transaction.cardLastDigits = eventData.transaction.accountLast4;
    transaction.idempotencyKey = eventData.idempotencyKey;
    return transaction;
  }

  // Hidden cards are only left out of this list, the one used to pick a card
  // for a new charge. History and budget queries keep seeing them.
  getCreditCards(userId: number, includeArchived: boolean) {
    return this.creditCardRepository.find({
      where: { userId, ...(!includeArchived && { archivedAt: IsNull() }) },
      relations: ['transactions'],
    });
  }

  createCreditCard(dto: CreateCreditCardDTO, userId: number) {
    return this.creditCardRepository.save({
      ...pickEditableColumns(dto),
      userId,
    });
  }

  /**
   * Corrects a stored card. The budget maps every card charge to the month it
   * gets paid using closingDay, so a wrong closing day silently moves a whole
   * card payment into the wrong month; until this existed, the seeded value
   * could only be fixed with direct SQL.
   */
  async updateCreditCard(
    id: number,
    dto: UpdateCreditCardDTO,
    userId: number,
  ): Promise<CreditCard> {
    // userId is part of the WHERE clause, not a check after the fact: another
    // user's card is simply not found, so guessing an id reveals nothing.
    const card = await this.creditCardRepository.findOneBy({ id, userId });
    if (!card) {
      throw new NotFoundException(`Credit card ${id} not found`);
    }

    Object.assign(card, pickEditableColumns(dto));

    // archived is not a column: it is stored as the server's date. Checked by
    // type because @IsOptional lets null through, and null must not restore.
    const { archived } = dto;
    if (typeof archived === 'boolean') {
      if (archived) card.archivedAt ??= new Date();
      else card.archivedAt = null;
    }

    return this.creditCardRepository.save(card);
  }

  async getTransactionsByCard(
    fromDate: string,
    toDate: string,
    userId: number,
  ) {
    const data = await this.creditCardRepository
      .createQueryBuilder('creditCard')
      .where('creditCard.userId = :userId', { userId })
      .leftJoinAndSelect(
        'creditCard.transactions',
        'transaction',
        'transaction.datetime BETWEEN :fromDate AND :toDate',
        { fromDate, toDate },
      )
      .leftJoinAndSelect('transaction.category', 'category')
      .getMany();

    return data.map((cc) => ({
      ...cc,
      totalAmount: this.calculateTotalAmount(cc.transactions),
      transactions: this.orderTransactionsByDate(cc.transactions),
    }));
  }

  getCategoryList() {
    return this.transactionCategoryRepository.find();
  }

  updateTransaction(transactionId: number, body: TransactionDTO) {
    return this.transactionRepository.update(
      { id: transactionId },
      {
        bank: body.bank,
        merchant: body.merchant,
        amount: body.amount,
        type: body.type,
        datetime: body.datetime,
        cardLastDigits: body.cardLastDigits,
        category: body.category,
      },
    );
  }

  private calculateTotalAmount(transactions: Transaction[]): number {
    return transactions.reduce((total, tx) => total + tx.amount, 0);
  }

  private orderTransactionsByDate(transactions: Transaction[]): Transaction[] {
    return transactions.sort(
      (a, b) => b.datetime.getTime() - a.datetime.getTime(),
    );
  }

  async getCategorySummary(fromDate: string, toDate: string, userId: number) {
    const categories = await this.transactionCategoryRepository.find();

    const summary = await Promise.all(
      categories.map(async (category) => {
        const totalAmount = await this.transactionRepository
          .createQueryBuilder('transaction')
          .innerJoin('transaction.creditCard', 'creditCard')
          .where('transaction.categoryId = :categoryId', {
            categoryId: category.id,
          })
          .andWhere('creditCard.userId = :userId', { userId })
          .andWhere('transaction.datetime BETWEEN :fromDate AND :toDate', {
            fromDate,
            toDate,
          })
          .select('SUM(transaction.amount)', 'sum')
          .getRawOne();

        return {
          category: category.name,
          totalAmount: parseInt(totalAmount.sum) || 0,
          percentageOfMax: category.maxAmount
            ? ((parseInt(totalAmount.sum) || 0) / category.maxAmount) * 100
            : 0,
        };
      }),
    );

    return summary;
  }

  async createTransaction(
    transactionDTO: CreateTransactionDTO,
    userId: number,
  ) {
    const category = await this.transactionCategoryRepository.findOneBy({
      id: transactionDTO.category,
    });
    if (!category) {
      throw new Error('Category not found');
    }
    const creditCard = await this.creditCardRepository.findOneBy({
      id: transactionDTO.creditCardId,
      userId,
    });
    if (!creditCard) {
      throw new Error('Credit card not found');
    }
    const transactionData = {
      ...transactionDTO,
      category,
      idempotencyKey: transactionDTO.cardLastDigits + transactionDTO.datetime,
      creditCard,
      userId,
    };
    return this.transactionRepository.save(transactionData);
  }

  async resolveUserByChannel(
    channel: string,
    chatId: string,
  ): Promise<{ userId: number | null }> {
    // Neither query parameters nor queue events are validated upstream, and
    // TypeORM drops undefined keys from a where clause: without this, a missing
    // chatId would match another user's channel.
    const isPresent = (value: unknown) =>
      typeof value === 'string' && value !== '';
    if (!isPresent(channel) || !isPresent(chatId)) {
      return { userId: null };
    }

    const userChannel = await this.userChannelRepository.findOneBy({
      channel: channel as TxChannel,
      chatId,
    });
    return { userId: userChannel?.userId ?? null };
  }

  getUserChannels(userId: number) {
    return this.userChannelRepository.findBy({ userId });
  }

  /**
   * Issues the single-use code a signed-in person takes to the bot to link
   * their chat. The clear code is only ever returned here; the table keeps its
   * hash.
   */
  async createLinkToken(
    userId: number,
    channel: TxChannel,
  ): Promise<{
    code: string;
    link: string;
    expiresAt: Date;
    expiresInSeconds: number;
  }> {
    // Fail here: a t.me link without the bot name would only break inside
    // Telegram, far from the cause.
    const botUsername = normalizeBotUsername(
      this.configService.get<string>('TELEGRAM_BOT_USERNAME') ?? '',
    );
    if (!botUsername) {
      throw new Error(
        'TELEGRAM_BOT_USERNAME is not set: it is needed to build the https://t.me/<bot> link that connects a Telegram chat',
      );
    }

    const code = generateLinkCode();
    const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);

    // Earlier codes are deleted, not marked used: usedAt means redeemed.
    await this.linkTokenRepository.delete({ userId, channel });
    await this.linkTokenRepository.save({
      userId,
      channel,
      tokenHash: hashLinkCode(code),
      expiresAt,
    });

    return {
      code,
      link: `https://t.me/${botUsername}?start=${code}`,
      expiresAt,
      // For countdowns: unlike expiresAt, it does not depend on the device clock.
      expiresInSeconds: LINK_CODE_TTL_MS / 1000,
    };
  }

  /**
   * Turns a code plus the chat the bot actually observed into a link. The
   * account always comes from the code: nothing the caller sends chooses it.
   */
  async redeemLinkToken(
    dto: RedeemLinkTokenDTO,
  ): Promise<{ userId: number; account: string }> {
    const { channel, chatId } = dto;
    const tokenHash = hashLinkCode(normalizeLinkCode(dto.code));

    try {
      return await this.dataSource.transaction(async (manager) => {
        const now = new Date();
        // Claiming the code with one conditional UPDATE is what serialises two
        // simultaneous redemptions. A SELECT followed by an UPDATE would let
        // both read it as unused, and the account would end with two chats.
        const claimed = await manager.update(
          ChannelLinkToken,
          {
            tokenHash,
            channel,
            usedAt: IsNull(),
            expiresAt: MoreThan(now),
          },
          { usedAt: now },
        );
        if (claimed.affected !== 1) {
          throw new CodeNotClaimed();
        }

        const token = await manager.findOne(ChannelLinkToken, {
          where: { tokenHash, channel },
          relations: ['user'],
        });
        if (!token) {
          throw new CodeNotClaimed();
        }
        const account = this.accountOf(token);

        try {
          await manager.insert(UserChannel, {
            channel,
            chatId,
            userId: token.userId,
          });
        } catch (error) {
          if (isDuplicateEntryError(error)) {
            // Throwing rolls the claim back, which both frees the code and
            // leaves the row that collided readable as it really stands.
            throw new ChannelCollision(token.userId, account);
          }
          throw error;
        }

        return { userId: token.userId, account };
      });
    } catch (error) {
      if (error instanceof CodeNotClaimed) {
        return this.answerUnclaimedCode(tokenHash, channel, chatId);
      }
      if (error instanceof ChannelCollision) {
        return this.answerChannelCollision(error, channel, chatId);
      }
      throw error;
    }
  }

  /**
   * The identifier the bot shows, so the person can see which account their
   * chat ended up on. The foreign key guarantees the user, so a missing one
   * means the relation was not loaded: fail instead of confirming a link to a
   * blank account.
   */
  private accountOf(token: ChannelLinkToken): string {
    if (!token.user?.email) {
      throw new Error(
        `channel_link_token ${token.id} was read without its user: the account cannot be named`,
      );
    }
    return token.user.email;
  }

  /**
   * No code was claimed: it does not exist, it expired, or it was already
   * spent. Only one of those answers success — this very chat tapping the same
   * code again — and it has to be checked before the generic error, or the
   * owner's second tap would fail.
   */
  private async answerUnclaimedCode(
    tokenHash: string,
    channel: TxChannel,
    chatId: string,
  ): Promise<{ userId: number; account: string }> {
    const token = await this.linkTokenRepository.findOne({
      where: { tokenHash, channel },
      relations: ['user'],
    });
    if (token) {
      const existing = await this.userChannelRepository.findOneBy({
        channel,
        chatId,
      });
      if (existing && existing.userId === token.userId) {
        return { userId: token.userId, account: this.accountOf(token) };
      }
    }

    throw new BadRequestException({
      reason: 'INVALID_LINK_CODE',
      message: INVALID_LINK_CODE_MESSAGE,
    });
  }

  /**
   * Read after the rollback, so what the unique index objected to is read as it
   * really stands.
   */
  private async answerChannelCollision(
    collision: ChannelCollision,
    channel: TxChannel,
    chatId: string,
  ): Promise<{ userId: number; account: string }> {
    const existing = await this.userChannelRepository.findOneBy({
      channel,
      chatId,
    });

    if (existing) {
      // Same chat, same account: the link this redemption wanted is there.
      if (existing.userId === collision.userId) {
        return { userId: collision.userId, account: collision.account };
      }
      throw new ConflictException({
        reason: 'CHAT_LINKED_ELSEWHERE',
        message: CHAT_LINKED_ELSEWHERE_MESSAGE,
      });
    }

    // Nothing on this chat, so it was the one-chat-per-account index. The
    // stored chat stays: a leaked code must not displace the legitimate one.
    throw new ConflictException({
      reason: 'ACCOUNT_ALREADY_LINKED',
      message: ACCOUNT_ALREADY_LINKED_MESSAGE,
    });
  }

  deleteUserChannel(id: number, userId: number) {
    return this.userChannelRepository.delete({ id, userId });
  }
}
