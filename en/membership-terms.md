---
layout: membership
kind: terms
title: "Membership terms"
seo_title: "Membership terms: billing, cancelling and withdrawal"
description: "The terms of the training membership: what it covers, how and when it is charged, how to cancel, the right of withdrawal and price changes."
permalink: /en/membership-terms/
lang: en
i18n-ref: membership-terms-Rb9vF6sJ
last_modified: 2026-12-31
no_analytics: true
---
{%- assign MS = site.data.membership -%}
{%- assign FT = site.data.footer.ui -%}
{%- assign fam = site.data.fees.family.amount -%}
{%- assign kc = site.data.fees.offer.cost -%}
{%- assign pct = site.data.fees.family.percent -%}
{%- assign dd = site.data.fees.returned_debit -%}
{%- assign dd_c = dd.amount | times: 100 | round -%}
{%- assign dd_r = dd_c | modulo: 100 | plus: 100 | append: '' | slice: 1, 2 -%}
{%- assign dd_eur = dd_c | divided_by: 100 | append: '.' | append: dd_r -%}

# Membership terms

Version {{ MS.terms_version }}, in force from 1 January 2027. These are the terms you accept when you sign up online. We also email them to you when you sign up. Two things have changed since version 2027-01: the family discount on the quarterly and annual plans (section 3), which was 45 € less a quarter and 180 € less a year, and, from version 2027-01.3, who pays the cost of a direct debit the bank cannot collect (section 5). If you signed up under an earlier version, that second change does not apply to you until we have told you by email, at least one month ahead (section 11). From version 2027-01.4 it is also made clear that the free keikogi is only for new members (section 14). The Spanish version prevails if the two ever differ.

{% if page.review_pending %}<p class="mb-draft">Draft awaiting the legal advisor's review.</p>{% endif %}

## 1. Who we are, and what being a member means

{{ FT.org }}, a non-profit association with tax number (CIF) {{ FT.cif }}, entered in the Generalitat de Catalunya's Register of Associations (section 1, Barcelona) under number {{ FT.registry }}, registered at {{ FT.address | replace: '<br>', ', ' }}, Spain. Email: [info@aikidomusubi.com](mailto:info@aikidomusubi.com). Phone and WhatsApp: +34 717 171 177.

When you sign up you **apply to become a member** of the association, for yourself and for each person you sign up. Membership carries the rights and duties set out in the association's [statutes](/en/resources/?r=estatuts), which are in Catalan: among them, a voice and a vote at the general assembly, and supporting the association through the fee. The fees are approved by the general assembly, on the board's proposal.

The board admits new members. If at its first meeting it did not admit someone, we would refund in full whatever you had paid for that person.

## 2. What the fee covers, and what it does not

The **general fee** gives access to every class the association runs, at every space. The **sports-centre rate** gives access only to the classes at the sports centre whose membership you hold.

The fee does not include the federation licence and insurance (section 13), dan gradings, seminars and courses, or a keikogi, except the one we give with quarterly and annual plans (section 14). Kyū gradings are free.

## 3. Fees, the family discount and the sports-centre rate

The amount of each fee, by age group and period, is the one published on [Fees]({{ MS.urls.fees.en }}) on the day you sign up, which forms part of these terms. There are two age groups: up to 16, and 17 and over.

**Family discount.** One membership may include several people from the same household, with a single account holder who pays and one billing period for everyone. The first person pays the full fee. Each one after that pays {{ fam }} € less a month on the monthly plan, and {{ pct }} % less on the quarterly and annual plans, rounded to the euro.

**Sports-centre rate.** If you hold a membership of the sports centre at one of our municipal spaces, you may pay that space's reduced fee, which covers its classes only, is paid monthly and does not combine with the family discount: a person on it neither receives nor gives rise to the discount. Show your membership card at the first class. If it is not valid, you move to the general fee from the next charge and we tell you by email.

## 4. Billing, on the 5th

The fee is charged on the 5th of each month, quarter or year, depending on the period you choose. When you sign up you pay the share for the days up to the next 5th; from that day, the full fee. If you sign up with an invitation from the dojo, your first charge may be directly on the 5th it gives.

You pay exactly the published amount: there is no surcharge for the payment method. If the bank cannot collect a direct debit, see section 5.

**If you pay in cash**, your membership renews on the 1st and you pay at the dojo from the 1st to the 5th of each month, quarter or year. When you sign up, the share up to the next 1st is paid within 5 days of signing up.

## 5. Payment methods

You pay by card or SEPA direct debit on a secure Stripe page; Stripe processes payments on the association's behalf. The association neither sees nor stores your card or account details. With direct debit, Stripe notifies you before each debit.

You can also pay **in cash**, at the dojo, to a board member. Every payment is recorded and we email you the receipt; the invoices for all your payments, cash ones included, are in your members area. If the 5th goes by unpaid, we send you a reminder. You can move from cash to card or direct debit, or the other way round, by asking at the dojo: the change applies from the next period.

If a charge fails, we let you know and, when the bank allows it, try again over the following days. Your membership remains active while we sort it out with you. If it remained unpaid after we had told you, we could end it.

**Direct debits the bank cannot collect.** Each one costs the association {{ dd_eur }} €, which Stripe charges us. If it happens for a reason outside the association's control, such as too little money in the account or a closed account, the first in {{ dd.months }} months costs you nothing. From the second in {{ dd.months }} months, we may add that cost to your next payment: only what we were actually charged, with no margin, on a line of its own, and after telling you by email. It is not added if the mistake is ours, Stripe's or the bank's; if you think it is, tell us and we will check. If you cancel before that payment, it is not charged. With a card or cash this cost does not exist.

## 6. Duration and renewal

The membership has no end date: it renews automatically at the end of each period and is charged on the 5th. **Fifteen days before every renewal we email you** with the date, the amount and how to cancel if you do not wish to continue.

## 7. Cancelling

You can cancel whenever you like, **with no penalty and at no cost**. The simplest way is to do it yourself in your [members area]({{ MS.urls.members.en }}): sign in with your email and a code, press "Cancel" and confirm, and it is recorded at once. You can also email [info@aikidomusubi.com](mailto:info@aikidomusubi.com) or ask at the dojo, where we record it in writing. Cancellation takes effect at the end of the period already paid: until then you can keep training, and nothing more is charged. We confirm it by email.

On a quarterly or annual plan you can also ask us to refund the months you have not started (section 8).

As the statutes provide, not paying the fee once we have told you about it is also a cause for membership to end (section 5).

## 8. Refunds

- **Monthly plan.** There is nothing to refund when you cancel: cancellation takes effect at the end of the month already paid.
- **Quarterly or annual plan.** If you cancel before the quarter or the year is over, you can ask us to refund the months you have not yet started, without giving a reason. We work it out as if you had paid month by month: from what you paid for that period we take off the current monthly fee for each month already started, with the family discount if you have it. For example, on an annual plan for 17 and over, if you cancel in the fourth month of the year we refund €360 − 4 × €39 = €204. If the result is zero or less, there is no refund. The membership ends on the day you ask, and we refund the amount within 14 days, by the same means of payment. If we have already given you the free keikogi (section 14), we also deduct what it cost us, €{{ kc.adults }} for an adult's and €{{ kc.children }} for a child's: it was bought for you and cannot be returned, so it is yours to keep.
- **If the association ends your membership** for any reason other than non-payment, or stops holding the classes your fee covers, we refund the part of the paid period you could not use.
- **If you pay in cash**, refunds are made in cash at the dojo, within the same time limits.
- **Withdrawal**, in the 14 days after signing up: section 12.

## 9. Changing people or period

To add or remove people, or change the billing period, write to us. The change applies from the next charge, with the family discount recalculated, and we confirm it by email with the amounts.

## 10. Moving to the 17-and-over fee

For anyone in the up-to-16 group we keep only the month and year of birth. They move to the 17-and-over fee from the first charge in a month after the month of their 17th birthday. We email you when it happens, and at that moment we delete their date of birth.

## 11. Changes to prices and terms

If the general assembly approves new fees, we tell you in writing **at least one month in advance**. If you do not agree, you can cancel before they apply, at no cost. We do the same if we change these terms in a way that affects you.

## 12. Right of withdrawal

You have the right to withdraw from the membership within **14 calendar days** of the day you sign up, without giving any reason.

To exercise it, tell us of your decision by an unequivocal statement. The simplest way is the [withdrawal form]({{ MS.urls.withdrawal.en }}), which sends you an acknowledgement with the date and time; an email to [info@aikidomusubi.com](mailto:info@aikidomusubi.com), a letter to our address or telling us at the dojo also counts. You may use the model form below, but it is not obligatory. To meet the deadline, it is enough for you to tell us before the 14 days are over.

When you sign up you expressly ask to start training straight away, before that period is over. So if you withdraw, you pay us an amount in proportion to what has been provided up to the moment you tell us, worked out by days, and we refund the rest without undue delay and **within 14 calendar days** of that moment. We use the same means of payment you used, unless you expressly ask for another, and the refund costs you nothing. The membership ends at that moment and nothing more is charged.

**Model withdrawal form** (complete and return this form only if you wish to withdraw from the contract):

> To {{ FT.org }}, {{ FT.address | replace: '<br>', ', ' }}, Spain, info@aikidomusubi.com:
>
> I/We (\*) hereby give notice that I/We (\*) withdraw from my/our (\*) contract for the provision of the following service: training membership.
>
> Concluded on (\*):
>
> Name of consumer(s):
>
> Address of consumer(s):
>
> Signature of consumer(s) (only if this form is notified on paper):
>
> Date:
>
> (\*) Delete as appropriate.

## 13. Federation licence and insurance

Sports insurance is compulsory for training, and it comes with the federation licence. It costs 45 € a year per person, is paid in March, separately from the fee, and the dojo arranges it through Arashi Group. The licence carries the right to be examined.

## 14. The free keikogi

On a quarterly or annual plan, each person receives a keikogi on their first enrolment. Anyone who has signed up with us before does not get one, whatever their plan was and however long ago, even if they did not receive one then; we check this against our member register. We hand it over at the dojo once the first full quarter or year has been paid and the 14 days to withdraw are over. It is one per person: a change of period does not include another, and it cannot be exchanged for money. If you leave the plan early and ask for the months not started back, what it cost is deducted (section 8).

## 15. Minors, and pictures

The account holder must be an adult. If the membership includes anyone under 18, the account holder declares that they are that person's parent or legal guardian, and consents to their being a member, as the statutes require; for anyone under 14, that consent also covers the processing of their data. The paper enrolment form, signed by whoever holds parental authority or guardianship, is still required.

**Photos and videos.** We take photos and videos at classes, courses and events. Publishing on the website or on social media any picture in which you can be recognised needs your written consent, or a parent's or guardian's for a minor, on a separate authorisation we give you at the dojo. It is voluntary: not giving it changes nothing about your membership, and you can withdraw it at any time by email.

## 16. Data protection

How we handle your data is set out in the [privacy policy]({{ MS.urls.privacy.en }}).

## 17. Complaints and contact

For any question, complaint or claim, write to [info@aikidomusubi.com](mailto:info@aikidomusubi.com) or call +34 717 171 177; we reply within one month at most. Official complaint forms (fulls oficials de queixa, reclamació i denúncia) are available at the dojo. You can also contact the Agència Catalana del Consum or your town hall's consumer information office. The association is not part of the consumer arbitration system.

## 18. Governing law

These terms are governed by Spanish law. If you are a consumer, you may go to the courts of your place of residence.
