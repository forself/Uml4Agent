import { Order } from './order';

export default class extends Order {
  validate(): boolean { return true; }
}
