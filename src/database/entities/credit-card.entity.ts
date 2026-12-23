import { Column, Entity, ManyToOne, OneToMany, PrimaryGeneratedColumn } from "typeorm";
import { Transaction } from "./transaction.entity";
import { User } from "./user.entity";

@Entity()
export class CreditCard {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ nullable: true })
    userId: number;

    @ManyToOne(() => User)
    user: User;

    @Column()
    lastDigits: string;

    @Column()
    bank: string

    @Column()
    franchise: string;

    @Column()
    limit: number;

    @Column()
    closingDay: number;

    @Column()
    name: string;

    // A row that is really a bank account: money moved from it leaves now,
    // with no billing cycle.
    @Column({ default: false })
    isAccount: boolean;

    @OneToMany(() => Transaction, (transaction) => transaction.creditCard)
    transactions: Transaction[];

}