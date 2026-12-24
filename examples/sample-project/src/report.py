"""Small Python module so the demo graph spans two languages."""


def format_total(cents):
    return f"${cents / 100:.2f}"


def build_report(order):
    return {"id": order["id"], "total": format_total(order["total"])}
