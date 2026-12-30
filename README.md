# SmartStock – Supplier and Shop Owner: Inventory, Reorder and Payment

React.js + Django REST Framework + MySQL.
Final scope (after the external examiner and mentor feedback): the **Supplier ↔ Shopkeeper flow with a Payment module**.
Customer, worker, delivery, invoice and chatbot parts are **out of scope** and are not in this code.

## The flow
```
Stock falls to the minimum -> LOW STOCK alert -> a DRAFT reorder request is created automatically
Owner: reviews the draft, chooses the supplier and CONFIRMS -> only now the supplier sees the request
Supplier: Accept (quotes a rate) / Reject -> Dispatch -> Deliver (enters the supplied quantity)
Owner: enters the quantity actually RECEIVED -> stock increases (new bag) + stock transaction
System: bill = received quantity x supplier rate
Owner: pays the supplier (cash / UPI / bank transfer / cheque, part payments allowed)
       -> every payment stores balance_remaining -> payment status UNPAID / PARTIAL / PAID
Supplier: confirms the payment was received
```
Rules: the supplier never changes shop stock · stock rises only after the owner confirms receipt · the bill uses the *received* quantity ·
a payment cannot exceed the balance due · non-cash payments need a reference number · stock can never be negative ·
every stock change is written to the stock ledger and is never deleted · products are deactivated, never deleted ·
one shop owner cannot see another owner's data · a supplier sees only requests for its own products.

## Database: exactly 7 tables 
```
SHOP_OWNER 1--N PRODUCT (SELLS)            SUPPLIER 1--N PRODUCT (SUPPLIES)
PRODUCT    1--N BAG (STORED_IN)            BAG 1--N STOCK_TRANSACTION (RECORDS)
PRODUCT    1--N REORDER_REQUEST (RECEIVES) REORDER_REQUEST 1--N SUPPLIER_PAYMENT (HAS)
```
7 tables and 6 relationships form a tree: no loop and no ternary relationship. Units, payment methods and statuses are fixed lists in the code,
and a product's category is a text column (the owner can type a new one with the "Others" option).
Calculated, not stored: product total stock, request bill amount and payment status.

| Table | Columns |
|---|---|
| shop_owner | id, owner_name, email (unique), phone, password (hash), shop_name, shop_address, city |
| supplier | id, company_name, contact_person, email (unique), phone, address, password (hash) |
| product | id, owner, supplier, product_name, category, selling_price, cost_price, unit, min_stock, reorder_qty, is_active |
| bag | id, product, bag_code, initial_qty, current_qty, status (unique product+bag_code) |
| reorder_request | id, product, request_date, status, requested_qty, supplied_qty, received_qty, unit_rate |
| supplier_payment | id, request, payment_date, payment_method, amount_paid, reference_no, balance_remaining, supplier_confirmed |
| stock_transaction | id, bag, txn_date, txn_type, quantity, qty_before, qty_after, remarks |

Table names in MySQL are prefixed `core_`. Alerts are built from live data; "mark as read" is remembered in the browser.

## Run it (Windows, fresh start)
1. In MySQL create an empty database: `CREATE DATABASE smartstock_final CHARACTER SET utf8mb4;`
2. In this folder: `python -m venv venv`, then `venv\Scripts\activate`, then `pip install -r requirements.txt`
3. `copy .env.example .env` and edit `.env`: set `DJANGO_SECRET_KEY` (any long text) and `DB_PASSWORD` (your MySQL password).
4. Backend (terminal 1):
```
cd backend
## Copy-Item ..\.env.example ..\.env
python manage.py makemigrations core
python manage.py migrate
python manage.py load_demo
python manage.py runserver
```
5. Frontend (terminal 2): `cd frontend`, `copy .env.example .env`, `npm install`, `npm run dev`
6. Open http://localhost:5173

Next time only run `runserver` and `npm run dev`.
To start again from zero: drop and re-create the database, delete `backend\core\migrations`, then repeat step 4.

## Demo logins (password for all: `Demo@12345`)
| Role | Email |
|---|---|
| Shop owner, Smart Mart | owner1@demo.com |
| Shop owner, Shree Ganesh General Store | owner2@demo.com |
| Supplier, ABC Wholesale | supplier1@demo.com |
| Supplier, PQR Distributors | supplier2@demo.com |
| Supplier, Maharashtra Grocery Suppliers | supplier3@demo.com |

Demo data already contains: Rice (received, part-paid in cash, supplier confirmed), Wheat (received 38 of 40, paid in full by UPI),
Dal (delivered, waiting for the owner to confirm receipt), Sugar and Salt (below minimum, so a DRAFT request was created automatically and waits for the owner to confirm and send it).

## Quick demo script
1. Owner `owner1` > Reorders: click **Confirm received** on the Dal request (stock goes up, bill appears).
2. Click **Pay supplier**, pay part of the bill; the Payments tab shows **balance remaining**.
3. Supplier `supplier3@demo.com` > Payments: click **Confirm received**.
4. Owner > Reorders: the Sugar draft was created automatically. Click **Confirm & send**, choose the supplier and confirm.
5. Supplier `supplier1` (or the one you chose) > Requests: the request is now visible. **Accept** (enter a rate), **Mark dispatched**, **Mark delivered** (enter the supplied quantity).
6. Owner > Stock > **Adjust stock**: reduce another product below its minimum; a new draft appears on the Reorders screen.
7. Owner > Alerts: use **Mark as read**. Owner > Reports: choose **Between dates** and download the CSV.

## API (all under /api/)
`auth/register/owner|supplier` · `auth/login` · `auth/me` · `categories` · `suppliers` · `products` · `bags` · `stock/adjust` · `stock-history` ·
`reorders` (+ `/confirm`, `/cancel`, `/receive`, `/pay`, `/accept|reject|dispatch|deliver`) · `restocked` · `payments` (+ `/summary`, `/<id>/confirm`) · `alerts` ·
`reports/dashboard?start=&end=&group=day|week|month` · `reports/stock|movement|requests|payments` (add `?start=&end=&format=csv`) — full list in docs/API_DOCUMENTATION.md · `search`

## Frontend demo mode (no backend needed)
In `frontend/.env` set `VITE_DEMO_MODE=true` and run `npm run dev`: the screens run on sample data kept in the browser (src/mock/mockApi.js), following the same rules and messages as the backend. Set it back to `false` to use the Django backend.

## Security
PBKDF2 password hashing · JWT login · role permissions on every endpoint (owner / supplier) · data filtered by the logged-in owner or supplier ·
input validation · secrets in `.env` · Django ORM only (no raw SQL) · every important change inside a database transaction.
