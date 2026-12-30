# Message templates (Handlebars)

Every WhatsApp message and the printable invoice comes from these files.
Edit the wording here — no code changes needed. Restart the server after editing.

| File | Sent when | Available values |
|---|---|---|
| `whatsapp/order.hbs` | Text the customer sends with "Order on WhatsApp" (opens WhatsApp to the shop's number) | `business`, `location`, `email` (when signed in), `order`, `items`, `plan` |
| `whatsapp/status/<status>.hbs` | Admin → order → "Message customer on WhatsApp" | `business`, `callPhone`, `location`, `order`, `items`, `plan`, `paidKes`, `balanceKes` |
| `whatsapp/payment-reminder.hbs` | Not used by the app yet (kept for instalment reminders) | `business`, `customerName`, `ref`, `dueKes`, `dueDate`, `overdue`, `callPhone` |
| `whatsapp/invoice.hbs` | Admin → order → "Send invoice" / "Send receipt" | `business`, `callPhone`, `order`, `paidKes`, `balanceKes`, `dueNowKes`, `invoiceUrl` |
| `print/invoice.html.hbs` | Admin → order → Print invoice, and the customer's invoice link | `business`, `contact`, `location`, `order`, `items`, `plan`, `payments`, `paidKes` |

`order` has: `ref`, `customerName`, `customerPhone`, `fulfilment` ("delivery"/"pickup"), `county`, `town`, `notes`,
`subtotalKes`, `deliveryFeeKes`, `totalKes`, `paymentPlan`, `planCount`, `planFrequency`, `planDepositPercent`, `createdAt`.
`plan` (Lipa Mdogo Mdogo only) has `schedule` (each `seq`, `dueDate`, `amountKes`, `paidKes`), `paidKes`, `balanceKes`, `next`.

Helpers: `{{kes amount}}` → KSh 12,500 · `{{date d}}` → 2 Dec 2026 · `{{datetime d}}` · `{{phone "+254712…"}}` → 0712 345 678 ·
`{{#if (eq a b)}}` · `{{inc n}}` · `{{plural n "payment" "payments"}}`.
