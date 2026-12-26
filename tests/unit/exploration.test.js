import { it, expect } from "vitest";
import { choose, freshTurn, explorationOptions } from "../../src/sse/services/exploration.js";
import { rankModels } from "../../src/sse/services/autoPolicy.js";
const pool = ["a","b","c"].map(id => ({id, provider:"edge", model:id,price:1,context:8192}));
const event = {model:"a",task:"coding",ok:1,at:1000,ms:100,status:200};
const rank = (events=[event],opts={}) => rankModels(pool,events,{policy:"balanced",task:"coding",now:1000,...opts});
const always = {autoExplorePercent:100,autoDiscoverPercent:100};
it("uses an 80/15/5 split before feedback and reduces exploration with evidence",()=>{
  const rows=rank();
  const counts={};
  for(let i=0;i<100;i++)for(let j=0;j<100;j++){
    const draws=[i/100,j/100];
    const key=choose(rows,{},()=>draws.shift()??0.5)?.mode??"exploit";
    counts[key]=(counts[key]||0)+1;
  }
  expect(counts).toEqual({exploit:8000,explore:1500,discover:500});
  const proven=rank(Array(12).fill({...event,verdict:"pass"}));
  expect(proven[0].ranking.state).toBe("proven");
  expect(choose(proven,{},()=>0.12)).toBeNull();
  expect(choose(rows,{},()=>0.12)).not.toBeNull();
  expect(rank([event],{task:"review"})[0].ranking.verified).toBe(0);
});
it("respects user limits, pins, and opt out",()=>{
  for(const opts of [{sticky:"a"},{minContext:9000},{maxPrice:0},{policy:"local"},{policy:"free"},{needs:["tools"]}])
    expect(choose(rank([event],opts),always)).toBeNull();
  for(const opts of [{autoLearning:false},{autoExploration:false},{autoExplorePercent:0}])
    expect(choose(rank(),opts,()=>0)).toBeNull();
  expect(explorationOptions({autoExplorePercent:-1}).autoExplorePercent).toBe(20);
  expect(choose(rank([]),always)).toBeNull();
});
it("does not turn transport success into a verdict and lets poor models recover",()=>{
  expect(rank()[0].quality).toBeNull();
  const bad=Array(5).fill({...event,verdict:"fail"});
  const state=now=>rank(bad,{now}).find(x=>x.id==="a").ranking.state;
  expect(state(1000)).toBe("excluded");
  expect(state(3601001)).toBe("recheck");
  expect(rank([{...event,mode:"discover"}])[0].ranking.state).toBe("exploring");
});
it("does not explore tool continuations or chat history",()=>{
  const user={role:"user",content:"new"};
  for(const body of [{input:"text",previous_response_id:"old"},{input:"text",conversation:"thread"},
    {messages:[user,{role:"assistant"},user]},{messages:[{role:"tool"}]}])expect(freshTurn(body)).toBe(false);
  expect(freshTurn({messages:[{role:"system"},user]})).toBe(true);
});

it("retains the task decision across pinned turns and honors verified failures",()=>{
  const pinned={...event,mode:"pinned",at:1001};
  const rows=rank([pinned,{...event,mode:"discover"}]);
  expect(rows.find(m=>m.id==="a").ranking.state).toBe("exploring");
  const bad=rank([pinned,...Array(5).fill({...event,verdict:"fail"})]);
  expect(bad.find(m=>m.id==="a").reason).toBe("Quality cooldown");
});
