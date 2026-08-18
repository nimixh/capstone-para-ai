import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoutineRuntime, createHoldMeasurement, decideRoutineTool, formatPose, nextRoutineLocation, poseFeaturesFromLandmarks, profileMatch, routineStepAt, routineTargetHoldMs, targetProfileMatches, type RoutineRuntime } from '../domain'
import type { PoseDiagnostics } from '../../modules/yoga-pose-camera'
import { connectAzureRealtime, type AzureRealtimeClient, type CoachToolCall } from '../realtime/azureRealtime'

const ACQUISITION_MS = 750
const INTERRUPTION_NOTICE_MS = 450
const FRAME_TIMEOUT_MS = 750
const MAX_MATCHED_FRAME_GAP_MS = 500
const CONTEXT_THROTTLE_MS = 500
const SPOKEN_CONTEXT_EVENTS = new Set(['hold_started','hold_paused','hold_resumed','hold_completed','target_advanced'])
type Interruption = 'tracking' | 'mismatch' | null
type PoseGate = { acquisitionSince: number; holdStarted: boolean; interruptionSince: number; interruption: Interruption; interruptionAnnounced: boolean; lastEventAt: number; lastMatchingAt: number }
const emptyPoseGate = (): PoseGate => ({ acquisitionSince: 0, holdStarted: false, interruptionSince: 0, interruption: null, interruptionAnnounced: false, lastEventAt: 0, lastMatchingAt: 0 })

export function useYogaCoach() {
  const [routine,setRoutine]=useState<RoutineRuntime>(()=>createRoutineRuntime(Date.now())); const routineRef=useRef(routine); routineRef.current=routine
  const [voiceStatus,setVoiceStatus]=useState('off'); const [coachTranscript,setCoachTranscript]=useState(''); const [inputTranscript,setInputTranscript]=useState(''); const [voiceDiagnostic,setVoiceDiagnostic]=useState(''); const [metrics,setMetrics]=useState({landmarkCount:0,fps:0,inferenceMs:0,delegate:'--'}); const metricsRef=useRef(metrics); const started=useRef(0); const hold=useRef<ReturnType<typeof createHoldMeasurement>|null>(null); const client=useRef<AzureRealtimeClient|null>(null); const poseGate=useRef<PoseGate>(emptyPoseGate()); const contextAt=useRef<Record<string,number>>({}); const connectionAttempt=useRef(0); const connecting=useRef(false)
  const target=useMemo(()=>routineStepAt(routine.stepIndex),[routine.stepIndex]); const targetHoldMs=routineTargetHoldMs(routine); const running=routine.phase!=='idle'
  const resetPoseGate=useCallback(()=>{poseGate.current=emptyPoseGate()},[])
  const updateRoutine=useCallback((updater:(value:RoutineRuntime)=>RoutineRuntime)=>{setRoutine(value=>{const next=updater(value);routineRef.current=next;return next})},[])
  const sendRoutineContext=useCallback((event:string,value=routineRef.current,requestResponse=SPOKEN_CONTEXT_EVENTS.has(event))=>{const active=client.current;if(!active)return;const now=Date.now();if(now-(contextAt.current[event]??0)<CONTEXT_THROTTLE_MS)return;contextAt.current[event]=now;const step=routineStepAt(value.stepIndex),targetMs=routineTargetHoldMs(value),diagnostics=metricsRef.current;active.sendCoachContext({event,source:'device_validated_pose_routine',speech_allowed:requestResponse,phase:value.phase,round:value.round,total_rounds:2,step:value.stepIndex+1,total_steps:7,target_pose:step.pose,target_label:formatPose(step.pose),target_profile_status:event==='target_profile_acquired'||event==='hold_started'||event==='hold_resumed'?'matched':event==='hold_paused'?'not_matched_or_tracking_uncertain':'unchanged',hold_seconds:Number((value.holdMs/1000).toFixed(1)),target_hold_seconds:Number((targetMs/1000).toFixed(1)),remaining_seconds:Number((Math.max(0,targetMs-value.holdMs)/1000).toFixed(1)),tracking:{status:diagnostics.landmarkCount===33?'available':'uncertain',landmarks_detected:diagnostics.landmarkCount}},requestResponse)},[])
  const routineToolState=useCallback((value:RoutineRuntime)=>({phase:value.phase,round:value.round,step:value.stepIndex+1,target_pose:routineStepAt(value.stepIndex).pose,hold_seconds:Math.round(value.holdMs/1000),target_hold_seconds:Math.round(routineTargetHoldMs(value)/1000)}),[])
  const addHoldTime=useCallback((elapsed:number,now:number)=>{if(elapsed<=0)return;updateRoutine(value=>{if(value.phase!=='holding')return value;const next={...value,holdMs:value.holdMs+elapsed,lastTickAt:now};if(next.holdMs<routineTargetHoldMs(next))return next;poseGate.current.lastMatchingAt=0;const completed={...next,phase:'awaiting_advance' as const};sendRoutineContext('hold_completed',completed);setCoachTranscript('That hold is complete. Say when you are ready for the next pose.');return completed})},[sendRoutineContext,updateRoutine])
  const handlePose=useCallback((event:PoseDiagnostics)=>{
    const nextMetrics={landmarkCount:event.landmarkCount,fps:event.fps,inferenceMs:event.inferenceMs,delegate:event.delegate};metricsRef.current=nextMetrics;setMetrics(nextMetrics)
    const current=routineRef.current
    if(current.phase==='idle'||current.phase==='paused'||current.phase==='awaiting_advance')return
    const now=Date.now(), gate=poseGate.current, step=routineStepAt(current.stepIndex)
    gate.lastEventAt=now
    const features=event.landmarkCount===33?poseFeaturesFromLandmarks(event.landmarks):{}
    const score=profileMatch(step.pose,features)
    const matches=targetProfileMatches(step.pose,features)
    const interruption:Interruption=score===null?'tracking':'mismatch'
    if(!matches){
      gate.lastMatchingAt=0
      if(gate.holdStarted&&current.phase==='awaiting_pose')return
      if(!gate.interruptionSince||gate.interruption!==interruption){gate.interruptionSince=now;gate.interruption=interruption;gate.interruptionAnnounced=false}
      if(now-gate.interruptionSince>=INTERRUPTION_NOTICE_MS&&!gate.interruptionAnnounced){gate.interruptionAnnounced=true;if(current.phase==='holding')sendRoutineContext('hold_paused');setCoachTranscript(interruption==='tracking'?'Tracking is lost or too uncertain. Hold timing is paused.':'Posture no longer matches the target profile. Hold timing is paused.')}
      if(current.phase==='awaiting_pose')gate.acquisitionSince=0
      return
    }
    const wasInterrupted=gate.interruptionSince>0, interruptionWasAnnounced=gate.interruptionAnnounced
    gate.interruptionSince=0;gate.interruption=null;gate.interruptionAnnounced=false
    if(current.phase==='awaiting_pose'){
      if(gate.holdStarted)return
      if(!gate.acquisitionSince){gate.acquisitionSince=now;sendRoutineContext('target_profile_acquired');setCoachTranscript(`${formatPose(step.pose)} target profile found. Keep it steady to begin hold timing.`);return}
      if(now-gate.acquisitionSince<ACQUISITION_MS)return
      gate.holdStarted=true;gate.lastMatchingAt=now
      hold.current=createHoldMeasurement(step.pose,current.round,current.stepIndex,routineTargetHoldMs(current))
      const holding={...current,phase:'holding' as const,lastTickAt:now};updateRoutine(value=>value.phase==='awaiting_pose'?holding:value)
      sendRoutineContext('hold_started',holding);setCoachTranscript(`${formatPose(step.pose)} target profile found. Hold timing has started.`)
      return
    }
    const previousMatchAt=gate.lastMatchingAt
    gate.lastMatchingAt=now
    if(wasInterrupted||!previousMatchAt){if(interruptionWasAnnounced){sendRoutineContext('hold_resumed');setCoachTranscript(`${formatPose(step.pose)} target profile found. Hold timing resumed.`)}return}
    const elapsed=now-previousMatchAt
    if(elapsed<=MAX_MATCHED_FRAME_GAP_MS)addHoldTime(elapsed,now)
  },[addHoldTime,sendRoutineContext,updateRoutine])
  useEffect(()=>{if(routine.phase!=='holding')return;const timer=setInterval(()=>{const now=Date.now(),gate=poseGate.current;if(!gate.lastEventAt||now-gate.lastEventAt<FRAME_TIMEOUT_MS)return;gate.lastMatchingAt=0;if(!gate.interruptionSince){gate.interruptionSince=now-FRAME_TIMEOUT_MS;gate.interruption='tracking'}if(!gate.interruptionAnnounced){gate.interruptionAnnounced=true;sendRoutineContext('hold_paused');setCoachTranscript('Tracking is lost or too uncertain. Hold timing is paused.')}},250);return()=>clearInterval(timer)},[routine.phase,sendRoutineContext])
  const handleToolCall=useCallback(async(call:CoachToolCall)=>{
    const current=routineRef.current;const decision=decideRoutineTool(current,call.name,call.arguments);let next=current
    if(decision.action==='begin'){const now=Date.now();started.current=now;resetPoseGate();hold.current=null;next={...createRoutineRuntime(now),phase:'awaiting_pose',targetWaitingSince:now};updateRoutine(()=>next);setCoachTranscript('The guided routine is ready. Find the target pose to begin.')}
    if(decision.action==='advance'){resetPoseGate();hold.current=null;const location=nextRoutineLocation(current);next=location?{...current,...location,phase:'awaiting_pose',holdMs:0}:{...current,phase:'idle'};updateRoutine(()=>next);sendRoutineContext(location?'target_advanced':'session_ended',next)}
    if(decision.action==='pause'){resetPoseGate();next={...current,resumePhase:current.phase==='holding'?'holding':'awaiting_pose',phase:'paused'};updateRoutine(()=>next);sendRoutineContext('session_paused',next)}
    if(decision.action==='continue'){resetPoseGate();next={...current,phase:current.resumePhase};updateRoutine(()=>next)}
    if(decision.action==='end'){resetPoseGate();hold.current=null;next=createRoutineRuntime();updateRoutine(()=>next);sendRoutineContext('session_ended',next);setCoachTranscript('The guided routine has ended.')}
    return {accepted:decision.accepted,reason:decision.reason,current_state:routineToolState(next)}
  },[resetPoseGate,routineToolState,sendRoutineContext,updateRoutine])
  const handleVoiceStatus=useCallback((status:string,attempt:number)=>{if(attempt!==connectionAttempt.current)return;setVoiceStatus(status);if(status==='offline'){connecting.current=false;client.current=null;resetPoseGate();hold.current=null;updateRoutine(()=>createRoutineRuntime());setCoachTranscript('Realtime coach disconnected. The local Guided Routine can still be tested.')}},[resetPoseGate,updateRoutine])
  const meetCoach=useCallback(()=>{if(connecting.current||client.current)return;const attempt=++connectionAttempt.current;connecting.current=true;contextAt.current={};resetPoseGate();hold.current=null;setInputTranscript('');setVoiceDiagnostic('');const initial=createRoutineRuntime();updateRoutine(()=>initial);setVoiceStatus('connecting');setCoachTranscript('Connecting to the coach…');void connectAzureRealtime({onStatus:(status)=>handleVoiceStatus(status,attempt),onTranscript:setCoachTranscript,onInputTranscript:setInputTranscript,onDiagnostic:setVoiceDiagnostic,onToolCall:handleToolCall}).then((next)=>{if(attempt!==connectionAttempt.current){next.close();return}connecting.current=false;client.current=next;sendRoutineContext('session_ready',initial,false);next.startGreeting()}).catch(()=>{if(attempt!==connectionAttempt.current)return;connecting.current=false;client.current=null;resetPoseGate();hold.current=null;updateRoutine(()=>createRoutineRuntime());setVoiceStatus('offline');setCoachTranscript('Realtime coach is unavailable. The local Guided Routine can still be tested.')})},[handleToolCall,handleVoiceStatus,resetPoseGate,sendRoutineContext,updateRoutine])
  const togglePause=useCallback(()=>{const current=routineRef.current;resetPoseGate();const next:RoutineRuntime=current.phase==='paused'?{...current,phase:current.resumePhase}:{...current,resumePhase:current.phase==='holding'?'holding':'awaiting_pose',phase:'paused'};updateRoutine(()=>next);if(next.phase==='paused')sendRoutineContext('session_paused',next)},[resetPoseGate,sendRoutineContext,updateRoutine])
  const skipStep=useCallback(()=>{const current=routineRef.current;resetPoseGate();hold.current=null;const location=nextRoutineLocation(current);const next=location?{...current,...location,phase:'awaiting_pose' as const,holdMs:0}:{...current,phase:'idle' as const};updateRoutine(()=>next);sendRoutineContext(location?'target_advanced':'session_ended',next)},[resetPoseGate,sendRoutineContext,updateRoutine])
  const endSession=useCallback(()=>{sendRoutineContext('session_ended');connectionAttempt.current+=1;connecting.current=false;client.current?.close();client.current=null;resetPoseGate();hold.current=null;updateRoutine(()=>createRoutineRuntime());setVoiceStatus('off');setCoachTranscript('')},[resetPoseGate,sendRoutineContext,updateRoutine])
  useEffect(()=>()=>{connectionAttempt.current+=1;connecting.current=false;client.current?.close();client.current=null},[])
  return {routine,target,targetHoldMs,running,voiceStatus,coachTranscript,inputTranscript,voiceDiagnostic,metrics,handlePose,meetCoach,togglePause,skipStep,endSession}
}
