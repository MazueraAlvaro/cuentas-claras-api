-- Budget seed: production's SHAPE with invented figures.
--
-- Why it exists: the budget screens had to be seen against data before being
-- deployed, and the real data is personal finance that does not leave the
-- server. Every amount here is made up; every shape is one production has.
--
-- The shapes it reproduces, and what each one is here to catch:
--
--   1. A year with real months and projected months. `getMonth` builds a real
--      month from its own rows and does NOT project templates, so a real month
--      and a projected one are different objects and have to be seen together.
--   2. A monthly cash expense (Arriendo) — the ordinary case.
--   3. An annual expense charged to a card (SOAT, September) whose payment
--      lands in a later month. This is the surprise the whole feature exists
--      to prevent.
--   4. An expense declared as a card's payment (`paymentForCreditCardId`),
--      which is the line the budget raises to the declared floor.
--   5. A card WITH charges and NO expense declared as its payment, so the
--      budget synthesizes the negative-id line.
--   6. `month_expense` rows with `creditCard = 1` and `creditCardId` NULL.
--      This is the shape of 184 of production's 185 flagged rows, and it is
--      what makes the wrong cash rule (`creditCardId != null`) misclassify
--      them. A seed without it would let the bug pass.
--
-- Usage (never against production):
--   1. Start an empty MariaDB and run the API against it so the migrations
--      create the schema.
--   2. Register a user through POST /api/auth/register (the password needs
--      bcrypt, which SQL cannot do).
--   3. Set @userId below to that user's id and load this file.
--
-- It deletes the seeded user's budget rows first, so it can be loaded twice.

SET NAMES utf8mb4;
SET @userId = 1;

-- MECHANICAL GUARD. What follows DELETES this user's months, expenses, incomes
-- and cards. On the owner's server that is their entire financial history, and
-- a comment saying "never against production" is not a guard — it is a wish.
-- The script refuses to run unless the caller sets @iAmSureThisIsLocal first,
-- which nothing but a deliberate hand does:
--
--   SET @iAmSureThisIsLocal = 1;  -- then load this file
--
-- Without it, PREPARE below fails to parse and the client aborts the load
-- before the transaction opens, so nothing is deleted.
SET @guard = IFNULL(@iAmSureThisIsLocal, 0);
SET @guardStmt = IF(
  @guard = 1,
  'SELECT ''guard ok: local run'' AS guard',
  'REFUSED set @iAmSureThisIsLocal = 1 first; this script deletes budget rows'
);
PREPARE guardCheck FROM @guardStmt;
EXECUTE guardCheck;
DEALLOCATE PREPARE guardCheck;

START TRANSACTION;

DELETE me FROM month_expense me
  JOIN month m ON m.id = me.monthId WHERE m.userId = @userId;
DELETE mi FROM month_income mi
  JOIN month m ON m.id = mi.monthId WHERE m.userId = @userId;
DELETE FROM month WHERE userId = @userId;
DELETE FROM expense WHERE userId = @userId;
DELETE FROM income WHERE userId = @userId;
DELETE FROM credit_card WHERE userId = @userId;

-- Types: reused if the SeedTypes migration already created them.
INSERT IGNORE INTO expense_type (id, name) VALUES
  (1, 'Hogar'), (2, 'Financiero'), (4, 'Seguros');
INSERT IGNORE INTO income_type (id, name) VALUES (1, 'Salario');

-- Two cards. The second is the one with charges and no payment expense.
INSERT INTO credit_card (userId, name, bank, franchise, lastDigits, `limit`, closingDay)
VALUES
  (@userId, 'VISA Prueba',   'Banco de Prueba', 'VISA',       '1111', 10000000, 15),
  (@userId, 'MASTER Prueba', 'Banco de Prueba', 'MasterCard', '2222',  8000000, 31);

SET @visa = (SELECT id FROM credit_card WHERE userId = @userId AND name = 'VISA Prueba');
SET @master = (SELECT id FROM credit_card WHERE userId = @userId AND name = 'MASTER Prueba');

-- `startAt` matters: a MONTHLY row with a null startAt matches no branch of
-- monthCandidateWhere (deliberately — see occurrence-query.util.ts) and is
-- never projected. Production's monthly rows all carry one.
INSERT INTO income
  (userId, name, description, amount, isRecurring, frequency, anchorMonth, projectable, startAt, incomeTypeId)
VALUES
  (@userId, 'Salario', 'Salario mensual', 5000000, 1, 'MONTHLY', NULL, 1, '2024-01-01', 1);

SET @salario = (SELECT id FROM income WHERE userId = @userId AND name = 'Salario');

INSERT INTO expense
  (userId, name, description, amount, isRecurring, dueDay, frequency, anchorMonth,
   projectable, startAt, creditCardId, paymentForCreditCardId, expenseTypeId)
VALUES
  -- Cash, every month: block 2 of the month screen.
  (@userId, 'Arriendo', 'Arriendo del apartamento', 1200000, 1, 5, 'MONTHLY', NULL, 1, '2024-01-01', NULL, NULL, 1),
  -- Annual, charged to the VISA in September: blocks 4 and 3, and the year
  -- screen's "what is coming" list.
  (@userId, 'SOAT', 'SOAT del carro', 792800, 1, 24, 'ANNUAL', 9, 1, '2024-01-01', @visa, NULL, 4),
  -- The expense that IS the VISA's payment. Its amount is the baseline the
  -- declared charges raise.
  (@userId, 'Cuota VISA Prueba', 'Pago mensual de la tarjeta', 400000, 1, 28, 'MONTHLY', NULL, 1, '2024-01-01', NULL, @visa, 2),
  -- Charged to the MASTER, which has NO payment expense: this is what makes
  -- the budget synthesize the negative-id line.
  (@userId, 'Mercado', 'Mercado del mes', 800000, 1, 10, 'MONTHLY', NULL, 1, '2024-01-01', @master, NULL, 1);

SET @arriendo = (SELECT id FROM expense WHERE userId = @userId AND name = 'Arriendo');
SET @soat = (SELECT id FROM expense WHERE userId = @userId AND name = 'SOAT');
SET @pagoVisa = (SELECT id FROM expense WHERE userId = @userId AND name = 'Cuota VISA Prueba');
SET @mercado = (SELECT id FROM expense WHERE userId = @userId AND name = 'Mercado');

-- Three real months of 2026 (Oct, Nov, Dec). December carries the closing
-- balance, which is 2027's opening balance.
INSERT INTO month (userId, month, status, totalIncomes, totalExpenses, difference, currentBalance, totalUnpaid)
VALUES
  (@userId, '2026-10-01', 'CLOSED', 5000000, 2400000, 2600000, 2600000, 0),
  (@userId, '2026-11-01', 'CLOSED', 5000000, 2400000, 2600000, 2600000, 0),
  (@userId, '2026-12-01', 'OPEN',   5000000, 2400000, 2600000, 2600000, 2400000);

SET @oct = (SELECT id FROM month WHERE userId = @userId AND month = '2026-10-01');
SET @nov = (SELECT id FROM month WHERE userId = @userId AND month = '2026-11-01');
SET @dec = (SELECT id FROM month WHERE userId = @userId AND month = '2026-12-01');

INSERT INTO month_income (monthId, incomeId, amount, received) VALUES
  (@oct, @salario, 5000000, 1),
  (@nov, @salario, 5000000, 1),
  (@dec, @salario, 5000000, 0);

-- The `creditCard` boolean is set and `creditCardId` left NULL on every charged
-- row, exactly as production has it. The cash rule reads the boolean; a reader
-- that switches to the id puts these rows in cash and contradicts cashOutflow.
INSERT INTO month_expense (monthId, expenseId, amount, paid, creditCard, creditCardId) VALUES
  (@oct, @arriendo, 1200000, 1, 0, NULL),
  (@oct, @mercado,   800000, 1, 1, NULL),
  (@oct, @pagoVisa,  400000, 1, 0, NULL),
  (@nov, @arriendo, 1200000, 1, 0, NULL),
  (@nov, @mercado,   800000, 1, 1, NULL),
  (@nov, @pagoVisa,  400000, 1, 0, NULL),
  (@dec, @arriendo, 1200000, 0, 0, NULL),
  (@dec, @mercado,   800000, 0, 1, NULL),
  (@dec, @pagoVisa,  400000, 0, 0, NULL);

COMMIT;

-- What to expect afterwards:
--   GET /api/budget/2027      -> twelve projected months, opening balance
--                                2.600.000, and SOAT in "what is coming".
--   GET /api/budget/2027/9    -> SOAT under "charged to a card this month".
--   GET /api/budget/2027/10   -> the SOAT inside the VISA's payment, and a
--                                negative-id line for the MASTER.
