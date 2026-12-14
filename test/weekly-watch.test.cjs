const test = require('node:test');
const assert = require('node:assert/strict');
const {check} = require('../scripts/weekly-watch.cjs');
const full = {owner:'a',used:0,reset:Date.now()+600000,allowed:true};
const used = {...full,used:7};
function simulation(state) {
  let calls = 0;
  return async (expected, first, second=first) => {
    const queue = [first,second];
    await check(state,async()=>queue.shift(),s=>state=s,()=>calls++);
    assert.equal(calls,expected);
  };
}
test('early reset, rounded zero and new cycle',async()=>{
  const step=simulation();
  await step(0,used);
  await step(1,full);
  await step(1,full);
  await step(1,used);
  await step(2,{...full,reset:null});
  await step(2,full);
});
test('natural expiry even after rounded zero',async()=>{
  const step=simulation({...full,reset:1});
  await step(1,full);
  await step(1,full);
});
test('initial full is baseline',()=>simulation()(0,full));
test('account change, blocked usage and inconsistent readings stop sending',async()=>{
  const step=simulation(used);
  await assert.rejects(step(0,{...full,owner:'b'}),/Account/);
  await assert.rejects(step(0,{...full,allowed:false}),/blocked/);
  await assert.rejects(step(0,full,used),/confirmed/);
  await step(0,used);
});
