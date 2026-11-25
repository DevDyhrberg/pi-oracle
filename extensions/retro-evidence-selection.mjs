export const SELECTION_VERSION = "2";
/** Conservative UTF-8 byte ceiling for serialized event arrays; bytes are not model tokens. */
export const EVIDENCE_BUDGET = 12_000;
export const MANIFEST_BUDGET = 4_000;
const sourceWarningsByBundle = new WeakMap();
/** @param {any} value */
const size = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");
/** @param {any} event */
const textSize = (event) => (event.text?.length ?? 0) + (event.arguments ? JSON.stringify(event.arguments).length : 0);

/** @param {any} value @param {number} max @returns {any} */
function truncateStrings(value, max) {
  if (typeof value === "string") return value.slice(0, max);
  if (Array.isArray(value)) return value.map((item) => truncateStrings(item, max));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, truncateStrings(item, max)]));
  return value;
}

/** @param {any} event @param {number} budget */
function boundedEvent(event, budget) {
  if (size(event) <= budget) return event;
  for (const field of ["text", "arguments"]) {
    if (event[field] === undefined) continue;
    const original = event[field];
    let low = 0, high = field === "text" ? original.length : JSON.stringify(original).length, best = null;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      let value;
      value = field === "text" ? original.slice(0, mid) : truncateStrings(original, mid);
      if (value === undefined) { high = mid - 1; continue; }
      const candidate = { ...event, [field]: value, truncated: true };
      if (size(candidate) <= budget) { best = candidate; low = mid + 1; } else high = mid - 1;
    }
    if (best) return best;
  }
  return null;
}

/** @param {any} snapshot @param {any[]} events @param {{budget?:number, manifestBudget?:number}} [options] */
export function selectEvidence(snapshot, events, { budget = EVIDENCE_BUDGET, manifestBudget = MANIFEST_BUDGET } = {}) {
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > EVIDENCE_BUDGET || !Number.isSafeInteger(manifestBudget) || manifestBudget < 0 || manifestBudget > MANIFEST_BUDGET) throw new RangeError("Budget exceeds evidence contract");
  /** @type {{event:any,index:number}[]} */
  const all = events.map((event, index) => ({ event, index }));
  /** @type {Map<string,any>} */
  const chosen = new Map();
  /** @param {{event:any,index:number}} item @param {number} [allowance] */
  const add = (item, allowance = budget) => {
    if (chosen.has(item.event.ref)) return true;
    const current = [...chosen.values()];
    const used = size(current);
    const bounded = boundedEvent(item.event, Math.min(allowance, budget - used - (current.length ? 1 : 0)));
    if (!bounded) return false;
    chosen.set(item.event.ref, bounded); return true;
  };
  const users = all.filter(({event}) => event.kind === "user");
  const outcome = [...all].reverse().find(({event}) => event.kind === "assistant" && event.text);
  const priority = [...new Map([...(users.length ? [users[0], ...users.slice(1)] : []), ...(outcome ? [outcome] : [])].map(item=>[item.event.ref,item])).values()];
  const priorityAllowance = Math.max(0, Math.floor((budget - 2) / Math.max(1, priority.length)));
  for (const item of priority) add(item, priorityAllowance);
  const failures = all.filter(({event}) => event.kind === "tool-result" && event.isError === true);
  // Reserve equal room for a correlated failure and its subsequent call/result pair.
  for (const [failureIndex, failed] of failures.entries()) {
    const ambiguousFailure = failed.event.correlationAmbiguous || failed.event.correlationStatus === "ambiguous";
    const call = ambiguousFailure ? undefined : all.filter(({event,index}) => index < failed.index && event.kind === "tool-call" && event.toolCallId === failed.event.toolCallId && !event.correlationAmbiguous && event.correlationStatus !== "ambiguous").at(-1);
    const recoveryCall = ambiguousFailure ? undefined : all.find(({event,index}) => index > failed.index && event.kind === "tool-call" && !event.correlationAmbiguous && event.correlationStatus !== "ambiguous" && all.some(({event: result, index: resultIndex}) => resultIndex > index && result.kind === "tool-result" && result.toolCallId === event.toolCallId && result.isError === false && !result.correlationAmbiguous && result.correlationStatus !== "ambiguous"));
    const recovery = recoveryCall && all.find(({event,index}) => index > recoveryCall.index && event.kind === "tool-result" && event.toolCallId === recoveryCall.event.toolCallId && event.isError === false && !event.correlationAmbiguous && event.correlationStatus !== "ambiguous");
    /** @type {{event:any,index:number}[]} */
    const window=[];
    for (const item of [call, failed, recoveryCall, recovery]) if (item) window.push(item);
    const remaining = Math.max(0, budget - size([...chosen.values()]));
    const perEvent = Math.floor(remaining / Math.max(1, (failures.length - failureIndex) * window.length));
    for (const item of window) add(item, perEvent);
  }
  const corrections = users.slice(1);
  for (const correction of corrections) add(correction);
  // Use remaining space for contextual events in timeline order.
  for (const item of all) add(item);

  while (size([...chosen.values()]) > budget && chosen.size) {
    const last = [...chosen.keys()].at(-1);
    if (last !== undefined) chosen.delete(last);
  }
  const supplied = all.map(({event}) => chosen.get(event.ref)).filter((/** @type {any} */ event) => event !== undefined);
  const suppliedRefs = new Set(supplied.map((event) => event.ref));
  const omitted = all.filter(({event}) => !suppliedRefs.has(event.ref));
  const excerptedChars = all.reduce((total, {event}) => { const included = chosen.get(event.ref); return total + (included ? Math.max(0, textSize(event) - textSize(included)) : 0); }, 0);
  const anchors = all.filter(({event}) => suppliedRefs.has(event.ref)).map(({index}) => index);
  const manifestCandidates = all.filter(({event,index}) => !suppliedRefs.has(event.ref) && anchors.some((anchor) => Math.abs(anchor-index) <= 2));
  /** @type {any[]} */
  const availableRefs = [];
  let manifestSize = 2;
  for (const {event,index} of manifestCandidates) {
    const ref = { ref:event.ref, entryId:event.entryId, line:event.line, kind:event.kind, timelineIndex:index };
    const next = size(ref) + (availableRefs.length ? 1 : 0);
    if (manifestSize + next > manifestBudget) break;
    availableRefs.push(ref); manifestSize += next;
  }
  const omittedCharCount = omitted.reduce((n,{event})=>n+textSize(event),0)+excerptedChars;
  const sourceWarnings = [...(snapshot.warnings ?? [])];
  const warnings = [...sourceWarnings];
  if (!outcome || !suppliedRefs.has(outcome.event.ref)) warnings.push("Final outcome unavailable in supplied evidence");
  if (failures.some(({event,index}) => {
    if (event.correlationAmbiguous || event.correlationStatus === "ambiguous") return true;
    const failedCall=all.filter(({event:e,index:i})=>i<index&&e.kind==="tool-call"&&e.toolCallId===event.toolCallId&&!e.correlationAmbiguous&&e.correlationStatus!=="ambiguous").at(-1);
    const recoveryCall=all.find(({event:e,index:i})=>i>index&&e.kind==="tool-call"&&!e.correlationAmbiguous&&e.correlationStatus!=="ambiguous"&&all.some(({event:r,index:ri})=>ri>i&&r.kind==="tool-result"&&r.toolCallId===e.toolCallId&&r.isError===false&&!r.correlationAmbiguous&&r.correlationStatus!=="ambiguous"));
    const recovery=recoveryCall&&all.find(({event:e,index:i})=>i>recoveryCall.index&&e.kind==="tool-result"&&e.toolCallId===recoveryCall.event.toolCallId&&e.isError===false&&!e.correlationAmbiguous&&e.correlationStatus!=="ambiguous");
    return event.correlationAmbiguous||event.correlationStatus==="ambiguous"||!suppliedRefs.has(event.ref)||!failedCall||!suppliedRefs.has(failedCall.event.ref)||!recoveryCall||!suppliedRefs.has(recoveryCall.event.ref)||!recovery||!suppliedRefs.has(recovery.event.ref);
  })) warnings.push("Failure/recovery evidence incomplete in supplied evidence");
  if (omitted.length) warnings.push(`${omitted.length} evidence events omitted`);
  if (availableRefs.length < manifestCandidates.length) warnings.push(`${manifestCandidates.length - availableRefs.length} contextual refs omitted from manifest`);
  const warningList = [];
  let warningBytes = 2;
  if (budget < 2 || supplied.length === 0) warnings.push("Insufficient evidence budget to include a minimum event record");
  for (const warning of [...new Set(warnings)]) {
    if (warningBytes + Buffer.byteLength(JSON.stringify(warning)) + 1 > 1_000) break;
    warningList.push(warning); warningBytes += Buffer.byteLength(JSON.stringify(warning)) + 1;
  }
  /** @type {any} */
  const bundle = { sourceId:snapshot.sourceId, events:supplied, availableRefs, omittedEventCount:omitted.length, omittedCharCount, warnings:warningList, selectionVersion:SELECTION_VERSION,
    accounting:{ evidenceBytes:supplied.reduce((n,e)=>n+size(e),0), manifestBytes:Buffer.byteLength(JSON.stringify(availableRefs)), warningBytes:Buffer.byteLength(JSON.stringify(warningList)), metadataBytes:size({sourceId:snapshot.sourceId, omittedEventCount:omitted.length, omittedCharCount, selectionVersion:SELECTION_VERSION}), warningsOmitted:Math.max(0,new Set(warnings).size-warningList.length), manifestRefsOmitted:Math.max(0,manifestCandidates.length-availableRefs.length), promptContextTokens:null } };
  bundle.accounting.evidenceBytes = Buffer.byteLength(JSON.stringify(bundle.events), "utf8");
  bundle.insufficientEvidence = budget < 2 || supplied.length === 0;
  if (bundle.accounting.evidenceBytes > budget && !bundle.insufficientEvidence) throw new Error("Evidence serialization budget exceeded");
  sourceWarningsByBundle.set(bundle, sourceWarnings);
  return bundle;
}

/** Addressable refs are not citation-eligible unless supplied in this request. */
/** @param {any} source @param {string[]} refs @param {string[]} [suppliedRefs] */
export function resolveEvidenceRefs(source, refs, suppliedRefs = []) {
  if (!Array.isArray(refs) || new Set(refs).size !== refs.length || refs.some((ref) => typeof ref !== "string" || ref.includes("..") || ref.includes("/") || ref.includes("\\"))) throw new Error("Invalid evidence refs");
  /** @type {any[]} */
  const events = Array.isArray(source) ? source : source.events;
  const index = new Map(events.map((event) => [event.ref,event]));
  if (refs.some((ref) => !index.has(ref))) throw new Error("Unknown or foreign evidence reference");
  if (refs.some((ref) => !suppliedRefs.includes(ref))) throw new Error("Citation was not supplied to judge");
  return refs.map((ref) => index.get(ref));
}

/** @param {any} bundle @param {any} sourceResult @param {string[]} refs @param {{budget?:number, manifestBudget?:number}} [options] */
/** @param {any} bundle @param {any} sourceResult @param {string[]} refs @param {{budget?:number, manifestBudget?:number}} [options] */
export function expandEvidence(bundle, sourceResult, refs, { budget = EVIDENCE_BUDGET, manifestBudget = MANIFEST_BUDGET } = {}) {
  if (bundle.expansionUsed) throw new Error("Only one evidence expansion is permitted");
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > EVIDENCE_BUDGET || !Number.isSafeInteger(manifestBudget) || manifestBudget < 0 || manifestBudget > MANIFEST_BUDGET) throw new RangeError("Budget exceeds evidence contract");
  if (sourceResult.snapshot.sourceId !== bundle.sourceId) throw new Error("Foreign source snapshot");
  if (!Array.isArray(refs) || refs.length > 10 || new Set(refs).size !== refs.length) throw new Error("Invalid or duplicate expansion refs");
  const offered = new Set(bundle.availableRefs.map((/** @type {any} */ item)=>item.ref));
  if (refs.some(ref=>!offered.has(ref))) throw new Error("Reference was not offered for expansion");
  const known = bundle.events.map((/** @type {any} */ e)=>e.ref);
  const sourceIndex = new Map(sourceResult.events.map((/** @type {any} */ event) => [event.ref, event]));
  if (refs.some((ref) => !sourceIndex.has(ref))) throw new Error("Unknown or foreign evidence reference");
  const additions = refs.map((ref) => sourceIndex.get(ref));
  const selected = new Map(bundle.events.map((/** @type {any} */ e)=>[e.ref,e]));
  const extra = [];
  for (const event of additions) {
    const currentBytes = Buffer.byteLength(JSON.stringify(extra));
    const merged = [...selected.values(), ...extra];
    const remainingTotal = EVIDENCE_BUDGET * 2 - Buffer.byteLength(JSON.stringify(merged)) - (merged.length ? 1 : 0);
    const allowance = Math.min(budget - currentBytes - (extra.length ? 1 : 0), remainingTotal);
    const bounded = boundedEvent(event, allowance);
    if (!bounded) throw new Error("Expansion evidence cannot fit budget");
    const nextExtra = [...extra, bounded];
    const nextMerged = [...selected.values(), ...nextExtra];
    if (Buffer.byteLength(JSON.stringify(nextExtra)) > budget || Buffer.byteLength(JSON.stringify(nextMerged)) > EVIDENCE_BUDGET * 2) throw new Error("Expansion exceeds serialized evidence budget");
    extra.push(bounded);
  }
  for (const event of extra) selected.set(event.ref, event);
  const order = new Map(sourceResult.events.map((/** @type {any} */ e, /** @type {number} */ i)=>[e.ref,i]));
  const events=[...selected.values()].sort((/** @type {any} */ a, /** @type {any} */ b)=>order.get(a.ref)-order.get(b.ref));
  const missing=sourceResult.events.filter((/** @type {any} */ e)=>!selected.has(e.ref));
  const anchors=events.map(e=>order.get(e.ref));
  const availableRefs=[];
  let manifestBytes=2;
  for (const [timelineIndex,event] of sourceResult.events.entries()) {
    if (selected.has(event.ref) || !anchors.some(anchor=>Math.abs(anchor-timelineIndex)<=2)) continue;
    const ref={ref:event.ref,entryId:event.entryId,line:event.line,kind:event.kind,timelineIndex};
    const next=size(ref)+(availableRefs.length?1:0);
    if (manifestBytes+next>manifestBudget) break;
    availableRefs.push(ref); manifestBytes+=next;
  }
  const omittedCharCount=missing.reduce((/** @type {number} */ n, /** @type {any} */ e)=>n+textSize(e),0)+sourceResult.events.reduce((/** @type {number} */ n, /** @type {any} */ e)=>n+(selected.has(e.ref)?Math.max(0,textSize(e)-textSize(selected.get(e.ref))):0),0);
  const suppliedRefs=new Set(events.map(event=>event.ref));
  const outcome=[...sourceResult.events].reverse().find((/** @type {any} */ event)=>event.kind==="assistant"&&event.text);
  const failures=sourceResult.events.filter((/** @type {any} */ event)=>event.kind==="tool-result"&&event.isError===true);
  const warnings=[...(sourceResult.snapshot.warnings ?? sourceWarningsByBundle.get(bundle) ?? [])];
  if(!outcome||!suppliedRefs.has(outcome.ref)) warnings.push("Final outcome unavailable in supplied evidence");
  if(failures.some((/** @type {any} */ event)=>{
    if(event.correlationAmbiguous||event.correlationStatus==="ambiguous") return true;
    const resultIndex=sourceResult.events.indexOf(event);
    const call=sourceResult.events.slice(0,resultIndex).filter((/** @type {any} */ item)=>item.kind==="tool-call"&&item.toolCallId===event.toolCallId&&!item.correlationAmbiguous&&item.correlationStatus!=="ambiguous").at(-1);
    const recoveryCall=sourceResult.events.find((/** @type {any} */ item, /** @type {number} */ index)=>index>resultIndex&&item.kind==="tool-call"&&!item.correlationAmbiguous&&item.correlationStatus!=="ambiguous"&&sourceResult.events.some((/** @type {any} */ result, /** @type {number} */ resultAt)=>resultAt>index&&result.kind==="tool-result"&&result.toolCallId===item.toolCallId&&result.isError===false&&!result.correlationAmbiguous&&result.correlationStatus!=="ambiguous"));
    const recovery=recoveryCall&&sourceResult.events.find((/** @type {any} */ item, /** @type {number} */ index)=>index>sourceResult.events.indexOf(recoveryCall)&&item.kind==="tool-result"&&item.toolCallId===recoveryCall.toolCallId&&item.isError===false&&!item.correlationAmbiguous&&item.correlationStatus!=="ambiguous");
    return !suppliedRefs.has(event.ref)||!call||!suppliedRefs.has(call.ref)||!recoveryCall||!suppliedRefs.has(recoveryCall.ref)||!recovery||!suppliedRefs.has(recovery.ref);
  })) warnings.push("Failure/recovery evidence incomplete in supplied evidence");
  if(missing.length) warnings.push(`${missing.length} evidence events omitted`);
  if(availableRefs.length<sourceResult.events.filter((/** @type {any} */ event)=>!suppliedRefs.has(event.ref)&&anchors.some(anchor=>Math.abs(anchor-order.get(event.ref))<=2)).length) warnings.push("Contextual refs omitted from manifest");
  const warningList=[];
  let warningBytes=2;
  for(const warning of [...new Set(warnings)]) { const next=Buffer.byteLength(JSON.stringify(warning))+1; if(warningBytes+next>1_000) break; warningList.push(warning); warningBytes+=next; }
  const warningsOmitted=Math.max(0,new Set(warnings).size-warningList.length);
  const eligibleManifestRefs=sourceResult.events.filter((/** @type {any} */ event)=>!suppliedRefs.has(event.ref)&&anchors.some(anchor=>Math.abs(anchor-order.get(event.ref))<=2)).length;
  const expanded={...bundle,events,availableRefs,omittedEventCount:missing.length,omittedCharCount,warnings:warningList,expansionUsed:true,suppliedRefs:[...new Set([...(bundle.suppliedRefs??known),...refs])],accounting:{...bundle.accounting,evidenceBytes:Buffer.byteLength(JSON.stringify(events)),manifestBytes:Buffer.byteLength(JSON.stringify(availableRefs)),warningBytes:Buffer.byteLength(JSON.stringify(warningList)),metadataBytes:Buffer.byteLength(JSON.stringify({sourceId:bundle.sourceId,omittedEventCount:missing.length,omittedCharCount})),warningsOmitted,manifestRefsOmitted:Math.max(0,eligibleManifestRefs-availableRefs.length)}};
  sourceWarningsByBundle.set(expanded, sourceWarningsByBundle.get(bundle) ?? []);
  return expanded;
}
