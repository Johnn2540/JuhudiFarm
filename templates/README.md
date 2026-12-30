# Message templates (Handlebars)

Every SMS, email, WhatsApp order message and the printable invoice comes from these files.
Edit the wording here — no code changes needed. Restart the server after editing.

| File | Sent when | Available values |
|---|---|---|
| `sms/otp.hbs` | Customer signs in | `business`, `code` |
| `sms/order-received.hbs` | Customer placed an order | `business`, `order`, `plan` |
| `sms/order-alert.hbs` | Staff: new order | `order`, `items`, `plan` |
| `sms/status/<status>.hbs` | Staff changed an order status (confirmed, awaiting_payment, paid, dispatched, ready_for_pickup, cancelled) | `business`, `order`, `callPhone` |
| `sms/installment-reminder.hbs` | Day before a Lipa Mdogo Mdogo payment | `business`, `ref`, `dueKes`, `dueDate`, `callPhone` |
| `sms/payment-received.hbs` / `sms/payment-alert.hbs` | M-Pesa payment confirmed (only if M-Pesa is enabled) | `business`, `order`, `receipt`, `amountKes` |
| `sms/callback-alert.hbs` | Staff: customer asked for a call back | `name`, `phone`, `productName`, `message` |
| `email/new-order-subject.hbs` + `email/new-order.hbs` | Staff email: new order | `order`, `items`, `plan`, `adminUrl` |
| `whatsapp/order.hbs` | Text the customer sends with "Order via WhatsApp" | `business`, `order`, `items`, `plan` |
| `whatsapp/invoice.hbs` | Admin → order → Send invoice on WhatsApp | `business`, `callPhone`, `order`, `paidKes`, `balanceKes`, `dueNowKes`, `invoiceUrl` |
| `print/invoice.html.hbs` | Admin → order → Print invoice, and the customer's invoice link | `business`, `contact`, `location`, `order`, `items`, `plan`, `payments`, `paidKes`, `balanceKes`, `deposit` (deposit first, balance on delivery: `amountKes`, `dueKes`, `afterKes`) |

`order` has: `ref`, `customerName`, `customerPhone`, `fulfilment` ("delivery"/"pickup"), `county`, `town`, `notes`,
`subtotalKes`, `deliveryFeeKes`, `totalKes`, `paymentPlan`, `planCount`, `planFrequency`, `planDepositPercent`, `createdAt`.
`plan` (Lipa Mdogo Mdogo only) has `schedule` (each `seq`, `dueDate`, `amountKes`, `paidKes`), `paidKes`, `balanceKes`, `next`.

Helpers: `{{kes amount}}` → KSh 12,500 · `{{date d}}` → 2 Dec 2026 · `{{datetime d}}` · `{{phone "+254712…"}}` → 0712 345 678 ·
`{{#if (eq a b)}}` · `{{inc n}}` · `{{plural n "payment" "payments"}}`.
SMS templates are joined into one line automatically, so you can spread them over several lines here.
