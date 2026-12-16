namespace Shop.Model;

public partial class Order
{
    private string? reason;

    public void Cancel(string reason)
    {
        this.reason = reason;
    }
}

public enum OrderStatus
{
    Open,
    Paid,
    Shipped
}
