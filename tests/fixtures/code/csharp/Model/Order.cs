#nullable enable
using System;
using System.Collections.Generic;

namespace Shop.Model
{
    /// <summary>An order.</summary>
    [Serializable]
    public partial class Order : BaseEntity, IPayable, IComparable<Order>
    {
        public const int MaxItems = 100;
        private static int count;
        private readonly long id;
        private List<OrderItem> items = new List<OrderItem>();
        private Dictionary<string, List<int>> index = new Dictionary<string, List<int>>();
        public string Note { get; set; } = $"say {"hi"} {{ not a brace }}";
        public string Path { get; } = @"C:\temp\{x}";
        public Customer? Customer { get; private set; }
        public Money Total => Sum(items);
        internal OrderStatus Status { get; init; }
        protected internal int Weight { get { return 1; } set { } }
        public event EventHandler? Changed;
        public OrderItem this[int i] => items[i];

#if DEBUG
        private string debug = "}";
#endif

        public Order(long id, Customer? customer) : base(id)
        {
            this.id = id;
            Customer = customer;
        }

        static Order() { count = 0; }

        ~Order() { }

        public void Add(OrderItem item, params int[] quantities)
        {
            if (items.Count >= MaxItems) { throw new InvalidOperationException("full }"); }
            items.Add(item);
        }

        public bool TryGet(int index, out OrderItem? item, ref int hits) { item = null; return false; }

        public T Max<T>(IEnumerable<T> values) where T : IComparable<T> => default!;

        public static Order operator +(Order a, OrderItem b) => a;

        public static implicit operator long(Order o) => o.id;

        int IComparable<Order>.CompareTo(Order? other) => 0;

        public abstract class Builder<TB> where TB : Builder<TB>
        {
            protected string name = "";

            public abstract TB Self();
        }

        public enum Priority { Low, High = 2 }

        public delegate void Handler(Order order);
    }

    public interface IPayable
    {
        Money Total { get; }

        bool IsFree();
    }

    public readonly struct Money : IComparable<Money>
    {
        public long Cents { get; }
        public string Currency { get; }

        public Money(long cents, string currency) { Cents = cents; Currency = currency; }

        public int CompareTo(Money other) => 0;
    }

    public record Customer(string Name, string? Email);

    public static class Extensions
    {
        public static bool IsEmpty(this Order order) => true;
    }

    public abstract class BaseEntity
    {
        protected BaseEntity(long id) { }
    }

    public class OrderItem
    {
        private int quantity;
    }
}
