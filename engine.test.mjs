import test from 'node:test';
import assert from 'node:assert/strict';
import { erlangB, evaluatePlan } from './engine.mjs';

const close = (a,b,tol=1e-12) => assert.ok(Number.isFinite(a) && Math.abs(a-b)<=tol, `actual ${a}, expected ${b}, tolerance ${tol}`);
// Independent stationary-state enumeration: unnormalised Poisson weights,
// not the recursive Erlang-B evaluator. Occupancy is a count, not a fraction.
function oracle(c,A) {
  const factorial = n => Array.from({length:n},(_,i)=>i+1).reduce((p,k)=>p*k,1);
  const weights = Array.from({length:c+1},(_,n)=>A**n/factorial(n));
  const z = weights.reduce((a,b)=>a+b,0);
  return { blocking:weights[c]/z, occupancy:weights.reduce((s,w,n)=>s+n*w,0)/z };
}
const base = {capacity:3,arrivalsPerHour:6,meanStayMinutes:30,seed:1729,warmupHours:24,sampleHours:120,replicates:16};
const inRange = (x,lo,hi,label) => assert.ok(Number.isFinite(x)&&x>=lo&&x<=hi,`${label}: ${x} outside [${lo}, ${hi}]`);
function validate(r,p) {
  const o=oracle(p.capacity,p.arrivalsPerHour*p.meanStayMinutes/60);
  close(r.theoreticalBlocking,o.blocking); close(r.theoreticalOccupancy,o.occupancy);
  for(const k of ['theoreticalBlocking','simulatedBlocking','ci95Low','ci95High']) inRange(r[k],0,1,k);
  for(const k of ['theoreticalOccupancy','simulatedOccupancy']) inRange(r[k],0,p.capacity,k);
  assert.ok(Number.isSafeInteger(r.totalArrivals)&&r.totalArrivals>0);
  assert.ok(Number.isSafeInteger(r.totalRejected)&&r.totalRejected>=0&&r.totalRejected<=r.totalArrivals);
  assert.ok(Array.isArray(r.replicateRates)); assert.equal(r.replicateRates.length,p.replicates);
  for(const x of r.replicateRates) inRange(x,0,1,'replicate rate');
  const mean=r.replicateRates.reduce((a,b)=>a+b,0)/p.replicates;
  const pooled=r.totalRejected/r.totalArrivals;
  // Accept either a disclosed pooled or unweighted replicate point estimate.
  assert.ok(Math.min(Math.abs(r.simulatedBlocking-mean),Math.abs(r.simulatedBlocking-pooled))<1e-12);
  assert.ok(r.ci95Low<=r.simulatedBlocking+1e-12&&r.ci95High+1e-12>=r.simulatedBlocking,'interval must enclose point');
  const sd=Math.sqrt(r.replicateRates.reduce((s,x)=>s+(x-mean)**2,0)/(p.replicates-1));
  if(sd>0 && r.ci95Low>0 && r.ci95High<1) {
    const sem=sd/Math.sqrt(p.replicates);
    // 95% interval must represent variability; do not demand one convention
    // (normal vs Student-t). Broad bounds catch near-zero/fabricated precision.
    assert.ok(r.ci95High-r.ci95Low>=sem, 'nondegenerate replicate uncertainty must not disappear');
  }
}

test('Erlang-B known rational cases and independent finite-state oracle',()=>{
  close(erlangB(1,1),1/2); close(erlangB(1,2),2/3);
  close(erlangB(2,1),1/5); close(erlangB(2,2),2/5);
  close(erlangB(3,3),9/26);
  for(const c of [1,2,3,5,12,40,80]) for(const A of [0.25,1,3,10,40,120]) close(erlangB(c,A),oracle(c,A).blocking);
});

test('theoretical blocking decreases with capacity and increases with load',()=>{
  for(const A of [0.25,1,5,24,120]) for(let c=1;c<80;c++) assert.ok(erlangB(c+1,A)<=erlangB(c,A)+1e-14);
  for(const c of [1,2,5,12,40,80]) {const loads=[0.25,1,3,10,40,120]; for(let i=1;i<loads.length;i++) assert.ok(erlangB(c,loads[i])>=erlangB(c,loads[i-1])-1e-14);}
});

test('evaluatePlan preserves physical ranges, counts, analytic occupancy and repeatability',()=>{
  for(const p of [base,{...base,capacity:1,arrivalsPerHour:2,meanStayMinutes:30,seed:7,warmupHours:0}, {...base,capacity:2,arrivalsPerHour:4,meanStayMinutes:30,seed:0xffffffff,sampleHours:96,replicates:8}]) {
    const first=evaluatePlan(p); validate(first,p); assert.deepEqual(evaluatePlan({...p}),first);
  }
  const different=evaluatePlan({...base,seed:1730}); validate(different,{...base,seed:1730});
  assert.notDeepEqual(different.replicateRates,evaluatePlan(base).replicateRates,'distinct seeds must change stochastic replicate sequence');
});

test('long seeded samples approximately match the independent stationary oracle',()=>{
  // Wide, deterministic tolerances; finite-run sample error is not a bug.
  for(const p of [{...base,capacity:1,arrivalsPerHour:4,meanStayMinutes:30,seed:11,sampleHours:720,replicates:12}, {...base,capacity:5,arrivalsPerHour:10,meanStayMinutes:30,seed:724,sampleHours:720,replicates:12}]) {
    const r=evaluatePlan(p); validate(r,p);
    const expected=oracle(p.capacity,p.arrivalsPerHour*p.meanStayMinutes/60);
    close(r.simulatedBlocking,expected.blocking,0.025);
    close(r.simulatedOccupancy,expected.occupancy,0.07*p.capacity);
    assert.ok(r.ci95High>r.ci95Low,'observed variability should yield a nonzero uncertainty interval');
  }
});

test('invalid plan inputs fail loudly instead of returning misleading numbers',()=>{
  for(const patch of [{capacity:0},{capacity:81},{capacity:2.5},{arrivalsPerHour:0},{arrivalsPerHour:41},{arrivalsPerHour:NaN},{meanStayMinutes:14},{meanStayMinutes:181},{meanStayMinutes:Infinity},{seed:-1},{seed:2**32},{seed:1.5},{warmupHours:-1},{warmupHours:Infinity},{sampleHours:0},{sampleHours:NaN},{replicates:1},{replicates:2.5}]) assert.throws(()=>evaluatePlan({...base,...patch}),`invalid ${Object.keys(patch)[0]}=${Object.values(patch)[0]}`);
});
test('omitted run controls match documented defaults',()=>{ const {warmupHours,sampleHours,replicates,...minimal}=base; assert.deepEqual(evaluatePlan(minimal),evaluatePlan(base)); });


test('zero measured arrivals yield undefined blocking, and empty replicate is not counted as zero',()=>{
  const p={capacity:1,arrivalsPerHour:1,meanStayMinutes:180,seed:4,warmupHours:0,sampleHours:1,replicates:2};
  const empty=evaluatePlan(p);
  assert.equal(empty.totalArrivals,0); assert.equal(empty.totalRejected,0);
  assert.equal(empty.simulatedBlocking,null); assert.equal(empty.ci95Low,null); assert.equal(empty.ci95High,null);
  assert.deepEqual(empty.replicateRates,[null,null]);
  close(empty.theoreticalBlocking,0.75); close(empty.simulatedOccupancy,0);
  const partial=evaluatePlan({...p,seed:14});
  assert.equal(partial.totalArrivals,1); assert.equal(partial.totalRejected,0);
  close(partial.simulatedBlocking,0);
  assert.equal(partial.replicateRates.filter(r=>r===null).length,1);
  assert.equal(partial.replicateRates.filter(r=>r===0).length,1);
  close(partial.ci95Low,0); close(partial.ci95High,1);
});
