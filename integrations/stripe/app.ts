import { defineApp, type Broker } from "@runtap/sdk";
import { query, request, segment } from "../../lib/http.ts";
import { text, object, integer } from "../../lib/schema.ts";

const origin = "https://api.stripe.com";
const endpoint = origin + "/v1/";
const customer = { ...text("Stripe customer ID"), pattern: "^cus_[a-zA-Z0-9]+$" };
const email = { ...text("Billing email", 254), format: "email" };
const page = { cursor: text("Last object ID from nextCursor"), limit: integer("Page size") };
const created = integer("Created since Unix second", 0, 9999999999);
const fields = {
  customers: ["email", "name", "currency", "delinquent", "balance"],
  subscriptions: ["customer", "status", "cancel_at_period_end", "trial_end", "cancel_at"],
  invoices: ["customer", "number", "status", "currency", "amount_due", "amount_paid", "amount_remaining", "due_date"],
  payment_intents: ["customer", "status", "currency", "amount", "amount_received", "latest_charge"],
  disputes: ["charge", "payment_intent", "reason", "status", "currency", "amount"],
  refunds: ["charge", "payment_intent", "reason", "status", "currency", "amount"],
};
type Collection = keyof typeof fields;
type Row = Record<string, unknown> & { id: string };
type Filters = { cursor?: string; limit?: number; created?: number; [field: string]: string | number | undefined };

function summary(kind: Collection, row: Row) {
  return Object.fromEntries(["id", "created", "livemode", ...fields[kind]].map(key => [key, row[key]]));
}

async function list(account: Broker, kind: Collection, {cursor, limit = 20, created, ...filters}: Filters) {
  const url = query(endpoint + kind, { ...filters, limit, starting_after: cursor, "created[gte]": created });
  const result = await request<{data: Row[]; has_more: boolean}>(account, url);
  return { items: result.data.map(item => summary(kind, item)), nextCursor: result.has_more ? result.data.at(-1)?.id : null };
}

async function get(account: Broker, kind: Collection, id: string) {
  return summary(kind, await request<Row>(account, endpoint + kind + "/" + segment(id)));
}

export default defineApp({
  name: "Stripe",
  accounts: { billing: { scope: "personal", origin } },
  skills: {
    reconcile: {
      instructions: "Find the customer by exact email. Compare invoices, payment intents and refunds by customer or payment ID. Amounts are in currency minor units. Keep currencies and live/test modes separate. Report disputes separately.",
      tools: ["list_customers","list_invoices","list_payments","list_refunds","list_disputes"],
    },
  },
  tools: {
    list_customers: {
      network: { accounts: ["billing"] },
      description: "Find billing customers by exact, case-sensitive email or creation window.",
      input: object({email, created, ...page}, []), readOnly: true,
      run: (ctx, input) => list(ctx.account("billing"), "customers", input),
    },
    get_customer: {
      network: { accounts: ["billing"] },
      description: "Read a customer's billing contact, currency, balance and delinquency.",
      input: object({customer}, ["customer"]), readOnly: true,
      run: (ctx, input) => get(ctx.account("billing"), "customers", input.customer),
    },
    list_subscriptions: {
      network: { accounts: ["billing"] },
      description: "Find subscriptions and cancellation dates for a customer. Use all to include canceled subscriptions.",
      input: object({ customer, status: {enum:["all","active","past_due","unpaid","trialing","canceled","incomplete","incomplete_expired","paused"]}, ...page }, ["customer"]), readOnly: true,
      run: (ctx, input) => list(ctx.account("billing"), "subscriptions", input),
    },
    list_invoices: {
      network: { accounts: ["billing"] },
      description: "List invoices with amounts due, paid and outstanding in minor units. Filter by customer and status.",
      input: object({customer,status:{enum:["draft","open","paid","uncollectible","void"]},created,...page}, []), readOnly: true,
      run: (ctx, input) => list(ctx.account("billing"), "invoices", input),
    },
    get_invoice: {
      network: { accounts: ["billing"] },
      description: "Look up a specific invoice and its remaining balance by invoice ID.",
      input: object({invoice:{...text("Invoice ID"),pattern:"^in_[A-Za-z0-9]+$"}},["invoice"]), readOnly:true,
      run: (ctx, {invoice}) => get(ctx.account("billing"), "invoices", invoice),
    },
    list_payments: {
      network: { accounts: ["billing"] },
      description: "List payment intents with status, amount received and latest charge. Filter by customer or creation time.",
      input: object({customer,created,...page}, []), readOnly: true,
      run: (ctx, input) => list(ctx.account("billing"), "payment_intents", input),
    },
    get_payment: {
      network: { accounts: ["billing"] },
      description: "Inspect one payment intent without exposing payment secrets.",
      input: object({payment:{...text("Payment intent ID"),pattern:"^pi_[A-Za-z0-9]+$"}}, ["payment"]), readOnly: true,
      run: (ctx, {payment}) => get(ctx.account("billing"), "payment_intents", payment),
    },
    list_disputes: {
      network: { accounts: ["billing"] },
      description: "Review charge disputes, reasons and current states, optionally since a Unix timestamp.",
      input: object({created,...page}, []), readOnly: true,
      run: (ctx, input) => list(ctx.account("billing"), "disputes", input),
    },
    list_refunds: {
      network: { accounts: ["billing"] },
      description: "Reconcile refund amounts, reasons and status for a payment intent.",
      input: object({payment:{...text("Payment intent ID"),pattern:"^pi_[A-Za-z0-9]+$"},...page}, ["payment"]), readOnly: true,
      run: (ctx, {payment,...rest}) => list(ctx.account("billing"), "refunds", {...rest,payment_intent:payment}),
    },
    balance: {
      network: { accounts: ["billing"] },
      description: "Read available and pending balances grouped by currency, in minor units.",
      input: object({}, []), readOnly: true,
      async run(ctx) {
        const {available,pending,livemode} = await request<Row>(ctx.account("billing"), endpoint + "balance");
        return {available,pending,livemode};
      },
    },
    update_contact: {
      network: { accounts: ["billing"] },
      description: "Change the billing email for the specified customer after review. Future receipts may use this address.",
      input: object({customer,email}, ["customer","email"]), approval: true,
      async run(ctx, {customer,email}) {
        const result = await request<Row>(ctx.account("billing"), endpoint + "customers/" + segment(customer), {
          method:"POST", headers:{"content-type":"application/x-www-form-urlencoded"}, body:new URLSearchParams({email}).toString(),
        });
        return summary("customers",result);
      },
    },
  },
});
