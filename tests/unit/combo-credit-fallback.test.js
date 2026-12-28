import { describe, expect, it, vi } from "vitest";
import { handleComboChat } from "../../open-sse/services/combo.js";

describe("combo credit fallback", () => {
  it.each([
    ["You have insufficient credits to make this request.", true],
    ["Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.", true],
    // Plain validation errors are request-scoped and may work on another member.
    ["Bad request", true],
    ["Bad request", false, { "x-should-retry": "false" }],
  ])("routes a 400 response correctly: %s", async (message, shouldContinue, headers) => {
    const body = { messages: [{ role: "user", content: "Hello" }] };
    const models = ["cmc/deepseek/deepseek-v4-pro", "mistral/mistral-medium-latest"];
    const failure = Response.json({ error: { message } }, { status: 400, headers });
    const success = Response.json({ choices: [{ message: { content: "Hello" } }] });
    const handleSingleModel = vi.fn()
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(success);

    const response = await handleComboChat({
      body, models, handleSingleModel,
      log: { info: vi.fn(), warn: vi.fn() },
      comboName: "credit-fallback", comboStrategy: "fallback",
    });

    expect(response).toBe(shouldContinue ? success : failure);
    expect(handleSingleModel.mock.calls).toEqual(
      (shouldContinue ? models : models.slice(0, 1)).map((model) => [body, model])
    );
  });
});

it("advances a protected combo only for an explicit upstream quota denial", async () => {
  const { executeWithCredit } = await import("../../open-sse/services/creditRecovery.js");
  const { response } = await executeWithCredit(async () => ({
    response: Response.json({ error: { details: { disabled_reason: "out_of_credits" } } },
      { status: 429, headers: { "x-should-retry": "false" } }),
  }), { body: {} });
  const success = new Response("ok");
  const handleSingleModel = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(success);
  const result = await handleComboChat({
    body: {}, models: ["first/a", "second/b"], handleSingleModel, paymentOnly: true,
    log: { info: vi.fn(), warn: vi.fn() }, comboName: "continuation", comboStrategy: "fallback",
  });
  expect(result).toBe(success);
  expect(handleSingleModel).toHaveBeenCalledTimes(2);
});

it("isolates translated tool history on a confirmed preflight fallback", async () => {
  const { executeWithCredit } = await import("../../open-sse/services/creditRecovery.js");
  const { response } = await executeWithCredit(async () => ({
    response: Response.json({error:{details:{disabled_reason:"out_of_credits"}}},{status:429}),
  }), {body:{}});
  const body = {messages:[
    {role:"user", content:"Earlier status?"},
    {role:"assistant", content:"Done"},
    {role:"user", content:"Find the total"},
    {role:"assistant", content:[{type:"tool_use", id:"id",name:"sum",input:{a:2,b:5}}]},
    {role:"user",content:[{type:"tool_result",tool_use_id:"id",content:"7"}]},
  ]};
  const original=structuredClone(body);
  const handleSingleModel=vi.fn()
    .mockImplementationOnce(async b => {
      b.messages[3].content[0].id="translated";
      b.messages.pop();
      return response;
    })
    .mockImplementationOnce(async b => {
      expect(b).toEqual(original);
      return new Response("7");
    });
  const result=await handleComboChat({body,models:["first/a","second/b"],handleSingleModel,
    paymentOnly:true,log:{info:vi.fn(),warn:vi.fn()},comboName:"isolation",comboStrategy:"fallback"});
  expect(await result.text()).toBe("7");
  expect(handleSingleModel).toHaveBeenCalledTimes(2);
  expect(body).toEqual(original);
});

it.each([true, false])("honors a completed tool boundary in a throttled combo, pinned=%s", async pinned => {
  const { inspectCreditDenial, propagatePreflight } = await import("../../open-sse/services/creditRecovery.js");
  const upstream = Response.json({type:"error",error:{type:"rate_limit_error"}},{status:429});
  await inspectCreditDenial(upstream, {});
  const wrapped = Response.json({error:{message:"wrapped rejection"}},{status:429});
  propagatePreflight(upstream, wrapped);
  const handleSingleModel = vi.fn().mockResolvedValueOnce(wrapped).mockResolvedValueOnce(new Response("ok"));
  const result = await handleComboChat({body:{},models:["first/a","second/b"],handleSingleModel,
    pinned,paymentOnly:true,log:{info:vi.fn(),warn:vi.fn()},comboName:"rate-limit",comboStrategy:"fallback"});
  expect(result.status).toBe(pinned ? 429 : 200);
  expect(handleSingleModel).toHaveBeenCalledTimes(pinned ? 1 : 2);
});
