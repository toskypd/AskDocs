# Error codes

When something goes wrong, Fernhollow Cloud shows an error code. This page explains each code and how to fix it.

## Invoices

| Code | Meaning | What to do |
|---|---|---|
| FH-1001 | The invoice number is already used in this workspace. | Choose a different invoice number or turn on automatic numbering. |
| FH-1002 | The customer has no email address. | Add an email address to the customer before sending. |
| FH-1007 | The invoice total is zero or negative. | Check the line items and discounts. |
| FH-1013 | The currency is not enabled for this workspace. | Enable the currency in Settings > Currencies. |

## Payments

| Code | Meaning | What to do |
|---|---|---|
| FH-2004 | The card was declined by the bank. | Ask the customer to use another card or contact their bank. |
| FH-2009 | The payment needs extra authentication (3-D Secure). | The customer must complete the check in the payment window. |
| FH-2015 | The payout bank account could not be verified. | Re-enter the account details in Settings > Payouts. |

## Imports and uploads

| Code | Meaning | What to do |
|---|---|---|
| FH-3002 | The CSV file has a column the importer does not recognise. | Download the import template and match its column names. |
| FH-3008 | The receipt image is larger than 15 MB. | Compress the image or take a new photo at lower resolution. |
| FH-3011 | The bank statement format is not supported. | Export the statement as CSV or OFX. |

## Account

| Code | Meaning | What to do |
|---|---|---|
| FH-4003 | Two-factor authentication code expired. | Request a new code; codes last 5 minutes. |
| FH-4010 | The workspace is suspended for unpaid invoices. | Pay the outstanding balance in Settings > Billing. |
