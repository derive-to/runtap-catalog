import {test} from "node:test";
import assert from "node:assert/strict";
import {fixture} from "../../testing/fixture.mjs";

test("payment reconciliation follows provider cursors and never returns client secrets", async () => {
  const {call,requests} = await fixture(import.meta.url, () => Response.json({
    data:[{id:"pi_1",amount:2200,currency:"usd",client_secret:"private",metadata:{internal:true}}], has_more:true,
  }));
  const result=await call("list_payments",{customer:"cus_123",created:8000,limit:10,cursor:"pi_old"});
  assert.equal(requests[0].url.href,"https://api.stripe.com/v1/payment_intents?customer=cus_123&limit=10&starting_after=pi_old&created%5Bgte%5D=8000");
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{items:[{id:"pi_1",amount:2200,currency:"usd"}],nextCursor:"pi_1"});
  await assert.rejects(call("list_payments",{limit:101}));
  assert.equal(requests.length,1);
});

test("approved billing update uses form encoding and a customer-specific endpoint", async () => {
  const {call,app,requests}=await fixture(import.meta.url,()=>Response.json({id:"cus_123",email:"name+one@example.org"}));
  assert.equal(app.tools.update_contact.approval,true);
  await call("update_contact",{customer:"cus_123",email:"name+one@example.org"});
  assert.equal(requests[0].method,"POST");
  assert.equal(requests[0].url.pathname,"/v1/customers/cus_123");
  assert.equal(requests[0].body,"email=name%2Bone%40example.org");
});

test("rate limit carries timing without reflecting a provider response",async()=>{
  const {call}=await fixture(import.meta.url,()=>new Response("sensitive",{status:429,headers:{"retry-after":"9"}}));
  await assert.rejects(call("balance"),e=>/429.*9 seconds/.test(e.message)&&!e.message.includes("sensitive"));
});

test("Stripe reconciliation links customers, invoices, payments and refunds without extra fields", async () => {
  const cases = [
    ["list_customers", {email:"ops+team@example.com"}, "customers", "email", "ops+team@example.com"],
    ["list_subscriptions", {customer:"cus_A",status:"all"}, "subscriptions","status","all"],
    ["list_invoices", {customer:"cus_A",status:"open"}, "invoices","customer","cus_A"],
    ["list_disputes", {created:123}, "disputes","created[gte]","123"],
    ["list_refunds", {payment:"pi_1"}, "refunds","payment_intent","pi_1"],
  ];
  const row = { id:"example", status:"active", metadata:{private:true}, client_secret:"omit" };
  const { call, requests } = await fixture(import.meta.url, ({url}) => {
    if (url.pathname === "/v1/balance") return Response.json({available:[{amount:1200,currency:"usd"}],pending:[],livemode:false});
    if (url.search) return Response.json({data:[row],has_more:false});
    return Response.json({...row,id:url.pathname.split("/").at(-1)});
  });
  for (const [tool, input, collection, parameter, value] of cases) {
    const page = await call(tool,input);
    const {url,method} = requests.at(-1);
    assert.equal(method,"GET");
    assert.equal(url.pathname,"/v1/"+collection);
    assert.equal(url.searchParams.get(parameter),value);
    assert.equal(page.nextCursor,null);
    assert.equal(page.items[0].id,row.id);
    assert.equal("metadata" in page.items[0],false);
  }
  for (const [tool, key, id, collection] of [
    ["get_customer","customer","cus_A","customers"],
    ["get_invoice","invoice","in_A","invoices"],
    ["get_payment","payment","pi_1","payment_intents"],
  ]) {
    const result = await call(tool,{[key]:id});
    assert.equal(result.id,id);
    assert.equal("client_secret" in result,false);
    assert.equal(requests.at(-1).url.pathname,"/v1/"+collection+"/"+id);
    await assert.rejects(call(tool,{[key]:"../wrong"}));
  }
  assert.deepEqual(await call("balance"),{available:[{amount:1200,currency:"usd"}],pending:[],livemode:false});
});
