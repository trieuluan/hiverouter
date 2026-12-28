import { expect, it } from "vitest";
import { contextBudget } from "../../src/sse/services/autoContext.js";
import { openaiResponsesToOpenAIRequest, openaiToOpenAIResponsesRequest } from "../../open-sse/translator/request/openai-responses.js";

function image(width, height, padding) {
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47);
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return "data:image/png;base64," + header.toString("base64") + "a".repeat(padding);
}

it("estimates visual patches independently of base64 size and reserves output", () => {
  const cost = (url, output = 0) => contextBudget({
    input: [{type:"function_call_output", call_id:"id", output:[{type:"input_image", image_url:url}]}],
    max_output_tokens:output
  });
  const small = cost(image(320, 240, 0));
  expect(small.images).toBe(1);
  expect(cost(image(320,240,1000000))).toEqual(small);
  expect(cost(image(640,480,0)).budget).toBeGreaterThan(small.budget);
  expect(cost(image(320,240,0),1024).budget).toBe(small.budget+1024);
  expect(cost("https://example.invalid/sample").budget).toBeGreaterThan(0);
  expect(contextBudget({instructions:"a".repeat(8000)}).budget).toBeGreaterThanOrEqual(2000);
});

it("counts nested Claude results, leaving text and tool arguments intact", () => {
  const part = {type:"image",source:{type:"base64",data:image(400,400,200000).split(",")[1]}};
  const result = contextBudget({messages:[{role:"user",content:[{type:"tool_result",content:[part]}]}]});
  expect(result.images).toBe(1);
  expect(result.budget).toBeLessThan(2000);
  expect(contextBudget({tools:[{input_schema:part}]}).budget).toBeGreaterThan(40000);
});

it("keeps the image, text, and call ID across the Responses chat bridge", () => {
  const url = image(256,256,0);
  const output = [{type:"input_text",text:"sample"},{type:"input_image",image_url:url,detail:"high"}];
  const body = {input:[{type:"function_call",name:"read",call_id:"id",arguments:"{}"},
    {type:"function_call_output",call_id:"id",output}]};
  const chat = openaiResponsesToOpenAIRequest("test",body,true,null);
  expect(chat.messages.at(-1).content[1].image_url.url).toBe(url);
  expect(openaiToOpenAIResponsesRequest("test",chat,true,null).input.at(-1)).toMatchObject({call_id:"id",output});
});
