import { BaseEntity } from './base';
import type { Identified } from './payable';

/** An order. */
@Entity()
export abstract class Order<T extends OrderItem = OrderItem> extends BaseEntity implements Payable, Comparable<Order> {
  static readonly MAX_ITEMS = 100;
  private static count = 0;
  readonly id: number;
  private items: T[] = [];
  protected customer?: Customer;
  note: string | null = `say ${"hi"} { not a brace }`;
  status: OrderStatus = OrderStatus.Open;
  private index = new Map<string, number[]>();
  #secret: string = 'x';
  handler = (e: Event): void => { console.log(e); }
  pattern = /[{}]+/g
  declare meta: Record<string, unknown>;
  callback!: (item: T, done: (ok: boolean) => void) => void;
  [key: string]: unknown;

  constructor(id: number, private readonly repo: Repository<Order>, public label = 'order') {
    super();
    this.id = id;
  }

  add(item: T, ...quantities: number[]): void;
  add(item: T, quantity?: number): void;
  add(item: T, ...rest: any[]): void {
    this.items.push(item);
  }

  get total(): Money { return sum(this.items); }
  get name(): string { return this.label; }
  set name(value: string) { this.label = value; }

  abstract validate(): boolean;

  protected static create<K extends Order>(this: void, data: Partial<K> = {}): K | undefined { return undefined; }

  async load(): Promise<void> {}

  *[Symbol.iterator]() { yield* this.items; }

  isItem(x: unknown): x is T { return true; }
}

export interface Payable extends Identified, Timestamped {
  readonly total: Money;
  note?: string;
  pay(amount: Money, method?: PaymentMethod): Promise<boolean>;
  (event: string): void;
  new (id: number): Payable;
}

export enum OrderStatus { Open = 'open', Paid = 'paid', Shipped = 'shipped' }

export const enum Flag { A, B }

export type Money = { cents: number };

export namespace Shop.Util {
  export class Helper {
    static of(): Helper { return new Helper(); }
  }
}

function local() {
  class Hidden {}
  return Hidden;
}

export class OrderItem { quantity = 1 }
export class Customer { name = '' }
export class BaseEntity {}
