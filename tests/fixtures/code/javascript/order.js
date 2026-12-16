#!/usr/bin/env node
import { Base } from './Base.js';

/**
 * An order.
 * @implements {Payable}
 * @template T
 */
export class Order extends Base {
  /** @type {number} */
  static count = 0;
  /** @type {OrderItem[]} */
  #items = [];
  /** @type {?Customer} */
  customer = null;
  note = 'say "hi" { not a brace }';
  pattern = /[{}]+/g;

  /**
   * @param {number} id
   * @param {Customer} [customer]
   */
  constructor(id, customer) {
    super();
    /** @type {number} */
    this.id = id;
    this.customer = customer;
    this.createdAt = new Date();
    if (id == 0) { this.empty = true; }
  }

  /**
   * @param {OrderItem} item
   * @param {number} [qty=1]
   * @returns {void}
   */
  add(item, qty = 1) { this.#items.push(item); }

  /** @returns {Money} */
  get total() { return sum(this.#items); }

  /**
   * @abstract
   * @protected
   * @returns {boolean}
   */
  validate() { throw new Error('abstract'); }

  static #make() { return new Order(1); }
}

/** @interface */
export class Payable {
  /** @returns {Money} */
  total() { throw new Error('Not implemented'); }
}

export const OrderStatus = Object.freeze({ OPEN: 'OPEN', PAID: 'PAID' });

export const config = Object.freeze({ url: makeUrl() });

const Local = class Named {};

export class OrderItem {}

export class Customer {}
