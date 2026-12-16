package com.example.shop;

public interface Payable {
    int RETRIES = 3;

    Money total();

    default boolean isFree() { return total().isZero(); }

    static Payable none() { return () -> Money.ZERO; }
}

record Money(long cents, String currency) implements Comparable<Money> {
    public static final Money ZERO = new Money(0, "USD");

    Money {
        if (cents < 0) throw new IllegalArgumentException();
    }

    public Money add(Money other) { return new Money(cents + other.cents, currency); }

    public int compareTo(Money other) { return Long.compare(cents, other.cents); }
}

enum OrderStatus {
    OPEN, PAID, @Deprecated SHIPPED;

    public boolean isFinal() { return this == SHIPPED; }
}

@interface Audited {
    String value() default "";
}

abstract class BaseEntity {
    protected long version;
}

class OrderItem {
    private int quantity;

    Money price() { return Money.ZERO; }
}

class Customer {
    private String name;
    private java.util.Optional<String> email;
}
