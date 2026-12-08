/**
 * Built-in letter templates for Create Letter. Words in {braces} are filled in on the
 * page from the letter's own fields, so a template works for any recipient:
 *   {recipient} {company} {date} {ref} {signatory} {designation}
 * Text in [square brackets] is for the writer to replace.
 */
export type LetterFormat = 'plain' | 'formal' | 'memo' | 'certificate'

export type LetterTemplate = {
  id: string
  name: string
  category: string
  format: LetterFormat
  subject: string
  salutation: string
  body: string
  closing: string
  /** true for the templates below; saved templates come from /api/config/letter-templates */
  builtIn?: boolean
}

export const LETTER_TOKENS = ['{recipient}', '{company}', '{date}', '{ref}', '{signatory}', '{designation}'] as const

const t = (id: string, category: string, name: string, format: LetterFormat, subject: string, body: string,
           salutation = 'Dear Sir/Madam,', closing = 'Yours faithfully,'): LetterTemplate =>
  ({ id, category, name, format, subject, salutation, body, closing, builtIn: true })

export const BUILT_IN_TEMPLATES: LetterTemplate[] = [
  t('blank', 'General', 'Blank letter', 'plain', '', '', 'Dear Sir/Madam,', 'Yours faithfully,'),

  // ── Sales & customers ──────────────────────────────────────────────────────
  t('quote-cover', 'Sales & Customers', 'Quotation cover letter', 'formal',
    'Quotation for [products / services]',
    `Thank you for your enquiry dated [enquiry date]. We are pleased to submit our quotation for [products / services] as per your requirement.

Our quotation No. [QT-0001] is enclosed for your reference. The prices quoted are valid for 15 days from {date} and are exclusive of GST, which will be charged as applicable.

**Delivery:** within [7–10] working days from the receipt of your purchase order.
**Payment:** [50% advance with the order, balance before dispatch].

We trust our offer meets your requirements and look forward to receiving your valued order. Please feel free to contact us for any clarification.`),
  t('order-confirm', 'Sales & Customers', 'Order confirmation', 'formal',
    'Confirmation of your Purchase Order No. [PO number]',
    `We thank you for your Purchase Order No. [PO number] dated [PO date] and are pleased to confirm its acceptance.

The order will be executed as per the agreed terms, and the material is scheduled for dispatch on or before [dispatch date]. Our invoice and delivery challan will accompany the consignment.

Kindly let us know if there is any change in the delivery address or schedule. We value your business and assure you of our best service at all times.`),
  t('payment-reminder', 'Sales & Customers', 'Payment reminder', 'formal',
    'Reminder for outstanding payment',
    `This is a gentle reminder that the following invoice(s) remain unpaid as of {date}:

• Invoice No. [INV-0001] dated [date] — ₹ [amount]
• Invoice No. [INV-0002] dated [date] — ₹ [amount]

**Total outstanding: ₹ [total amount]**

We request you to arrange the payment at the earliest. If the payment has already been made, kindly share the transaction details so that we can update our records.

Thank you for your continued support.`),
  t('price-revision', 'Sales & Customers', 'Price revision notice', 'formal',
    'Revision of prices with effect from [effective date]',
    `We wish to inform you that, owing to the steady increase in the cost of raw materials and logistics, we are revising the prices of our products with effect from [effective date].

The revised price list is enclosed for your reference. All orders received before [effective date] will be honoured at the existing prices.

We have tried our best to keep the increase to the minimum and look forward to your continued patronage.`),
  t('thank-you', 'Sales & Customers', 'Thank you letter', 'plain',
    'Thank you for your business',
    `On behalf of everyone at {company}, I would like to thank you for choosing us and for the trust you have placed in our products and services.

It has been a pleasure working with you, and we look forward to supporting your business in the years ahead. Please do not hesitate to reach out if there is anything more we can do for you.`,
    'Dear {recipient},', 'Warm regards,'),
  t('introduction', 'Sales & Customers', 'Company introduction', 'plain',
    'Introduction of {company}',
    `We take this opportunity to introduce {company}, a [manufacturer / supplier / service provider] of [products / services] based in [city].

Our strengths:
• [Strength 1 — e.g. 10+ years of experience]
• [Strength 2 — e.g. in-house quality testing]
• [Strength 3 — e.g. on-time delivery across the state]

We would welcome an opportunity to meet you and understand your requirements. Our company profile is enclosed for your reference.`),

  // ── Vendors & purchase ─────────────────────────────────────────────────────
  t('enquiry', 'Vendors & Purchase', 'Request for quotation', 'formal',
    'Request for quotation — [items]',
    `We intend to purchase the following items and request you to send your best quotation at the earliest:

• [Item 1] — [quantity]
• [Item 2] — [quantity]

Please mention the price, GST, delivery period, payment terms and validity of your offer. Kindly send your quotation on or before [last date].`),
  t('po-cancel', 'Vendors & Purchase', 'Purchase order cancellation', 'formal',
    'Cancellation of Purchase Order No. [PO number]',
    `This is to inform you that our Purchase Order No. [PO number] dated [PO date] stands cancelled due to [reason].

Kindly do not dispatch the material against this order. We regret the inconvenience caused and look forward to working with you on future requirements.`),

  // ── HR & staff ─────────────────────────────────────────────────────────────
  t('offer', 'HR & Staff', 'Offer letter', 'formal',
    'Offer of employment',
    `With reference to your application and the subsequent interview, we are pleased to offer you the position of **[Designation]** in our [Department] department at {company}.

Your annual cost to the company will be ₹ [amount] (Rupees [amount in words] only). The detailed salary break-up is enclosed.

You are requested to join on or before [joining date]. Please bring the original and a copy of your educational certificates, experience letters, ID proof and two passport-size photographs on the day of joining.

Kindly sign and return a copy of this letter as a token of your acceptance. We look forward to welcoming you to our team.`,
    'Dear {recipient},', 'Yours sincerely,'),
  t('appointment', 'HR & Staff', 'Appointment letter', 'formal',
    'Letter of appointment',
    `We are pleased to appoint you as **[Designation]** with effect from [joining date] on the following terms and conditions:

1. **Probation:** You will be on probation for a period of [6] months, which may be extended at the discretion of the management.
2. **Salary:** Your monthly gross salary will be ₹ [amount], subject to statutory deductions.
3. **Working hours:** [9:30 AM to 6:00 PM], Monday to Saturday.
4. **Notice period:** [30] days on either side after confirmation.
5. You will abide by the rules and policies of the company in force from time to time.

Please sign the duplicate copy of this letter as a token of your acceptance.`,
    'Dear {recipient},', 'Yours sincerely,'),
  t('experience', 'HR & Staff', 'Experience certificate', 'plain',
    'Experience certificate',
    `This is to certify that **{recipient}** was employed with {company} as **[Designation]** from [joining date] to [relieving date].

During this period, we found [him / her] sincere, hardworking and dedicated to the responsibilities entrusted. [His / Her] conduct and character were good.

We wish [him / her] every success in future endeavours.`,
    'To whom it may concern,', 'For {company},'),
  t('relieving', 'HR & Staff', 'Relieving letter', 'formal',
    'Relieving letter',
    `This has reference to your resignation letter dated [resignation date]. We wish to inform you that your resignation has been accepted and you are relieved from the services of the company at the close of working hours on [relieving date].

We confirm that you have handed over all company assets and that your full and final settlement has been completed.

We thank you for your contribution and wish you the very best in your future career.`,
    'Dear {recipient},', 'Yours sincerely,'),
  t('salary-cert', 'HR & Staff', 'Salary certificate', 'plain',
    'Salary certificate',
    `This is to certify that **{recipient}** is working with {company} as **[Designation]** since [joining date].

[His / Her] present monthly gross salary is ₹ [amount] (Rupees [amount in words] only).

This certificate is issued on request for the purpose of [bank loan / visa / other].`,
    'To whom it may concern,', 'For {company},'),
  t('noc', 'HR & Staff', 'No objection certificate', 'plain',
    'No objection certificate',
    `This is to certify that **{recipient}**, [Designation] at {company}, has been working with us since [joining date].

The company has no objection to [him / her] [applying for a passport / travelling abroad / pursuing higher studies] during [period].

This certificate is issued on request.`,
    'To whom it may concern,', 'For {company},'),
  t('warning', 'HR & Staff', 'Warning letter', 'formal',
    'Warning regarding [issue]',
    `It has come to the notice of the management that [describe the issue, with dates].

This conduct is against the rules of the company. You are hereby warned to refrain from such behaviour in future. Any repetition will result in strict disciplinary action.

Please treat this letter as a final warning and acknowledge its receipt.`,
    'Dear {recipient},', 'Yours sincerely,'),

  // ── Memos ─────────────────────────────────────────────────────────────────
  t('memo-holiday', 'Memos & Notices', 'Holiday notice', 'memo',
    'Holiday on [date] for [occasion]',
    `Please note that the office will remain closed on [day, date] on account of [occasion].

Work will resume as usual on [day, date]. Department heads are requested to plan pending deliveries accordingly.`,
    '', ''),
  t('memo-meeting', 'Memos & Notices', 'Meeting notice', 'memo',
    'Meeting on [topic]',
    `A meeting has been scheduled as below. All concerned are requested to attend on time.

**Date:** [date]
**Time:** [time]
**Venue:** [conference room / online link]

**Agenda:**
1. [Agenda item 1]
2. [Agenda item 2]
3. Any other matter with the permission of the chair`,
    '', ''),
  t('memo-policy', 'Memos & Notices', 'Policy update', 'memo',
    'Update to [policy name]',
    `With effect from [effective date], the following change is being made to the [policy name]:

• [Change 1]
• [Change 2]

All employees are requested to follow the revised policy. Please contact the HR department for any clarification.`,
    '', ''),

  // ── Certificates ──────────────────────────────────────────────────────────
  t('cert-appreciation', 'Certificates', 'Certificate of appreciation', 'certificate',
    'Appreciation',
    'in recognition of outstanding performance, dedication and valuable contribution to the growth of {company}.',
    '', ''),
  t('cert-completion', 'Certificates', 'Training completion', 'certificate',
    'Completion',
    'has successfully completed the training programme on [programme name] conducted by {company} from [start date] to [end date].',
    '', ''),
  t('cert-service', 'Certificates', 'Long service award', 'certificate',
    'Long Service',
    'in grateful recognition of [10] years of loyal and dedicated service to {company}.',
    '', ''),
]
