/*
 * Licence header: not attached to any declaration.
 */
package com.example.shop;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * An order placed by a customer.
 */
@Entity
@Table(name = "orders")
public class Order extends BaseEntity implements Payable, Comparable<Order> {
    public static final int MAX_ITEMS = 100;
    private static int count = 0, created;
    private final long id;
    private String note = "say \"hi\" { not a brace }"; // trailing } comment
    private List<OrderItem> items = new ArrayList<>();
    private Map<String, List<Integer>> index = new HashMap<String, List<Integer>>();
    protected Customer customer;
    OrderStatus status = OrderStatus.OPEN;
    private char brace = '{';
    private String block = """
        text block with } and "quotes"
        """;

    static {
        count = 0;
    }

    public Order(long id, Customer customer) {
        this.id = id;
        this.customer = customer;
    }

    /** Adds an item. */
    public void add(final OrderItem item, int... quantities) throws IllegalStateException {
        if (items.size() >= MAX_ITEMS) { throw new IllegalStateException("full }"); }
        items.add(item);
    }

    @Override
    public Money total() {
        return items.stream().map(i -> i.price()).reduce(Money.ZERO, Money::add);
    }

    public <T extends Comparable<T>> T max(List<? extends T> values) { return null; }

    protected abstract static class Builder<B extends Builder<B>> {
        private String name;

        abstract B self();
    }

    public enum Priority {
        LOW,
        HIGH("h") {
            @Override int weight() { return 2; }
        };

        private String code;

        Priority() { }

        Priority(String code) { this.code = code; }

        int weight() { return 1; }
    }

    @Override
    public int compareTo(Order other) { return Long.compare(id, other.id); }
}
