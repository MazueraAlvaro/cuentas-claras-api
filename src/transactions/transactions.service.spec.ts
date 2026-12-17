import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { Transaction } from 'src/database/entities/transaction.entity';
import { TransactionCategory } from 'src/database/entities/transaction-category.entity';
import { UserChannel } from 'src/database/entities/user-channel.entity';
import { TransactionService } from './transactions.service';

const USER_ID = 7;
const OTHER_USER_ID = 8;

describe('TransactionService.updateCreditCard', () => {
  let service: TransactionService;
  let creditCardRepository: { findOneBy: jest.Mock; save: jest.Mock };

  beforeEach(async () => {
    creditCardRepository = { findOneBy: jest.fn(), save: jest.fn((c) => c) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionService,
        { provide: getRepositoryToken(Transaction), useValue: {} },
        {
          provide: getRepositoryToken(CreditCard),
          useValue: creditCardRepository,
        },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        { provide: getRepositoryToken(UserChannel), useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(TransactionService);
  });

  it('corrects the closing day without touching the other fields', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 1,
      userId: USER_ID,
      name: 'VISA BdO',
      closingDay: 15,
      limit: 10000000,
      lastDigits: '1234',
      bank: 'BdO',
      franchise: 'VISA',
    });

    const updated = await service.updateCreditCard(
      1,
      { closingDay: 5 },
      USER_ID,
    );

    expect(updated.closingDay).toBe(5);
    expect(updated.name).toBe('VISA BdO');
    expect(updated.limit).toBe(10000000);
    expect(creditCardRepository.save).toHaveBeenCalledTimes(1);
  });

  // The card is looked up with the userId in the WHERE clause, so one user can
  // never reach another user's card by guessing an id.
  it('scopes the lookup to the requesting user', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 1,
      userId: USER_ID,
      closingDay: 15,
    });

    await service.updateCreditCard(1, { closingDay: 5 }, USER_ID);

    expect(creditCardRepository.findOneBy).toHaveBeenCalledWith({
      id: 1,
      userId: USER_ID,
    });
  });

  it('throws NotFound when the card belongs to someone else', async () => {
    creditCardRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.updateCreditCard(1, { closingDay: 5 }, OTHER_USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(creditCardRepository.save).not.toHaveBeenCalled();
  });

  // An explicit undefined must not blank a stored column.
  it('ignores keys whose value is undefined', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 1,
      userId: USER_ID,
      name: 'VISA BdO',
      closingDay: 15,
    });

    const updated = await service.updateCreditCard(
      1,
      { name: undefined, closingDay: 9 },
      USER_ID,
    );

    expect(updated.name).toBe('VISA BdO');
    expect(updated.closingDay).toBe(9);
  });
});
