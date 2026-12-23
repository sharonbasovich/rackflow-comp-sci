import {evaluatePlan} from './engine.mjs';

const $ = id => document.getElementById(id);
const form = $('model-form');
const settings = Object.freeze({seed:20261223,warmupHours:24,sampleHours:120,replicates:16});
const defaults = Object.freeze({arrival:10,stay:72,capacity:12});
const fields = Object.freeze([
  {id:'arrival',name:'Arrivals per hour',min:1,max:40},
  {id:'stay',name:'Mean stay, minutes',min:15,max:180},
  {id:'capacity',name:'Baseline spaces',min:1,max:60}
]);
const digits = new Intl.NumberFormat('en-CA',{maximumFractionDigits:0});
const decimal = new Intl.NumberFormat('en-CA',{minimumFractionDigits:1,maximumFractionDigits:1});
let lastRun = null;

function node(tag, text, cls) {
  const element = document.createElement(tag);
  if(text !== undefined) element.textContent = text;
  if(cls) element.className = cls;
  return element;
}
function percent(rate) {
  if(rate === null) return 'Not estimable';
  const pct = rate * 100;
  if(pct > 0 && pct < 0.05) return '<0.1%';
  if(pct > 99.95 && pct < 100) return '>99.9%';
  return `${decimal.format(pct)}%`;
}
function clearError() {
  for(const {id} of fields) $(id).removeAttribute('aria-invalid');
  $('input-error').hidden = true;
  $('input-error').textContent = '';
}
function readScenario(focusInvalid) {
  clearError();
  const errors = [], values = {};
  for(const {id,name,min,max} of fields) {
    const field = $(id), value = field.valueAsNumber;
    if(!Number.isSafeInteger(value) || value < min || value > max) {
      field.setAttribute('aria-invalid','true');
      errors.push({field,text:`${name}: enter a whole number from ${min} to ${max}.`});
    } else values[id] = value;
  }
  if(errors.length) {
    $('input-error').textContent = errors.map(item=>item.text).join(' ');
    $('input-error').hidden = false;
    $('status').textContent = lastRun ? 'Inputs are invalid. The results below are from the last completed comparison.' : 'Correct the input errors to calculate a comparison.';
    if(focusInvalid) errors[0].field.focus();
    return null;
  }
  return values;
}
function checked(plan, result) {
  if(!result || typeof result !== 'object') throw new Error('No result');
  if(!Number.isFinite(result.theoreticalBlocking) || result.theoreticalBlocking < 0 || result.theoreticalBlocking > 1) throw new Error('Invalid theoretical blocking output');
  for(const key of ['simulatedBlocking','ci95Low','ci95High']) {
    if(result.totalArrivals === 0) {
      if(result[key] !== null) throw new Error('Blocking is not estimable without arrivals');
    } else if(!Number.isFinite(result[key]) || result[key] < 0 || result[key] > 1) throw new Error('Invalid blocking output');
  }
  if(result.totalArrivals > 0 && (result.ci95Low > result.simulatedBlocking || result.ci95High < result.simulatedBlocking)) throw new Error('Interval does not enclose estimate');
  for(const key of ['theoreticalOccupancy','simulatedOccupancy']) {
    if(!Number.isFinite(result[key]) || result[key] < 0 || result[key] > plan.capacity + 1e-6) throw new Error('Invalid occupancy output');
  }
  if(!Number.isSafeInteger(result.totalArrivals) || result.totalArrivals < 0 || !Number.isSafeInteger(result.totalRejected) || result.totalRejected < 0 || result.totalRejected > result.totalArrivals) throw new Error('Invalid counts');
  return {...plan,...result};
}
function renderChart(plans) {
  const chart = document.createDocumentFragment();
  for(const plan of plans) {
    const row = node('div',undefined,'plan');
    const head = node('div',undefined,'plan-head');
    head.append(node('strong',`${plan.label} · ${plan.capacity} spaces`),node('small','Blocked arrivals'));
    row.append(head);
    for(const [kind,value] of [['theory',plan.theoreticalBlocking],['sim',plan.simulatedBlocking]]) {
      const barRow = node('div',undefined,'bar-row'), track = node('div',undefined,'track');
      const bar = node('div',undefined,`bar ${kind}`);
      if(value !== null) {
        bar.style.width = `${value*100}%`;
        track.append(bar);
      }
      barRow.append(track,node('span',percent(value)));
      row.append(barRow);
    }
    chart.append(row);
  }
  $('chart').replaceChildren(chart);
}
function renderTable(plans) {
  const head = node('th','Measure'); head.scope='col';
  const headings = plans.map(plan=>{const th=node('th',`${plan.label} (${plan.capacity})`); th.scope='col'; return th;});
  $('table-head').replaceChildren(head,...headings);
  const rows = [
    ['Theory: blocked',p=>percent(p.theoreticalBlocking)],
    ['Simulation: blocked',p=>percent(p.simulatedBlocking)],
    ['Approx. 95% simulation interval',p=>p.ci95Low === null ? 'Not estimable' : `${percent(p.ci95Low)}–${percent(p.ci95High)}`],
    ['Theory: mean bikes parked',p=>decimal.format(p.theoreticalOccupancy)],
    ['Simulation: mean bikes parked',p=>decimal.format(p.simulatedOccupancy)],
    ['Simulated arrivals',p=>digits.format(p.totalArrivals)],
    ['Simulated blocked arrivals',p=>digits.format(p.totalRejected)]
  ];
  const body = document.createDocumentFragment();
  for(const [label,format] of rows) {
    const row = node('tr'), header = node('th',label); header.scope='row';
    row.append(header,...plans.map(plan=>node('td',format(plan)))); body.append(row);
  }
  $('table-body').replaceChildren(body);
}
function runComparison(focusInvalid=false) {
  const scenario=readScenario(focusInvalid);
  if(!scenario) return;
  const {arrival,stay,capacity}=scenario;
  const definitions=[{label:'Baseline',capacity},{label:'+3',capacity:Math.min(80,capacity+3)},{label:'+6',capacity:Math.min(80,capacity+6)}];
  try {
    const plans=definitions.map(plan=>checked(plan,evaluatePlan({
      capacity:plan.capacity,arrivalsPerHour:arrival,meanStayMinutes:stay,...settings
    })));
    renderChart(plans); renderTable(plans);
    $('scenario-summary').textContent=`Completed scenario · ${arrival} arrivals/hour · ${stay}-minute mean stay · ${capacity} baseline spaces`;
    $('sample-note').textContent=`Counts pool post-warm-up arrivals over ${settings.replicates} replications (${digits.format(settings.sampleHours*settings.replicates)} sampled hours per plan). Mean occupancy is a time-average count. Simulated blocking and its interval may differ from the deterministic model result.`;
    lastRun={...scenario}; $('results').hidden=false;
    $('status').textContent='Comparison ready. Results match the current inputs.';
  } catch {
    $('status').textContent=lastRun ? 'Calculation could not finish. The results below are from the last completed comparison.' : 'Calculation could not finish. Try resetting the sample.';
  }
}
form.addEventListener('submit',event=>{event.preventDefault();runComparison(true);});
form.addEventListener('input',()=>{
  clearError();
  $('status').textContent=lastRun ? 'Inputs edited. Run comparison to update the previous results.' : 'Run comparison to calculate results.';
});
$('reset').addEventListener('click',()=>{
  for(const [id,value] of Object.entries(defaults)) $(id).value=String(value);
  runComparison();
});
// A failed script import leaves every interactive control disabled and the HTML fallback visible.
for(const {id} of fields) $(id).disabled=false;
$('run').disabled=false;
$('reset').disabled=false;
runComparison();
