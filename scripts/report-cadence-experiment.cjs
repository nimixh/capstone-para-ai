// Deterministic software experiment; this is not a human running dataset.
const fs = require('node:fs')
const { CadenceTracker, cadenceBand, summarizeCadence } = require('../.domain-test-dist/src/domain/runCadence.js')
function frame(side, cropped) {
  const p = Array.from({length:33}, () => ({x:.5,y:.5,visibility:.95,presence:.95}))
  for(const [i,x,y] of [[11,.4,.2],[12,.6,.2],[23,.45,.45],[24,.55,.45],[25,.44,.67-side*.04],[26,.56,.67+side*.04],[27,.44,.9-side*.035],[28,.56,.9+side*.035]]) p[i]={x,y,visibility:.95,presence:.95}
  if(cropped) p[27].y=1.2
  return p
}
const tracker=new CadenceTracker(), rows=[], samples=[]
for(let t=0;t<=60000;t+=50){
  const cadence=t<4000?0:t<20000?90:t<36000?110:t<48000?140:110
  const phaseStart=t<4000?0:t<20000?4000:t<36000?20000:t<48000?36000:48000
  const side=cadence ? (Math.floor((t-phaseStart)/(60000/cadence))%2?-1:1) : 0
  const s=tracker.observe(frame(side,t>=48000&&t<52000),t)
  if(t%1000===0){
    rows.push({seconds:t/1000,input:cadence,estimate:s.cadenceSpm,confidence:s.trackingConfidence,steps:s.steps,band:cadenceBand(s.cadenceSpm,110,s.ready)})
    samples.push({elapsedMs:t,cadenceSpm:s.cadenceSpm,targetSpm:110,confidence:s.trackingConfidence})
  }
}
const result={provenance:'Synthetic 33-landmark fixture at 20 Hz; sampled once per second; no camera inference or human reference counter',durationSeconds:60,summary:summarizeCadence(samples),finalSteps:tracker.snapshot(60000).steps,rows}
fs.writeFileSync('docs/report-evidence/cadence-experiment.json',JSON.stringify(result,null,2)+'\n')
fs.writeFileSync('output/report/source/figures/cadence.csv','seconds,input,estimate\n'+rows.map(r=>[r.seconds,r.input,r.estimate??'nan'].join(',')).join('\n')+'\n')
console.log(JSON.stringify({...result,rows:undefined}))
