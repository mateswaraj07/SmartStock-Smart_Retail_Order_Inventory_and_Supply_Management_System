# SmartStock – Supplier and Shop Owner: Inventory, Reorder and Payment
React.js + Django REST Framework + MySQL.
Final scope (after the external examiner and mentor feedback): the **Supplier ↔ Shopkeeper flow with a Payment module**.
Customer, worker, delivery, invoice and chatbot parts are **out of scope** and are not in this code.
## The flow
```
Stock falls to the minimum -> LOW STOCK alert -> reorder request created automatically (or the owner creates one)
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

## Run it (Windows, fresh start)
1. In MySQL create an empty database: `CREATE DATABASE smartstock_final CHARACTER SET utf8mb4;`
2. In this folder: `python -m venv venv`, then `venv\Scripts\activate`, then `pip install -r requirements.txt`
3. `copy .env.example .env` and edit `.env`: set `DJANGO_SECRET_KEY` (any long text) and `DB_PASSWORD` (your MySQL password).
4. Backend (terminal 1):
```
cd backend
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
Dal (delivered, waiting for the owner to confirm receipt), Sugar and Salt (below minimum, so a request was created automatically).

## Quick demo script
1. Owner `owner1` > Reorders: click **Confirm received** on the Dal request (stock goes up, bill appears).
2. Click **Pay supplier**, pay part of the bill; the Payments tab shows **balance remaining**.
3. Supplier `supplier3@demo.com` > Payments: click **Confirm received**.
4. Owner > Stock > **Adjust stock**: reduce a product below its minimum; a reorder request is created automatically.
5. Supplier `supplier1` > Requests: **Accept** (enter a rate), **Mark dispatched**, **Mark delivered** (enter the supplied quantity).

## API (all under /api/)
`auth/register/owner|supplier` · `auth/login` · `auth/me` · `masters` · `suppliers` · `products` · `bags` · `stock/adjust` · `stock-history` ·
`reorders` (+ `/receive`, `/pay`, `/accept|reject|dispatch|deliver`) · `restocked` · `payments` (+ `/summary`, `/<id>/confirm`) · `alerts` ·
`reports/dashboard` · `reports/stock|movement|requests|payments` (add `?format=csv`) · `search`

## Security
PBKDF2 password hashing · JWT login · role permissions on every endpoint (owner / supplier) · data filtered by the logged-in owner or supplier ·
input validation · secrets in `.env` · Django ORM only (no raw SQL) · every important change inside a database transaction.