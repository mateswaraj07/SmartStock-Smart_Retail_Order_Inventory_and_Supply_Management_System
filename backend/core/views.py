"""REST API. Views stay thin: the business rules live in services.py."""
import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django.contrib.auth.hashers import check_password, make_password
from django.db.models import Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from . import services
from .auth import make_token
from .models import Bag, Product, ReorderRequest, ShopOwner, StockTransaction, Supplier, SupplierPayment
from .permissions import IsOwner, IsSupplier
from .serializers import BagSerializer, PaymentSerializer, ProductSerializer, RequestSerializer, TxnSerializer


# ---------------------------------------------------------------- login / registration
def _profile(role, o):
    if role == "OWNER":
        return {"role": role, "id": o.id, "name": o.owner_name, "email": o.email, "phone": o.phone,
                "shop_name": o.shop_name, "shop_address": o.shop_address, "city": o.city}
    return {"role": role, "id": o.id, "name": o.company_name, "email": o.email, "phone": o.phone,
            "contact_person": o.contact_person, "address": o.address}


def password_ok(pw):
    """At least 8 characters with an upper case letter, a lower case letter, a digit and a symbol."""
    return bool(len(pw) >= 8 and re.search(r"[A-Z]", pw) and re.search(r"[a-z]", pw) and re.search(r"\d", pw) and re.search(r"[^A-Za-z0-9]", pw))


def _check_new_account(d):
    email = (d.get("email") or "").strip().lower()
    if not email or "@" not in email:
        raise ValidationError({"email": "Enter a valid email."})
    if ShopOwner.objects.filter(email=email).exists() or Supplier.objects.filter(email=email).exists():
        raise ValidationError({"email": "This email is already registered."})
    pw = d.get("password") or ""
    if not password_ok(pw):
        raise ValidationError({"password": "Use at least 8 characters with upper and lower case letters, digits and symbols."})
    phone = d.get("phone") or ""
    if phone and not phone.replace("+", "").isdigit():
        raise ValidationError({"phone": "Digits only."})
    return email, make_password(pw)


@api_view(["POST"])
@permission_classes([AllowAny])
def register_owner(request):
    d = request.data
    email, pw = _check_new_account(d)
    if not d.get("owner_name") or not d.get("shop_name") or not d.get("shop_address"):
        raise ValidationError("Owner name, shop name and shop address are required.")
    o = ShopOwner.objects.create(owner_name=d["owner_name"], email=email, password=pw, phone=d.get("phone", ""),
                                 shop_name=d["shop_name"], shop_address=d["shop_address"], city=d.get("city", ""))
    return Response(_profile("OWNER", o), status=201)


@api_view(["POST"])
@permission_classes([AllowAny])
def register_supplier(request):
    d = request.data
    email, pw = _check_new_account(d)
    if not d.get("company_name"):
        raise ValidationError("Company name is required.")
    s = Supplier.objects.create(company_name=d["company_name"], email=email, password=pw, phone=d.get("phone", ""),
                                contact_person=d.get("contact_person", ""), address=d.get("address", ""))
    return Response(_profile("SUPPLIER", s), status=201)


@api_view(["POST"])
@permission_classes([AllowAny])
def login(request):
    role = request.data.get("role")
    model = {"OWNER": ShopOwner, "SUPPLIER": Supplier}.get(role)
    email = (request.data.get("email") or "").strip().lower()
    obj = model.objects.filter(email=email).first() if model else None
    if obj is None or not check_password(request.data.get("password") or "", obj.password):
        return Response({"detail": "Invalid email, password or role."}, status=401)
    return Response({"token": make_token(role, obj), "user": _profile(role, obj)})


@api_view(["GET"])
def me(request):
    return Response(_profile(request.user.role, request.user.obj))


# ---------------------------------------------------------------- lists for the dropdowns
@api_view(["GET"])
@permission_classes([IsOwner])
def categories(request):
    """Default categories plus every category this owner has already used (typed through "Others")."""
    used = set(request.user.obj.products.exclude(category="").values_list("category", flat=True))
    return Response(sorted(set(services.DEFAULT_CATEGORIES) | used, key=str.lower))
@api_view(["GET"])
@permission_classes([IsOwner])
def supplier_list(request):
    return Response([{"id": s.id, "company_name": s.company_name} for s in Supplier.objects.order_by("company_name")])


# ---------------------------------------------------------------- products and stock (owner)
class ProductViewSet(viewsets.ModelViewSet):
    permission_classes = [IsOwner]
    serializer_class = ProductSerializer

    def get_queryset(self):
        qs = Product.objects.filter(owner=self.request.user.obj).select_related("supplier")
        q = self.request.GET.get("search")
        if q:
            qs = qs.filter(Q(product_name__icontains=q) | Q(bags__bag_code__icontains=q)).distinct()
        return qs.order_by("product_name")

    def perform_create(self, ser):
        owner = self.request.user.obj
        if Product.objects.filter(owner=owner, product_name__iexact=ser.validated_data["product_name"]).exists():
            raise ValidationError({"product_name": "You already have a product with this name."})
        ser.save(owner=owner)

    def destroy(self, request, *args, **kwargs):
        p = self.get_object()  # history is kept: only deactivate
        p.is_active = False
        p.save()
        return Response({"detail": "Product deactivated."})


@api_view(["GET", "POST"])
@permission_classes([IsOwner])
def bags(request):
    owner = request.user.obj
    if request.method == "POST":  # opening stock = a new bag, logged in the ledger
        p = get_object_or_404(Product, pk=request.data.get("product"), owner=owner)
        bag = services.add_bag(p, request.data.get("quantity"), "STOCK_ADJUSTMENT", "Opening stock")
        return Response(BagSerializer(bag).data, status=201)
    qs = Bag.objects.filter(product__owner=owner).select_related("product").order_by("product__product_name", "id")
    if request.GET.get("status"):
        qs = qs.filter(status=request.GET["status"])
    return Response(BagSerializer(qs, many=True).data)


@api_view(["POST"])
@permission_classes([IsOwner])
def stock_adjust(request):
    p = get_object_or_404(Product, pk=request.data.get("product"), owner=request.user.obj)
    services.adjust_stock(p, request.data.get("quantity"), request.data.get("reason", "OTHER"), request.data.get("remarks"))
    return Response({"detail": "Stock adjusted."})


@api_view(["GET"])
@permission_classes([IsOwner])
def stock_history(request):
    qs = StockTransaction.objects.filter(bag__product__owner=request.user.obj).select_related("bag__product")
    if request.GET.get("product"):
        qs = qs.filter(bag__product_id=request.GET["product"])
    if request.GET.get("type"):
        qs = qs.filter(txn_type=request.GET["type"])
    return Response(TxnSerializer(qs[:300], many=True).data)


# ---------------------------------------------------------------- reorder requests (owner and supplier)
def _requests_for(user):
    if user.role == "OWNER":
        return ReorderRequest.objects.filter(product__owner=user.obj)
    # a supplier sees a request only after the owner has confirmed and sent it (never drafts or cancelled ones)
    return ReorderRequest.objects.filter(product__supplier=user.obj, status__in=services.SUPPLIER_VISIBLE)


@api_view(["GET", "POST"])
def reorders(request):
    user = request.user
    if request.method == "POST":
        if user.role != "OWNER":
            raise PermissionDenied()
        p = get_object_or_404(Product, pk=request.data.get("product"), owner=user.obj)
        r = services.create_reorder(p, request.data.get("quantity") or p.reorder_qty)
        return Response(RequestSerializer(r).data, status=201)
    qs = _requests_for(user).select_related("product__owner", "product__supplier")
    if request.GET.get("status"):
        qs = qs.filter(status=request.GET["status"])
    q = request.GET.get("search")
    if q:
        digits = re.sub(r"\D", "", q)
        cond = Q(product__product_name__icontains=q) | Q(product__owner__shop_name__icontains=q)
        if digits:
            cond |= Q(id=int(digits))
        qs = qs.filter(cond)
    return Response(RequestSerializer(qs.order_by("-id"), many=True).data)


@api_view(["POST"])
@permission_classes([IsOwner])
def reorder_confirm(request, pk):
    """The owner confirms an automatically created draft and chooses the supplier it is sent to."""
    req = get_object_or_404(ReorderRequest, pk=pk, product__owner=request.user.obj)
    services.confirm_request(req, request.data.get("supplier"), request.data.get("quantity"))
    req.refresh_from_db()
    return Response(RequestSerializer(req).data)


@api_view(["POST"])
@permission_classes([IsOwner])
def reorder_cancel(request, pk):
    req = get_object_or_404(ReorderRequest, pk=pk, product__owner=request.user.obj)
    services.cancel_request(req)
    return Response({"detail": "Draft cancelled."})


@api_view(["POST"])
@permission_classes([IsSupplier])
def reorder_supplier_action(request, pk, action):
    req = get_object_or_404(ReorderRequest, pk=pk, product__supplier=request.user.obj)
    services.supplier_action(req, action, request.data.get("supplied_qty"), request.data.get("unit_rate"))
    return Response({"detail": f"Request {action} done."})


@api_view(["POST"])
@permission_classes([IsOwner])
def reorder_receive(request, pk):
    req = get_object_or_404(ReorderRequest, pk=pk, product__owner=request.user.obj)
    services.receive_request(req, request.data.get("received_qty"))
    return Response({"detail": "Stock received and added."})


@api_view(["GET"])
@permission_classes([IsOwner])
def restocked(request):
    """Restocked Items: received requests with the stock before and after."""
    out = []
    for r in _requests_for(request.user).filter(status="RECEIVED").select_related("product__supplier", "product__owner").order_by("-id"):
        t = StockTransaction.objects.filter(txn_type="STOCK_RECEIVED", remarks=r.request_no, bag__product=r.product).first()
        d = RequestSerializer(r).data
        d.update({"qty_before": t.qty_before if t else None, "qty_after": t.qty_after if t else None, "received_on": t.txn_date if t else None})
        out.append(d)
    return Response(out)


# ---------------------------------------------------------------- supplier payments
@api_view(["POST"])
@permission_classes([IsOwner])
def reorder_pay(request, pk):
    req = get_object_or_404(ReorderRequest, pk=pk, product__owner=request.user.obj)
    pay = services.pay_supplier(req, request.data.get("amount"), request.data.get("payment_method", "CASH"), request.data.get("reference_no", ""))
    return Response(PaymentSerializer(pay).data, status=201)


def _payments_for(user):
    if user.role == "OWNER":
        return SupplierPayment.objects.filter(request__product__owner=user.obj)
    return SupplierPayment.objects.filter(request__product__supplier=user.obj)


@api_view(["GET"])
def payments(request):
    qs = _payments_for(request.user).select_related("request__product__owner", "request__product__supplier")
    return Response(PaymentSerializer(qs, many=True).data)


@api_view(["POST"])
@permission_classes([IsSupplier])
def payment_confirm(request, pk):
    pay = get_object_or_404(SupplierPayment, pk=pk, request__product__supplier=request.user.obj)
    services.confirm_payment(pay)
    return Response({"detail": "Payment confirmed."})


@api_view(["GET"])
def payments_summary(request):
    """Owner: what the shop owes each supplier. Supplier: what each shop owes."""
    user = request.user
    key = "product__supplier__company_name" if user.role == "OWNER" else "product__owner__shop_name"
    rows, billed, paid = [], Decimal(0), Decimal(0)
    per = defaultdict(lambda: [Decimal(0), Decimal(0)])
    for r in _requests_for(user).filter(status="RECEIVED").select_related("product__owner", "product__supplier"):
        if r.bill_amount <= 0:
            continue
        name = r.product.supplier.company_name if user.role == "OWNER" else r.product.owner.shop_name
        per[name][0] += r.bill_amount
        per[name][1] += r.amount_paid
        billed += r.bill_amount
        paid += r.amount_paid
    for name, (b, p) in per.items():
        rows.append({"name": name, "billed": b, "paid": p, "due": b - p})
    return Response({"billed": billed, "paid": paid, "due": billed - paid,
                     "unconfirmed": _payments_for(user).filter(supplier_confirmed=False).count(), "by_party": rows})


# ---------------------------------------------------------------- alerts, dashboard, reports, search
@api_view(["GET"])
def alerts(request):
    user = request.user
    items = services.owner_alerts(user.obj) if user.role == "OWNER" else services.supplier_alerts(user.obj)
    return Response({"count": len(items), "results": items})


def _local_date(dt):
    return timezone.localtime(dt).date()


def _bucket(d, group):
    """Start date of the day / week (Monday) / month that the date d belongs to."""
    if group == "week":
        return d - timedelta(days=d.weekday())
    if group == "month":
        return d.replace(day=1)
    return d


@api_view(["GET"])
@permission_classes([IsOwner])
def dashboard(request):
    """Owner dashboard. Query: ?start=YYYY-MM-DD&end=YYYY-MM-DD&group=day|week|month
    (old style ?days=7 or ?days=30 still works)."""
    owner = request.user.obj
    group = request.GET.get("group") if request.GET.get("group") in ("day", "week", "month") else "day"
    try:
        end = date.fromisoformat(request.GET["end"]) if request.GET.get("end") else timezone.localdate()
        if request.GET.get("start"):
            start = date.fromisoformat(request.GET["start"])
        else:
            start = end - timedelta(days={"7": 6, "30": 29}.get(request.GET.get("days"), 29))
    except ValueError:
        raise ValidationError("Dates must be in the format YYYY-MM-DD.")
    if start > end:
        raise ValidationError("From date must be on or before To date.")
    if (end - start).days > 365:
        raise ValidationError("Choose a period of 366 days or less.")

    prods = list(owner.products.filter(is_active=True))
    low = [p for p in prods if services.stock_level(p) != "OK"]
    reqs = list(ReorderRequest.objects.filter(product__owner=owner).select_related("product__supplier"))
    received = [r for r in reqs if r.status == "RECEIVED" and r.bill_amount > 0]
    billed = sum((r.bill_amount for r in received), Decimal(0))
    paid = sum((r.amount_paid for r in received), Decimal(0))

    # one bucket per day / week / month inside the chosen range, in date order
    order, seen, d = [], set(), start
    while d <= end:
        b = _bucket(d, group)
        if b not in seen:
            seen.add(b)
            order.append(b)
        d += timedelta(days=1)
    acc = {b: {"received_qty": Decimal(0), "billed": Decimal(0), "paid": Decimal(0)} for b in order}
    req_by_no = {r.request_no: r for r in reqs}
    for t in StockTransaction.objects.filter(bag__product__owner=owner, txn_type="STOCK_RECEIVED"):
        day = _local_date(t.txn_date)
        if start <= day <= end:
            a = acc[_bucket(day, group)]
            a["received_qty"] += t.quantity
            rq = req_by_no.get(t.remarks)          # the transaction remark holds the request number
            if rq:
                a["billed"] += rq.bill_amount
    for p in SupplierPayment.objects.filter(request__product__owner=owner):
        day = _local_date(p.payment_date)
        if start <= day <= end:
            acc[_bucket(day, group)]["paid"] += p.amount_paid
    label = (lambda b: b.strftime("%b %Y")) if group == "month" else (lambda b: b.strftime("%d %b"))
    series = [{"date": label(b), **acc[b]} for b in order]

    per = defaultdict(lambda: [Decimal(0), Decimal(0)])
    for r in received:
        per[r.product.supplier.company_name][0] += r.bill_amount
        per[r.product.supplier.company_name][1] += r.amount_paid
    return Response({
        "range": {"start": start, "end": end, "group": group},
        "cards": {"total_products": len(prods), "low_stock": len(low), "open_requests": sum(1 for r in reqs if r.status in services.OPEN and r.status != "DRAFT"), "drafts": sum(1 for r in reqs if r.status == "DRAFT"),
                  "awaiting_receipt": sum(1 for r in reqs if r.status == "DELIVERED"), "billed": billed, "paid": paid, "due": billed - paid},
        "series": series,
        "suppliers": [{"name": n, "billed": b, "paid": p} for n, (b, p) in per.items()],
        "low_stock_products": [{"id": p.id, "name": p.product_name, "stock": services.total_stock(p), "min": p.min_stock, "unit": p.unit,
                                "level": services.stock_level(p)} for p in low]})


def _parse_range(request):
    """Optional ?start=YYYY-MM-DD&end=YYYY-MM-DD for the reports."""
    try:
        s = date.fromisoformat(request.GET["start"]) if request.GET.get("start") else None
        e = date.fromisoformat(request.GET["end"]) if request.GET.get("end") else None
    except ValueError:
        raise ValidationError("Dates must be in the format YYYY-MM-DD.")
    if s and e and s > e:
        raise ValidationError("From date must be on or before To date.")
    return s, e


def _in_range(dt, s, e):
    d = _local_date(dt)
    return (s is None or d >= s) and (e is None or d <= e)


def _report_rows(kind, user, s=None, e=None):
    """The stock report is a snapshot of today; the other three are filtered by date."""
    if kind == "stock":
        rows = []
        for p in user.obj.products.all():
            act = p.bags.filter(status="ACTIVE").first()
            rows.append([p.product_name, p.category, services.total_stock(p), p.unit, p.min_stock,
                         services.stock_level(p), act.bag_code if act else "", p.bags.filter(status="EMPTY").count(),
                         p.supplier.company_name if p.supplier else ""])
        return ["Product", "Category", "Stock", "Unit", "Minimum", "Level", "Active bag", "Empty bags", "Supplier"], rows
    if kind == "movement":
        qs = StockTransaction.objects.filter(bag__product__owner=user.obj).select_related("bag__product")
        return ["Date", "Product", "Bag", "Type", "Quantity", "Before", "After", "Remarks"], [
            [timezone.localtime(t.txn_date).strftime("%Y-%m-%d %H:%M"), t.bag.product.product_name, t.bag.bag_code, t.txn_type,
             t.quantity, t.qty_before, t.qty_after, t.remarks] for t in qs if _in_range(t.txn_date, s, e)]
    if kind == "requests":
        qs = _requests_for(user).select_related("product__supplier", "product__owner")
        return ["Request", "Date", "Product", "Supplier", "Requested", "Supplied", "Received", "Rate", "Bill", "Paid", "Due", "Status", "Payment"], [
            [r.request_no, timezone.localtime(r.request_date).strftime("%Y-%m-%d"), r.product.product_name,
             r.product.supplier.company_name if r.product.supplier else "", r.requested_qty, r.supplied_qty, r.received_qty, r.unit_rate,
             r.bill_amount, r.amount_paid, r.due_amount, r.status, r.payment_status] for r in qs if _in_range(r.request_date, s, e)]
    if kind == "payments":
        qs = _payments_for(user).select_related("request__product__supplier")
        return ["Payment", "Date", "Supplier", "Request", "Product", "Amount", "Method", "Reference", "Balance after", "Supplier confirmed"], [
            [p.payment_no, timezone.localtime(p.payment_date).strftime("%Y-%m-%d"), p.request.product.supplier.company_name,
             p.request.request_no, p.request.product.product_name, p.amount_paid, p.payment_method, p.reference_no,
             p.balance_remaining, "Yes" if p.supplier_confirmed else "No"] for p in qs if _in_range(p.payment_date, s, e)]
    raise ValidationError("Unknown report.")


@api_view(["GET"])
@permission_classes([IsOwner])
def report(request, kind):
    s, e = _parse_range(request)
    headers, rows = _report_rows(kind, request.user, s, e)
    if request.GET.get("format") == "csv":
        import csv
        from django.http import HttpResponse
        resp = HttpResponse(content_type="text/csv")
        resp["Content-Disposition"] = f'attachment; filename="{kind}-report.csv"'
        w = csv.writer(resp)
        w.writerow(headers)
        w.writerows(rows)
        return resp
    return Response({"headers": headers, "rows": rows})


@api_view(["GET"])
def search(request):
    q, user = (request.GET.get("q") or "").strip(), request.user
    if len(q) < 2:
        return Response({})
    reqs = _requests_for(user).filter(Q(product__product_name__icontains=q) | Q(product__owner__shop_name__icontains=q))
    digits = re.sub(r"\D", "", q)
    if digits:
        reqs = _requests_for(user).filter(Q(id=int(digits)) | Q(product__product_name__icontains=q))
    out = {"Requests": [f"{r.request_no} · {r.product.product_name} · {r.status}" for r in reqs.select_related("product")[:8]]}
    if user.role == "OWNER":
        o = user.obj
        out["Products"] = [p.product_name for p in o.products.filter(product_name__icontains=q)[:8]]
        out["Bags"] = [f"{b.bag_code} · {b.status} · {b.current_qty}" for b in Bag.objects.filter(product__owner=o, bag_code__icontains=q)[:8]]
        out["Suppliers"] = [s.company_name for s in Supplier.objects.filter(company_name__icontains=q)[:8]]
    return Response(out)
